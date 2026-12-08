// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { freshTab, renderApp } from './helpers/renderApp';
import { getDroppedSgfOrOgsText, getFirstDraggedFile, hasDraggedFiles, hasPotentialGameImportDrag } from '../src/utils/dragImport';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const transfer = (
  types: string[],
  data: Record<string, string> = {},
  filesLength = 0
) => ({
  types,
  files: { length: filesLength },
  getData: (format: string) => data[format] ?? '',
});

describe('drag import helpers', () => {
  it('recognizes file and text imports as game import drags', () => {
    expect(hasDraggedFiles(transfer(['Files'], {}, 1))).toBe(true);
    expect(hasPotentialGameImportDrag(transfer(['Files']))).toBe(true);
    expect(hasPotentialGameImportDrag(transfer(['text/uri-list']))).toBe(true);
    expect(hasPotentialGameImportDrag(transfer(['text/plain']))).toBe(true);
    expect(hasPotentialGameImportDrag(transfer(['application/json']))).toBe(false);
  });

  it('extracts the first real file without mistaking a Files type for a File object', () => {
    const file = { name: 'game.sgf' };

    expect(getFirstDraggedFile(transfer(['Files'], {}, 0))).toBeNull();
    expect(getFirstDraggedFile({
      types: ['Files'],
      files: {
        length: 1,
        0: file,
      },
    })).toBe(file);
    expect(getFirstDraggedFile({
      types: ['Files'],
      files: {
        length: 1,
        item: () => file,
      },
    })).toBe(file);
    expect(hasDraggedFiles(transfer(['Files'], {}, 0))).toBe(true);
  });

  it('extracts OGS URLs from URI lists and Firefox URL drags', () => {
    expect(getDroppedSgfOrOgsText(transfer(
      ['text/uri-list'],
      { 'text/uri-list': '# source\nhttps://online-go.com/game/81344851\n' }
    ))).toBe('https://online-go.com/game/81344851');
    expect(getDroppedSgfOrOgsText(transfer(
      ['text/x-moz-url'],
      { 'text/x-moz-url': 'https://online-go.com/game/12345\nGame title' }
    ))).toBe('https://online-go.com/game/12345');
  });

  it('skips unsupported URI-list entries until it finds an importable game', () => {
    expect(getDroppedSgfOrOgsText(transfer(
      ['text/uri-list'],
      { 'text/uri-list': '# mixed links\nhttps://example.com/game/1\nhttps://online-go.com/game/24680\n' }
    ))).toBe('https://online-go.com/game/24680');
  });

  it('extracts raw SGF text without treating unsupported text as importable', () => {
    expect(getDroppedSgfOrOgsText(transfer(
      ['text/plain'],
      { 'text/plain': ' (;GM[1]SZ[19];B[pd]) ' }
    ))).toBe('(;GM[1]SZ[19];B[pd])');
    expect(getDroppedSgfOrOgsText(transfer(
      ['text/plain'],
      { 'text/plain': 'Review this: https://online-go.com/game/81344851' }
    ))).toBe('Review this: https://online-go.com/game/81344851');
    expect(getDroppedSgfOrOgsText(transfer(
      ['text/plain'],
      { 'text/plain': 'https://example.com/game/123' }
    ))).toBeNull();
  });

});

describe('dropping on the app', () => {
  beforeEach(async () => {
    await freshTab();
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9])')));
  });
  afterEach(cleanup);

  const appRoot = (container: HTMLElement) => container.querySelector<HTMLElement>('.app-root')!;
  const OVERLAY_TEXT = 'Drop SGF, GIB, NGF, OGS URL, board photo, or model weights';

  it('opens the SGF text of a file drag whose FileList is empty', async () => {
    // Some sources announce Files but hand over only the text; the drop falls
    // back to it rather than complaining there is no file.
    const { container } = await renderApp();
    await act(async () => {
      fireEvent.drop(appRoot(container), {
        dataTransfer: transfer(['Files', 'text/plain'], { 'text/plain': '(;GM[1]SZ[9];B[ee];W[cc])' }, 0),
      });
    });
    await waitFor(() => expect(useGameStore.getState().rootNode.children[0]?.move).toMatchObject({ x: 4, y: 4 }));
  });

  it('clears the global app drop overlay when dragging over the library', async () => {
    const { container } = await renderApp();
    fireEvent.click(container.querySelector<HTMLElement>('button[aria-label="Library"]')!);
    const library = await waitFor(() => {
      const zone = container.querySelector<HTMLElement>('[data-dropzone="library"]');
      if (!zone) throw new Error('the library did not open');
      return zone;
    });

    fireEvent.dragEnter(appRoot(container), { dataTransfer: transfer(['Files'], {}, 1) });
    expect(container.textContent).toContain(OVERLAY_TEXT);

    // The library takes its own drops; the app-wide overlay would cover it.
    fireEvent.dragEnter(library, { dataTransfer: transfer(['Files'], {}, 1) });
    expect(container.textContent).not.toContain(OVERLAY_TEXT);
  });
});
