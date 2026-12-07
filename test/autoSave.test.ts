import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeLockManager } from './helpers/fakeLocks';

const makeStorage = () => {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  };
};

type Storage = ReturnType<typeof makeStorage>;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('sessionStorage', makeStorage());
});
afterEach(() => vi.unstubAllGlobals());

/**
 * A tab is a page load: its own module instance and, unless it is a reload of
 * the same tab, its own sessionStorage.
 */
const openTab = async (session: Storage = makeStorage()) => {
  vi.resetModules();
  vi.stubGlobal('sessionStorage', session);
  const tab = await import('../src/utils/autoSave');
  // Reads this tab's id while its sessionStorage is the one in place.
  tab.currentAutoSaveKey();
  return tab;
};

describe('auto-save helpers', () => {
  it('round trips an SGF snapshot', async () => {
    const { readAutoSavedGame, writeAutoSavedGame } = await openTab();
    const storage = makeStorage();

    expect(writeAutoSavedGame('(;GM[1]SZ[19];B[pd])', storage, 123)).toBe('saved');
    expect(readAutoSavedGame(storage)).toEqual({
      version: 1,
      savedAt: 123,
      sgf: '(;GM[1]SZ[19];B[pd])',
    });
  });

  it('ignores malformed snapshots and blank games', async () => {
    const { currentAutoSaveKey, readAutoSavedGame, writeAutoSavedGame } = await openTab();
    const storage = makeStorage();

    expect(writeAutoSavedGame('   ', storage, 123)).toBe('failed');
    storage.setItem(currentAutoSaveKey(), '{"version":1,"savedAt":123,"sgf":"   "}');
    expect(readAutoSavedGame(storage)).toBeNull();
    storage.setItem(currentAutoSaveKey(), '{not json');
    expect(readAutoSavedGame(storage)).toBeNull();
  });

  it('skips oversized snapshots and clears stale recovery data', async () => {
    const { AUTO_SAVE_MAX_BYTES, currentAutoSaveKey, writeAutoSavedGame } = await openTab();
    const storage = makeStorage();

    expect(writeAutoSavedGame('(;GM[1]SZ[19];B[pd])', storage, 123)).toBe('saved');
    expect(storage.getItem(currentAutoSaveKey())).not.toBeNull();

    const oversizedSgf = `(;GM[1]SZ[19]C[${'x'.repeat(AUTO_SAVE_MAX_BYTES)}])`;

    expect(writeAutoSavedGame(oversizedSgf, storage, 124)).toBe('too-large');
    expect(storage.getItem(currentAutoSaveKey())).toBeNull();
  });

  it('drops the older copy when a write fails, as the toast says the game is gone', async () => {
    const { readAutoSavedGame, writeAutoSavedGame } = await openTab();
    const storage = makeStorage();
    expect(writeAutoSavedGame('(;GM[1]SZ[19];B[pd])', storage, 123)).toBe('saved');

    const full = { ...storage, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
    expect(writeAutoSavedGame('(;GM[1]SZ[19];B[pd];W[dp])', full, 124)).toBe('failed');

    // The next launch would have offered the one-move game as "your game".
    expect(readAutoSavedGame(storage)).toBeNull();
  });

  it('clears snapshots', async () => {
    const { clearAutoSavedGame, readAutoSavedGame, writeAutoSavedGame } = await openTab();
    const storage = makeStorage();

    writeAutoSavedGame('(;GM[1]SZ[19])', storage, 123);
    clearAutoSavedGame(storage);

    expect(readAutoSavedGame(storage)).toBeNull();
  });
});

describe('recovery copies in several tabs', () => {
  it('keeps one tab’s unsaved game when another tab writes or clears its own', async () => {
    const local = makeStorage();
    const tabA = await openTab();
    const tabB = await openTab();

    tabA.writeAutoSavedGame('(;GM[1]SZ[19];B[pd])', local, 100);
    tabB.writeAutoSavedGame('(;GM[1]SZ[19];B[dd])', local, 200);
    // B's game becomes clean, which clears B's copy -- and used to clear A's.
    tabB.clearAutoSavedGame(local);

    expect(tabA.readAutoSavedGame(local)?.sgf).toBe('(;GM[1]SZ[19];B[pd])');
  });

  it('finds this tab’s own copy after a reload', async () => {
    const local = makeStorage();
    const session = makeStorage();
    const before = await openTab(session);
    before.writeAutoSavedGame('(;GM[1]SZ[19];B[pd])', local, 100);

    const reloaded = await openTab(session);
    expect((await reloaded.findRecoverableAutoSave(local))?.sgf).toBe('(;GM[1]SZ[19];B[pd])');
  });

  it('offers a new tab the newest copy left by a closed tab, and takes it over', async () => {
    vi.stubGlobal('navigator', { locks: createFakeLockManager() });
    const local = makeStorage();
    const closed = await openTab();
    closed.writeAutoSavedGame('(;GM[1]SZ[19];B[aa])', local, 100);
    const closedLater = await openTab();
    closedLater.writeAutoSavedGame('(;GM[1]SZ[19];B[bb])', local, 300);

    const fresh = await openTab();
    expect((await fresh.findRecoverableAutoSave(local))?.sgf).toBe('(;GM[1]SZ[19];B[bb])');
    // Now this tab's: discarding it removes it, and it is not offered twice.
    expect(fresh.readAutoSavedGame(local)?.sgf).toBe('(;GM[1]SZ[19];B[bb])');
    fresh.clearAutoSavedGame(local);
    const another = await openTab();
    expect((await another.findRecoverableAutoSave(local))?.sgf).toBe('(;GM[1]SZ[19];B[aa])');
  });

  it('never offers a copy belonging to a tab that is still open', async () => {
    vi.stubGlobal('navigator', { locks: createFakeLockManager() });
    const local = makeStorage();
    const open = await openTab();
    await open.findRecoverableAutoSave(local);
    open.writeAutoSavedGame('(;GM[1]SZ[19];B[pd])', local, 100);

    const second = await openTab();
    expect(await second.findRecoverableAutoSave(local)).toBeNull();
    expect(open.readAutoSavedGame(local)?.sgf).toBe('(;GM[1]SZ[19];B[pd])');
  });

  it('gives a duplicated tab an id of its own', async () => {
    vi.stubGlobal('navigator', { locks: createFakeLockManager() });
    const local = makeStorage();
    const session = makeStorage();
    const original = await openTab(session);
    await original.findRecoverableAutoSave(local);
    original.writeAutoSavedGame('(;GM[1]SZ[19];B[pd])', local, 100);

    // "Duplicate tab" copies sessionStorage, id included.
    const copied = makeStorage();
    for (const [key, value] of session.values) copied.setItem(key, value);
    const duplicate = await openTab(copied);
    expect(await duplicate.findRecoverableAutoSave(local)).toBeNull();
    duplicate.writeAutoSavedGame('(;GM[1]SZ[19];B[dd])', local, 200);
    expect(original.readAutoSavedGame(local)?.sgf).toBe('(;GM[1]SZ[19];B[pd])');
  });

  it('still offers a game saved in the old shared slot', async () => {
    const { LEGACY_AUTO_SAVED_GAME_KEY, findRecoverableAutoSave } = await openTab();
    const local = makeStorage();
    local.setItem(LEGACY_AUTO_SAVED_GAME_KEY, JSON.stringify({ version: 1, savedAt: 50, sgf: '(;GM[1]SZ[19];B[pd])' }));

    expect((await findRecoverableAutoSave(local))?.sgf).toBe('(;GM[1]SZ[19];B[pd])');
    expect(local.getItem(LEGACY_AUTO_SAVED_GAME_KEY)).toBeNull();
  });

  it('keeps a bounded number of leftovers', async () => {
    const { autoSaveKeyForTab, findRecoverableAutoSave } = await openTab();
    const local = makeStorage();
    for (let i = 0; i < 9; i += 1) {
      local.setItem(autoSaveKeyForTab(`gone-${i}`), JSON.stringify({ version: 1, savedAt: i, sgf: `(;GM[1]SZ[19]C[${i}])` }));
    }

    expect((await findRecoverableAutoSave(local))?.sgf).toBe('(;GM[1]SZ[19]C[8])');
    const left = [...local.values.keys()].filter((key) => key.includes('gone-'));
    // The offered one moved to this tab; five more wait their turn.
    expect(left).toHaveLength(5);
  });
});
