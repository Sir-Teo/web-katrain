// @vitest-environment happy-dom
import { createElement } from 'react';
import JSZip from 'jszip';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryPanel } from '../src/components/LibraryPanel';
import type { LibraryFile, LibraryItem } from '../src/utils/library';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { createFakeLockManager } from './helpers/fakeLocks';
import { renderLibraryPanel, storeLibrary } from './helpers/libraryDom';

/**
 * `LibraryPanel` gates *saving* on its first read having published, but its
 * file input and drop zone are live the moment it mounts. An import that
 * landed in that window was overwritten by the snapshot that arrived after it
 * and never written back -- the game vanished with no error.
 *
 * The window is held open here the way another tab holds it: by owning the
 * library's cross-tab lock while this panel mounts, so its first read waits.
 */

const LIBRARY_KEY = 'web-katrain:library:v1';
const LIBRARY_LOCK = 'web-katrain:library-lock:v1';
const AT = Date.UTC(2026, 0, 1);
const SGF = '(;GM[1]FF[4]SZ[9];B[ee];W[cc])';

const existing: LibraryFile = {
  id: 'kept', name: 'Kept game', type: 'file', parentId: null, createdAt: AT, updatedAt: AT,
  sgf: SGF, moveCount: 2, size: SGF.length, metadata: {},
};

const stored = (): LibraryItem[] => JSON.parse(window.localStorage.getItem(LIBRARY_KEY) ?? '[]');
const storedNames = () => stored().map((item) => item.name).sort();

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 30));
});

/** Mounts the panel while another tab holds the library; returns the release. */
const mountWhileLibraryIsHeld = async () => {
  const locks = createFakeLockManager();
  Object.defineProperty(window.navigator, 'locks', { configurable: true, get: () => locks });
  let release!: () => void;
  void locks.request(LIBRARY_LOCK, () => new Promise<void>((resolve) => {
    release = resolve;
  }));
  storeLibrary([existing]);
  const onToast = vi.fn();
  const view = render(createElement(LibraryPanel, {
    open: true, onClose: vi.fn(), onLoadSgf: vi.fn(() => true), onToast, getCurrentSgf: () => SGF,
  }));
  await settle();
  // Still reading: nothing is on screen yet.
  expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(view.container.querySelector('[data-library-row-name="Kept game"]')).toBeNull();
  return { ...view, onToast, release: () => act(async () => release()) };
};

const openLibraryActions = (container: HTMLElement) => {
  fireEvent.click(container.querySelector('button[aria-label="More library actions"]')!);
  const buttons = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  return (name: string) => buttons.find(button => button.textContent?.trim() === name)!;
};

const maintenance = ['Export library as ZIP', 'Download backup', 'Restore backup', 'Clear library', 'Sync from OGS'];

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  delete (window.navigator as { locks?: unknown }).locks;
  vi.unstubAllGlobals();
});

