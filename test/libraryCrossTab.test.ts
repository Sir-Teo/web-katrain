import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';
import { createFakeLockManager } from './helpers/fakeLocks';

/**
 * Two tabs of the app -- the installed window and a browser tab, say -- share
 * one IndexedDB. Each "tab" here is its own instance of the library module,
 * with its own queue and caches, over the same fake database.
 */
let idb: ReturnType<typeof createFakeIdb>;
let ls: ReturnType<typeof mapStorage>;
beforeEach(() => {
  vi.resetModules();
  idb = createFakeIdb();
  ls = mapStorage();
  ls.setItem('web-katrain:library_preloaded_version:v1', '3');
  vi.stubGlobal('indexedDB', idb.factory);
  vi.stubGlobal('localStorage', ls);
});
afterEach(() => vi.unstubAllGlobals());

const openTab = async () => {
  vi.resetModules();
  return import('../src/utils/library');
};

const names = (items: Array<{ name: string }>) => items.map((item) => item.name).sort();

describe('two tabs saving at the same time', () => {
  it('keeps both games when each tab adds one, even without Web Locks', async () => {
    const tabA = await openTab();
    const tabB = await openTab();
    await tabA.saveLibrary([tabA.createLibraryItem('Shared', '(;GM[1]SZ[9];B[aa])')]);

    // Both read the one-game library, then both write. Each save used to
    // clear the store and put back its own snapshot, so the second erased
    // the first tab's game.
    await Promise.all([
      tabA.updateStoredLibrary((items) => ({
        items: [tabA.createLibraryItem('From A', '(;GM[1]SZ[9];B[bb])'), ...items],
        result: null,
      })),
      tabB.updateStoredLibrary((items) => ({
        items: [tabB.createLibraryItem('From B', '(;GM[1]SZ[9];B[cc])'), ...items],
        result: null,
      })),
    ]);

    expect(names(await (await openTab()).loadLibrary())).toEqual(['From A', 'From B', 'Shared']);
  });

  it('keeps both edits to one game when the tabs take turns through a lock', async () => {
    const locks = createFakeLockManager();
    vi.stubGlobal('navigator', { locks });
    const tabA = await openTab();
    const tabB = await openTab();
    const game = tabA.createLibraryItem('Game', '(;GM[1]SZ[9];B[aa])');
    await tabA.saveLibrary([game]);

    // A renames the game while B stars it. Without the lock both read the
    // unstarred, unrenamed record and the later write put back one of them.
    await Promise.all([
      tabA.updateStoredLibrary((items) => ({ items: tabA.updateLibraryItem(items, game.id, { name: 'Renamed' }), result: null })),
      tabB.updateStoredLibrary((items) => ({ items: tabB.toggleLibraryFileFavorite(items, game.id), result: null })),
    ]);

    const [stored] = await (await openTab()).loadLibrary();
    expect(stored).toMatchObject({ name: 'Renamed', favorite: true });
    expect(locks.requests).toBeGreaterThan(0);
  });

  it('applies a panel edit to the latest library, not the one the panel first read', async () => {
    vi.stubGlobal('navigator', { locks: createFakeLockManager() });
    const tabA = await openTab();
    const tabB = await openTab();
    const game = tabA.createLibraryItem('Game', '(;GM[1]SZ[9];B[aa])');
    await tabA.saveLibrary([game]);
    const panelSnapshot = await tabB.loadLibrary();

    await tabA.updateStoredLibrary((items) => ({
      items: [tabA.createLibraryItem('Newer', '(;GM[1]SZ[9];B[bb])'), ...items],
      result: null,
    }));
    const saveEdits = tabB.createLibraryEditSaver();
    const starred = tabB.toggleLibraryFileFavorite(panelSnapshot, game.id);
    const { getLibraryChanges } = await import('../src/utils/libraryEdits');
    const { items } = await saveEdits([{ revision: 1, changes: getLibraryChanges(panelSnapshot, starred) }]);

    expect(names(items)).toEqual(['Game', 'Newer']);
    expect(names(await (await openTab()).loadLibrary())).toEqual(['Game', 'Newer']);
  });

  it('writes only what changed', async () => {
    const tab = await openTab();
    const games = Array.from({ length: 5 }, (_, i) => tab.createLibraryItem(`Game ${i + 1}`, `(;GM[1]SZ[9];B[a${'abcde'[i]}])`));
    await tab.saveLibrary(games);
    const before = new Map(idb.stores.get('items'));

    await tab.updateStoredLibrary((items) => ({ items: tab.toggleLibraryFileFavorite(items, games[2]!.id), result: null }));

    const after = idb.stores.get('items')!;
    const rewritten = [...after.entries()].filter(([id, record]) => before.get(id) !== record).map(([id]) => id);
    expect(rewritten).toEqual([games[2]!.id]);
  });
});

describe('telling the other tabs', () => {
  it('announces a save to other tabs, not to the one that saved', async () => {
    const tabA = await openTab();
    const tabB = await openTab();
    const heardByA = vi.fn();
    const heardByB = vi.fn();
    const stopA = tabA.subscribeToLibraryChanges(heardByA);
    const stopB = tabB.subscribeToLibraryChanges(heardByB);
    try {
      await tabA.saveLibrary([tabA.createLibraryItem('A', '(;GM[1]SZ[9];B[aa])')]);
      await vi.waitFor(() => expect(heardByB).toHaveBeenCalled());
      expect(heardByA).not.toHaveBeenCalled();
      expect(names(await tabB.loadLibrary())).toEqual(['A']);
    } finally {
      stopA();
      stopB();
    }
  });

  it('lets a view in the same tab hear a change announced there', async () => {
    const tab = await openTab();
    const heard = vi.fn();
    const stop = tab.subscribeToLibraryChanges(heard);
    tab.announceLibraryChange();
    stop();
    tab.announceLibraryChange();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('the localStorage fallback in two tabs', () => {
  it('reads the other tab’s save instead of a cached copy, and keeps it on the next save', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const tabA = await openTab();
    const tabB = await openTab();
    await tabA.saveLibrary([]);
    expect(await tabB.loadLibrary()).toEqual([]);

    await tabA.updateStoredLibrary((items) => ({
      items: [tabA.createLibraryItem('From A', '(;GM[1]SZ[9];B[aa])'), ...items],
      result: null,
    }));
    await tabB.updateStoredLibrary((items) => ({
      items: [tabB.createLibraryItem('From B', '(;GM[1]SZ[9];B[bb])'), ...items],
      result: null,
    }));

    expect(names(await (await openTab()).loadLibrary())).toEqual(['From A', 'From B']);
  });
});
