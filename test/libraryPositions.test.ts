// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import type { LibraryFile } from '../src/utils/library';
import { LIBRARY_OPEN_STORAGE_KEY } from '../src/utils/layoutPreferences';
import { readLibraryPosition, writeLibraryPosition } from '../src/utils/libraryPositions';
import { getNodePath } from '../src/utils/pinnedVariations';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { storeLibrary } from './helpers/libraryDom';

const POSITIONS_KEY = 'web-katrain:library_positions:v1';

describe('where each Library game was left', () => {
  let entries: Map<string, string>;
  beforeEach(() => {
    entries = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => { entries.set(key, String(value)); },
      removeItem: (key: string) => { entries.delete(key); },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('remembers a path per game', () => {
    writeLibraryPosition('a', [0, 0, 1]);
    writeLibraryPosition('b', [0]);
    expect(readLibraryPosition('a')).toEqual([0, 0, 1]);
    expect(readLibraryPosition('b')).toEqual([0]);
    expect(readLibraryPosition('missing')).toBeNull();
  });

  it('ignores damaged storage rather than throwing', () => {
    entries.set('web-katrain:library_positions:v1', '{"a":[0,"x"],"b":[1]');
    expect(readLibraryPosition('a')).toBeNull();
    entries.set('web-katrain:library_positions:v1', '{"a":[0,-1],"b":[1]}');
    expect(readLibraryPosition('a')).toBeNull();
    expect(readLibraryPosition('b')).toEqual([1]);
  });

  it('keeps the 200 most recent games', () => {
    for (let i = 0; i < 205; i++) writeLibraryPosition(`g${i}`, [i]);
    expect(readLibraryPosition('g0')).toBeNull();
    expect(readLibraryPosition('g204')).toEqual([204]);
    expect(Object.keys(JSON.parse(entries.get('web-katrain:library_positions:v1')!))).toHaveLength(200);
  });

});

describe('a Library game reopens where it was left', () => {
  // A variation, so the path says which branch as well as how deep.
  const SGF = '(;GM[1]FF[4]SZ[9];B[ee];W[cc](;B[gg];W[gc])(;B[cg];W[gg];B[gc]))';
  const AT = Date.UTC(2026, 0, 1);
  const study: LibraryFile = {
    id: 'study', name: 'Study game', type: 'file', parentId: null, createdAt: AT, updatedAt: AT,
    sgf: SGF, moveCount: 5, size: SGF.length, metadata: {},
  };

  beforeEach(() => {
    window.localStorage.clear();
    setViewport(1280, 800);
    window.localStorage.setItem(LIBRARY_OPEN_STORAGE_KEY, 'true');
    storeLibrary([study]);
  });
  afterEach(() => {
    cleanup();
    resetViewport();
  });

  const openStudyGame = async (container: HTMLElement) => {
    const row = await waitFor(() => {
      const found = container.querySelector<HTMLElement>('[data-library-row-name="Study game"]');
      if (!found) throw new Error('the library has not listed the game');
      return found;
    }, { timeout: 5000 });
    await act(async () => {
      fireEvent.click(row);
    });
    await waitFor(() => expect(useGameStore.getState().rootNode.children).toHaveLength(1));
  };

  it('is restored when the Library opens a game and saved as it is left', async () => {
    // A review left at move 140 used to reopen at move 0.
    writeLibraryPosition('study', [0, 0, 1, 0]);
    const { container } = await renderLayout();
    await openStudyGame(container);
    await waitFor(() => expect(getNodePath(useGameStore.getState().currentNode)).toEqual([0, 0, 1, 0]));

    // Moving on is remembered once the position settles.
    act(() => useGameStore.getState().navigateForward());
    expect(getNodePath(useGameStore.getState().currentNode)).toEqual([0, 0, 1, 0, 0]);
    await flushFrames(500);
    expect(readLibraryPosition('study')).toEqual([0, 0, 1, 0, 0]);
    expect(JSON.parse(window.localStorage.getItem(POSITIONS_KEY)!)).toHaveProperty('study');
  }, 30_000);
});
