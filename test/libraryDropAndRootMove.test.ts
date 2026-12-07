// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LibraryFile, LibraryFolder, LibraryItem } from '../src/utils/library';
import { renderLibraryPanel } from './helpers/libraryDom';

const AT = Date.UTC(2026, 0, 1);
const SGF = '(;GM[1]FF[4]SZ[9];B[ee];W[cc])';

const folder = (id: string, name: string, parentId: string | null = null): LibraryFolder =>
  ({ id, name, type: 'folder', parentId, createdAt: AT, updatedAt: AT });

const game = (id: string, name: string, parentId: string | null = null): LibraryFile => ({
  id, name, type: 'file', parentId, createdAt: AT, updatedAt: AT,
  sgf: SGF, moveCount: 2, size: SGF.length, metadata: {},
});

/**
 * What a drag carries. One object is shared by every event of a drag, as the
 * browser's is, so what `dragstart` sets is what `drop` reads.
 */
const dragData = (files: File[] = []) => {
  const data = new Map<string, string>();
  return {
    get types() {
      return [...(files.length ? ['Files'] : []), ...data.keys()];
    },
    files: Object.assign([...files], { item: (index: number) => files[index] ?? null }),
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => void data.set(type, value),
    effectAllowed: 'all',
    dropEffect: 'none',
  };
};

const row = (container: HTMLElement, name: string) => {
  const found = container.querySelector<HTMLElement>(`[data-library-row-name="${name}"]`);
  if (!found) throw new Error(`no row named ${name}`);
  return found;
};

const rowsNamed = (container: HTMLElement, name: string) =>
  container.querySelectorAll(`[data-library-row-name="${name}"]`).length;

/** The library as it was last written, by name. */
const stored = (): LibraryItem[] => JSON.parse(window.localStorage.getItem('web-katrain:library:v1') ?? '[]');

beforeEach(() => window.localStorage.clear());
afterEach(() => cleanup());

describe('library drops and moves to Root', () => {
  it('leaves a game dropped on a folder in that folder', async () => {
    // The folder row's drop used to bubble on to the tree's root drop, which
    // moved the game straight back out to Root.
    const { container } = await renderLibraryPanel([folder('openings', 'Openings'), game('g1', 'Game A')]);
    const transfer = dragData();
    fireEvent.dragStart(row(container, 'Game A'), { dataTransfer: transfer });
    fireEvent.dragOver(row(container, 'Openings'), { dataTransfer: transfer });
    await act(async () => {
      fireEvent.drop(row(container, 'Openings'), { dataTransfer: transfer });
    });

    await waitFor(() => expect(row(container, 'Openings').getAttribute('aria-label')).toBe('Openings, folder, 1 item'));
    expect(rowsNamed(container, 'Game A'), 'the game is no longer at Root').toBe(0);
    await waitFor(() => expect(stored().find((item) => item.id === 'g1')?.parentId).toBe('openings'));
  });

  it('imports a file dropped on a folder once, into that folder', async () => {
    // Bubbling on, the panel's own drop imported it a second time into
    // whichever folder was open.
    const { container, onToast } = await renderLibraryPanel([folder('openings', 'Openings'), game('g1', 'Game A')]);
    const transfer = dragData([new File([SGF], 'dropped.sgf', { type: 'application/x-go-sgf' })]);
    await act(async () => {
      fireEvent.drop(row(container, 'Openings'), { dataTransfer: transfer });
    });

    await waitFor(() => expect(stored().filter((item) => item.name.startsWith('dropped'))).toHaveLength(1));
    expect(stored().find((item) => item.name === 'dropped')?.parentId).toBe('openings');
    expect(onToast.mock.calls.filter(([message]) => /imported/i.test(String(message)))).toHaveLength(1);
  });

  it('imports game text dropped on the tree once', async () => {
    // The tree's own drop also bubbled to the panel's, which imported the
    // same text again.
    const { container } = await renderLibraryPanel([folder('openings', 'Openings'), game('g1', 'Game A')]);
    const transfer = dragData();
    transfer.setData('text/plain', SGF);
    await act(async () => {
      fireEvent.drop(container.querySelector<HTMLElement>('.library-tree')!, { dataTransfer: transfer });
    });

    await waitFor(() => expect(stored()).toHaveLength(3));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(stored().filter((item) => item.type === 'file' && item.parentId === null)).toHaveLength(2);
  });

  it('keeps names unique when a game moves to Root from its menu', async () => {
    // Moving to Root once only cleared `parentId`, so a game could land
    // beside another of the same name.
    const { container } = await renderLibraryPanel([
      folder('openings', 'Openings'),
      game('inner', 'Game A', 'openings'),
      game('outer', 'Game A'),
    ]);
    fireEvent.click(container.querySelector('[aria-label="Expand Openings"]')!);
    const inner = container.querySelector<HTMLElement>('[data-library-row-name="Game A"][data-library-depth="1"]')!;
    fireEvent.contextMenu(inner);
    const moveToRoot = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Move to Root');
    expect(moveToRoot).toBeDefined();
    await act(async () => {
      fireEvent.click(moveToRoot!);
    });

    await waitFor(() => expect(row(container, 'Openings').getAttribute('aria-label')).toBe('Openings, folder, 0 items'));
    const atRoot = [...container.querySelectorAll('[data-library-row="file"][data-library-depth="0"]')]
      .map((element) => element.getAttribute('data-library-row-name'));
    expect(atRoot).toHaveLength(2);
    expect(new Set(atRoot.map((name) => name?.toLowerCase())).size).toBe(2);
    expect(atRoot).toContain('Game A');
  });

  it('keeps names unique when a game is dragged out to Root', async () => {
    const { container } = await renderLibraryPanel([
      folder('openings', 'Openings'),
      game('inner', 'Game A', 'openings'),
      game('outer', 'Game A'),
    ]);
    fireEvent.click(container.querySelector('[aria-label="Expand Openings"]')!);
    const inner = container.querySelector<HTMLElement>('[data-library-row-name="Game A"][data-library-depth="1"]')!;
    const tree = container.querySelector<HTMLElement>('.library-tree')!;
    const transfer = dragData();
    fireEvent.dragStart(inner, { dataTransfer: transfer });
    fireEvent.dragOver(tree, { dataTransfer: transfer });
    await act(async () => {
      fireEvent.drop(tree, { dataTransfer: transfer });
    });

    await waitFor(() => expect(row(container, 'Openings').getAttribute('aria-label')).toBe('Openings, folder, 0 items'));
    await waitFor(() => {
      const atRoot = stored().filter((item) => item.type === 'file' && item.parentId === null).map((item) => item.name.toLowerCase());
      expect(atRoot).toHaveLength(2);
      expect(new Set(atRoot).size).toBe(2);
    });
  });
});