describe('an import cannot outrun the library it imports into', () => {
  it('waits for a snapshot before backing up or clearing the library or changing folder preferences', async () => {
    localStorage.setItem('web-katrain:library_current_folder:v1', 'study');
    localStorage.setItem('web-katrain:library_folders_expanded:v1', '["study"]');
    const { container, release } = await mountWhileLibraryIsHeld();
    const action = openLibraryActions(container);
    try {
      for (const name of maintenance) expect(action(name).disabled, name).toBe(true);
      expect(localStorage.getItem('web-katrain:library_current_folder:v1')).toBe('study');
      expect(localStorage.getItem('web-katrain:library_folders_expanded:v1')).toBe('["study"]');
    } finally {
      await release();
    }

    await waitFor(() => expect(container.querySelector('[data-library-row-name="Kept game"]')).not.toBeNull());
    for (const name of maintenance) expect(action(name).disabled, name).toBe(false);
  });

  it('still allows rescue exports when storage can be read but cannot be written', async () => {
    storeLibrary([existing]);
    vi.stubGlobal('localStorage', {
      getItem: localStorage.getItem.bind(localStorage),
      setItem: () => { throw new Error('QuotaExceededError'); },
    });
    const { container } = render(createElement(LibraryPanel, {
      open: true, onClose: vi.fn(), onLoadSgf: vi.fn(() => true), onToast: vi.fn(), getCurrentSgf: () => SGF,
    }));
    await waitFor(() => expect(container.textContent).toContain('Library storage error'));
    const action = openLibraryActions(container);
    expect(action('Download backup').disabled).toBe(false);
    expect(action('Export library as ZIP').disabled).toBe(false);
  });

  it('keeps a file imported while the library is still being read', async () => {
    const { container, release } = await mountWhileLibraryIsHeld();
    const input = container.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
    fireEvent.change(input, { target: { files: [new File([SGF], 'early.sgf', { type: 'application/x-go-sgf' })] } });
    await settle();
    // Nothing is written before the first read lands.
    expect(storedNames()).toEqual(['Kept game']);

    await release();
    await waitFor(() => expect(container.querySelector('[data-library-row-name="early"]')).not.toBeNull());
    expect(container.querySelector('[data-library-row-name="Kept game"]')).not.toBeNull();
    await waitFor(() => expect(storedNames()).toEqual(['Kept game', 'early']));
  });

  it('captures a file before the browser clears the drop event’s file list', async () => {
    const { container, release } = await mountWhileLibraryIsHeld();
    const files = [new File([SGF], 'drop.sgf')];
    fireEvent.drop(container.querySelector<HTMLElement>('.library-panel')!, {
      dataTransfer: { files, types: ['Files'] },
    });
    files.length = 0;
    await release();
    await waitFor(() => expect(storedNames()).toEqual(['Kept game', 'drop']));
  });

  it('makes every game of an archived SGF collection available in its own folder', async () => {
    const { container, onToast } = await renderLibraryPanel([]);
    const zip = new JSZip();
    const other = '(;GM[1]SZ[9]GN[Fork];B[dd](;W[ae])(;W[ff]))';
    zip.file('Studies/Club.sgf', SGF + '\n' + other);
    zip.file('Studies/One.sgf', SGF);
    const file = new File([await zip.generateAsync({ type: 'arraybuffer' })], 'games.zip');
    const input = container.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(stored()).toHaveLength(5));
    const items = stored();
    const club = items.find((item) => item.name === 'Club')!;
    const studies = items.find((item) => item.name === 'Studies')!;
    expect(club).toMatchObject({ type: 'folder', parentId: studies.id });
    expect(items.filter((item) => item.parentId === club.id).map((item) => item.type === 'file' && item.sgf))
      .toEqual([SGF, other]);
    expect(items.find((item) => item.name === 'One')?.parentId).toBe(studies.id);
    expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/Imported 2 files.*1 file held 2 games/), 'success');
  });

  it('acknowledges an update to an older collection after saving the edited game and its siblings', async () => {
    const edited = '(;GM[1]SZ[9];B[bb])';
    const onCurrentSaved = vi.fn();
    const { container } = await renderLibraryPanel([{ ...existing, sgf: SGF + '\n' + SGF }], {
      loadedFileId: existing.id, getCurrentSgf: () => edited, onCurrentSaved,
    });
    fireEvent.click(container.querySelector('[aria-label="Update loaded library game"]')!);
    await waitFor(() => expect(onCurrentSaved).toHaveBeenCalledWith(edited));
    expect(stored()[0]).toMatchObject({ sgf: edited + '\n' + SGF });
  });

  it('keeps game text dropped while the library is still being read', async () => {
    const { container, release } = await mountWhileLibraryIsHeld();
    const text = new Map([['text/plain', SGF]]);
    const transfer = {
      types: ['text/plain'],
      files: Object.assign([], { item: () => null }),
      getData: (type: string) => text.get(type) ?? '',
    };
    fireEvent.drop(container.querySelector<HTMLElement>('.library-panel')!, { dataTransfer: transfer });
    await settle();
    expect(storedNames()).toEqual(['Kept game']);

    await release();
    await waitFor(() => expect(stored()).toHaveLength(2));
    expect(stored().map((item) => item.id)).toContain('kept');
    expect(container.querySelectorAll('[data-library-row="file"]')).toHaveLength(2);
  });

  it('does not take a new folder before the library is read, and does after', async () => {
    // The header's "Create new folder" is live while the read is held too, and
    // a folder made then was overwritten by the snapshot -- "Created folder"
    // was toasted and the folder was gone.
    const { container, release, onToast } = await mountWhileLibraryIsHeld();
    const createFolder = () => {
      fireEvent.click(container.querySelector('[aria-label="Create new folder"]')!);
      return [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Create');
    };
    expect(createFolder(), 'no folder dialog while the library is read').toBeUndefined();
    expect(onToast).toHaveBeenLastCalledWith('Library is still loading.', 'info');

    await release();
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
    const create = createFolder();
    expect(create).toBeDefined();
    await act(async () => {
      fireEvent.click(create!);
    });
    await waitFor(() => expect(storedNames()).toEqual(['Kept game', 'New Folder']));
    expect(container.querySelector('[data-library-row-name="New Folder"]')).not.toBeNull();
  });

  it('retries a failed first read without writing an empty library or claiming to import games', async () => {
    // Saving waits on the same first read. With none to stand on, Retry had
    // only the panel's empty list to write, and the panel then called that
    // the library.
    const idb = createFakeIdb();
    idb.failReads = true;
    vi.stubGlobal('indexedDB', idb.factory);
    window.localStorage.setItem('web-katrain:library_preloaded_version:v1', '999');
    const onToast = vi.fn();
    const { container } = render(createElement(LibraryPanel, {
      open: true, onClose: vi.fn(), onLoadSgf: vi.fn(() => true), onToast, getCurrentSgf: () => SGF,
    }));
    await waitFor(() => expect(container.textContent).toContain('Library storage error'));
    const input = container.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
    fireEvent.change(input, { target: { files: [new File([SGF], 'missing.sgf')] } });
    await waitFor(() => expect(onToast).toHaveBeenLastCalledWith('Library storage is unavailable.', 'error'));
    const action = openLibraryActions(container);
    for (const name of maintenance) expect(action(name).disabled, name).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    const retry = () => [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Retry loading library')!;
    await act(async () => {
      fireEvent.click(retry());
    });
    await settle();

    expect(window.localStorage.getItem(LIBRARY_KEY)).toBeNull();
    expect(container.textContent).not.toContain('Library is empty');
    expect(container.textContent).toContain('Library storage error');

    idb.stores.get('items')!.set(existing.id, existing);
    idb.failReads = false;
    fireEvent.click(retry());
    await waitFor(() => expect(container.querySelector('[data-library-row-name="Kept game"]')).not.toBeNull());
    expect([...idb.stores.get('items')!.keys()]).toEqual([existing.id]);
    expect(window.localStorage.getItem(LIBRARY_KEY)).toBeNull();
  });
});
