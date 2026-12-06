import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';

let idb: ReturnType<typeof createFakeIdb>;
beforeEach(() => {
  vi.resetModules();
  idb = createFakeIdb();
  vi.stubGlobal('indexedDB', idb.factory);
  vi.stubGlobal('localStorage', mapStorage());
  vi.stubGlobal('sessionStorage', mapStorage());
});
afterEach(() => vi.unstubAllGlobals());

/** A page load; pass the same sessionStorage for a reload of the same tab. */
const openTab = async (session = mapStorage()) => {
  vi.resetModules();
  vi.stubGlobal('sessionStorage', session);
  return import('../src/utils/recentGames');
};

type Tab = Awaited<ReturnType<typeof openTab>>;

const game = (moves: string) => `(;GM[1]FF[4]SZ[19]PB[Black]PW[White]${moves})`;
const record = (tab: Tab, id: string, sgf: string, now: number, extra: { name?: string; libraryFileId?: string | null } = {}) =>
  tab.recordRecentGame({
    id,
    sgf,
    name: extra.name ?? '',
    contentHash: tab.hashGameContent(sgf),
    libraryFileId: extra.libraryFileId ?? null,
    now,
  });

describe('the Recent games list', () => {
  it('keeps games newest first across a reload', async () => {
    const tab = await openTab();
    await record(tab, 'a', game(';B[pd]'), 100, { name: 'First' });
    await record(tab, 'b', game(';B[dd]'), 200, { name: 'Second' });

    const reloaded = await openTab();
    const games = await reloaded.loadRecentGames();
    expect(games.map((entry) => entry.name)).toEqual(['Second', 'First']);
    expect(games[0]).toMatchObject({ moveCount: 1, metadata: { black: 'Black', white: 'White' } });
  });

  it('lists a game opened twice once, under its latest opening', async () => {
    const tab = await openTab();
    await record(tab, 'first-open', game(';B[pd]'), 100);
    await record(tab, 'other', game(';B[dd]'), 200);
    await record(tab, 'second-open', game(';B[pd]'), 300);

    const games = await tab.loadRecentGames();
    expect(games.map((entry) => entry.id)).toEqual(['second-open', 'other']);
    // It is still the game first seen at 100.
    expect(games[0]!.createdAt).toBe(100);
  });

  it('updates one entry as the game on the board is played', async () => {
    const tab = await openTab();
    await record(tab, 'played', game(';B[pd]'), 100);
    await record(tab, 'played', game(';B[pd];W[dd]'), 200);

    const games = await tab.loadRecentGames();
    expect(games).toHaveLength(1);
    expect(games[0]!.moveCount).toBe(2);
  });

  it('keeps only the newest games', async () => {
    const tab = await openTab();
    for (let i = 0; i < tab.MAX_RECENT_GAMES + 5; i += 1) {
      await record(tab, `g${i}`, game(`C[${i}]`), i);
    }
    const games = await tab.loadRecentGames();
    expect(games).toHaveLength(tab.MAX_RECENT_GAMES);
    expect(games[0]!.id).toBe(`g${tab.MAX_RECENT_GAMES + 4}`);
    expect(idb.stores.get('recentGames')!.size).toBe(tab.MAX_RECENT_GAMES);
  });

  it('can be cleared', async () => {
    const tab = await openTab();
    await record(tab, 'a', game(';B[pd]'), 100);
    await tab.clearRecentGames();
    expect(await (await openTab()).loadRecentGames()).toEqual([]);
  });

  it('works for the session without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const tab = await openTab();
    await record(tab, 'a', game(';B[pd]'), 100);
    expect((await tab.loadRecentGames()).map((entry) => entry.id)).toEqual(['a']);
  });

  it('refreshes when another tab records a game', async () => {
    const tabA = await openTab();
    const tabB = await openTab();
    const heard = vi.fn();
    const stop = tabB.subscribeRecentGames(heard);
    try {
      await vi.waitFor(() => expect(heard).toHaveBeenCalled());
      heard.mockClear();
      await record(tabA, 'a', game(';B[pd]'), 100);
      await vi.waitFor(() => expect(tabB.getRecentGamesSnapshot().map((entry) => entry.id)).toEqual(['a']));
    } finally {
      stop();
    }
  });
});

describe('when the game on the board is written to Recent', () => {
  const base = { recordedHash: 'h1', recordedLibraryFileId: null, contentHash: 'h1', libraryFileId: null, unsaved: false };

  it('waits for the game itself to change: analysis arriving changes nothing recorded', async () => {
    const { shouldRecordRecentGame } = await openTab();
    expect(shouldRecordRecentGame(base)).toBe(false);
    expect(shouldRecordRecentGame({ ...base, contentHash: 'h2', unsaved: true })).toBe(true);
    expect(shouldRecordRecentGame({ ...base, recordedHash: null })).toBe(true);
  });

  it('notes a game saved into the Library', async () => {
    const { shouldRecordRecentGame } = await openTab();
    expect(shouldRecordRecentGame({ ...base, libraryFileId: 'lib-1' })).toBe(true);
  });

  it('leaves a Library game’s unsaved edits out until they are saved', async () => {
    const { shouldRecordRecentGame } = await openTab();
    const opened = { ...base, recordedLibraryFileId: 'lib-1', libraryFileId: 'lib-1' };
    expect(shouldRecordRecentGame({ ...opened, contentHash: 'h2', unsaved: true })).toBe(false);
    expect(shouldRecordRecentGame({ ...opened, contentHash: 'h2', unsaved: false })).toBe(true);
    // Opening it is recorded however it compares.
    expect(shouldRecordRecentGame({ ...opened, recordedHash: null, unsaved: true })).toBe(true);
  });
});

describe('the game put back at launch', () => {
  it('is the one this tab showed, after a reload', async () => {
    const session = mapStorage();
    const tab = await openTab(session);
    await record(tab, 'mine', game(';B[pd]'), 100);
    const other = await openTab();
    await record(other, 'newer', game(';B[dd]'), 200);

    const reloaded = await openTab(session);
    expect((await reloaded.pickRecentGameToRestore())?.id).toBe('mine');
  });

  it('is the newest one in a new tab', async () => {
    const tab = await openTab();
    await record(tab, 'old', game(';B[pd]'), 100);
    await record(tab, 'new', game(';B[dd]'), 200);

    expect((await (await openTab()).pickRecentGameToRestore())?.id).toBe('new');
  });

  it('is nothing when the tab had moved on to an empty board', async () => {
    const session = mapStorage();
    const tab = await openTab(session);
    await record(tab, 'mine', game(';B[pd]'), 100);
    tab.noteBoardReplaced();

    expect(await (await openTab(session)).pickRecentGameToRestore()).toBeNull();
  });

  it('is not tried while a recovery copy is being offered, or after something else opened', () => {
    const layout = readFileSync('src/components/Layout.tsx', 'utf8');
    const effect = layout.slice(layout.indexOf('const recentRestoreCheckedRef'), layout.indexOf('const discardAutoSaveRecovery'));
    expect(effect).toContain('if (autoSaveRecoveryOpen) return;');
    expect(effect).toContain('currentRoot !== startRoot || currentRoot.children.length > 0');
    expect(effect).toContain('markCurrentGameCleanAndClearAutoSave();');
  });
});
