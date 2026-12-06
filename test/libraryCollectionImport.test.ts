import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';

/**
 * A collection -- several games in one SGF file -- used to be stored whole and
 * open at its first game, with nothing on screen reaching the rest. It now
 * becomes a folder named after the file, holding one Library game per game.
 */
beforeEach(() => {
  vi.resetModules();
  const ls = mapStorage();
  ls.setItem('web-katrain:library_preloaded_version:v1', '3');
  vi.stubGlobal('indexedDB', createFakeIdb().factory);
  vi.stubGlobal('localStorage', ls);
});
afterEach(() => vi.unstubAllGlobals());

const library = () => import('../src/utils/library');

const ALICE = '(;GM[1]SZ[9]PB[Alice]PW[Bob];B[aa];W[bb])';
const CAROL = '(;GM[1]SZ[9]GN[Carol’s game];B[cc])';
const NAMELESS = '(;GM[1]SZ[9];B[dd])';
const COLLECTION = `${ALICE}\n${CAROL}\n${NAMELESS}\n`;

describe('splitting a collection into a folder', () => {
  it('makes a folder named after the file with each game inside, in order', async () => {
    const { createLibraryItem, splitLibraryCollection } = await library();
    const file = createLibraryItem('Club night', COLLECTION, 'parent-folder', 1_000);
    const [folder, ...games] = splitLibraryCollection(file);

    expect(folder).toMatchObject({ type: 'folder', name: 'Club night', parentId: 'parent-folder' });
    expect(games.map((game) => game.name)).toEqual(['1. Alice vs Bob', '2. Carol’s game', 'Game 3']);
    expect(games.map((game) => game.type === 'file' && game.sgf)).toEqual([ALICE, CAROL, NAMELESS]);
    expect(games.every((game) => game.parentId === folder!.id)).toBe(true);
    // Newest first is the Library's default order, so the first game is newest.
    const times = games.map((game) => game.updatedAt);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('leaves a single game, and a folder, as they were', async () => {
    const { createLibraryFolder, createLibraryItem, splitLibraryCollection } = await library();
    const file = createLibraryItem('One', ALICE);
    expect(splitLibraryCollection(file)).toEqual([file]);
    const folder = createLibraryFolder('Folder');
    expect(splitLibraryCollection(folder)).toEqual([folder]);
  });
});

describe('opening a collection file', () => {
  it('puts every game in the Library, in a folder named after the file', async () => {
    const { importSgfCollectionToLibrary, loadLibrary } = await library();
    const result = await importSgfCollectionToLibrary(COLLECTION, 'Club night');
    expect(result).toEqual({ folderName: 'Club night', games: 3 });

    const items = await loadLibrary();
    const folder = items.find((item) => item.type === 'folder' && item.name === 'Club night')!;
    expect(items.filter((item) => item.parentId === folder.id)).toHaveLength(3);
  });

  it('finds the same folder when the same file is opened again', async () => {
    const { importSgfCollectionToLibrary, loadLibrary } = await library();
    await importSgfCollectionToLibrary(COLLECTION, 'Club night');
    const before = (await loadLibrary()).length;
    expect(await importSgfCollectionToLibrary(COLLECTION, 'Club night')).toEqual({ folderName: 'Club night', games: 3 });
    expect((await loadLibrary()).length).toBe(before);
  });

  it('does nothing for a file holding one game', async () => {
    const { importSgfCollectionToLibrary } = await library();
    expect(await importSgfCollectionToLibrary(ALICE, 'Alice')).toBeNull();
  });

  it('tells an open Library panel to read the change', async () => {
    const { importSgfCollectionToLibrary, subscribeToLibraryChanges } = await library();
    const heard = vi.fn();
    const stop = subscribeToLibraryChanges(heard);
    try {
      await importSgfCollectionToLibrary(COLLECTION, 'Club night');
      expect(heard).toHaveBeenCalled();
    } finally {
      stop();
    }
  });
});
