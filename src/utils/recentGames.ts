import { createSerialTaskQueue } from './serialTaskQueue';
import { broadcastCrossTab, subscribeCrossTab, withCrossTabLock } from './crossTab';
import { extractLibraryMetadata, type LibraryFile } from './library';
import { countSgfMoves } from './sgfScan';
import { getIndexedDB, readSessionStorage, writeSessionStorage } from './storage';

/**
 * Games opened or played here, newest first, kept so the last one comes back
 * on a reload and the rest are a tap away.
 *
 * A game opened from a file and not changed was in no store at all: the
 * recovery copy only holds unsaved changes, and the Library only what was
 * saved to it. Reloading showed an empty board, with nothing to say where the
 * game had gone.
 */
export type RecentGame = {
  id: string;
  /** From the record's own names, else the file it came from; '' if neither. */
  name: string;
  sgf: string;
  /** When it was first opened or started here. */
  createdAt: number;
  /** When it was last opened or played. */
  updatedAt: number;
  moveCount: number;
  size: number;
  metadata: LibraryFile['metadata'];
  /** Hash of the game without its analysis: two records of one game share it. */
  contentHash: string;
  /** The Library record it is, so reopening it saves back there. */
  libraryFileId: string | null;
};

export const MAX_RECENT_GAMES = 20;
/** Beyond this a game is kept without its analysis, which is most of its size. */
export const MAX_RECENT_GAME_SGF_LENGTH = 1_000_000;

const DB_NAME = 'web-katrain-recent';
const DB_VERSION = 1;
const STORE = 'recentGames';
const LOCK_NAME = 'web-katrain:recent-games-lock:v1';
const CHANNEL_NAME = 'web-katrain:recent-games:v1';
/**
 * sessionStorage: the Recent game this tab is showing, or '' after it started
 * an empty board. A reload restores that game; a new tab, the newest.
 */
const TAB_RECENT_GAME_KEY = 'web-katrain:tab_recent_game:v1';

/** 53-bit string hash (cyrb53): enough to tell games apart, cheap on a long SGF. */
export const hashGameContent = (text: string): string => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
};

const createId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `recent_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};

/** A fresh id for the game now on the board. */
export const createRecentGameId = createId;

const normalizeRecentGame = (raw: unknown): RecentGame | null => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== 'string' || !value.id || typeof value.sgf !== 'string' || !value.sgf.trim()) return null;
  const updatedAt = typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : 0;
  const createdAt = typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) ? value.createdAt : updatedAt;
  return {
    id: value.id,
    name: typeof value.name === 'string' ? value.name : '',
    sgf: value.sgf,
    createdAt,
    updatedAt,
    moveCount: countSgfMoves(value.sgf),
    size: value.sgf.length,
    metadata: extractLibraryMetadata(value.sgf),
    contentHash: typeof value.contentHash === 'string' ? value.contentHash : hashGameContent(value.sgf),
    libraryFileId: typeof value.libraryFileId === 'string' && value.libraryFileId ? value.libraryFileId : null,
  };
};

const newestFirst = (games: RecentGame[]): RecentGame[] =>
  [...games].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));

// IndexedDB, with this tab's memory standing in where there is none: the list
// still works for the session, and a reload starts it again empty.
let memoryGames: Map<string, RecentGame> | null = null;
let idbFailed = false;

const requestToPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });

const transactionDone = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });

const openDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const indexedDb = getIndexedDB();
    if (!indexedDb) {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const request = indexedDb.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });

const memoryOnly = (): boolean => idbFailed || !getIndexedDB();

const readAll = async (): Promise<RecentGame[]> => {
  if (!memoryOnly()) {
    try {
      const db = await openDb();
      try {
        const raw = await requestToPromise(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
        return newestFirst(raw.map(normalizeRecentGame).filter((game): game is RecentGame => game !== null));
      } finally {
        db.close();
      }
    } catch {
      idbFailed = true;
    }
  }
  return newestFirst([...(memoryGames ?? new Map<string, RecentGame>()).values()]);
};

const writeChanges = async (put: RecentGame[], remove: string[]): Promise<void> => {
  if (put.length === 0 && remove.length === 0) return;
  if (!memoryOnly()) {
    try {
      const db = await openDb();
      try {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        for (const id of remove) store.delete(id);
        for (const game of put) store.put(game);
        await transactionDone(tx);
        return;
      } finally {
        db.close();
      }
    } catch {
      idbFailed = true;
    }
  }
  memoryGames ??= new Map();
  for (const id of remove) memoryGames.delete(id);
  for (const game of put) memoryGames.set(game.id, game);
};

// The list as the UI sees it: loaded once, then kept current by this tab's
// writes and by the other tabs' announcements.
const EMPTY: RecentGame[] = [];
let snapshot: RecentGame[] = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();
let stopCrossTab: (() => void) | null = null;
const runTask = createSerialTaskQueue();

const publish = (games: RecentGame[]): void => {
  snapshot = games.length ? games : EMPTY;
  loaded = true;
  for (const listener of [...listeners]) listener();
};

/** Reads the list afresh and publishes it. */
export const loadRecentGames = (): Promise<RecentGame[]> =>
  runTask(async () => {
    const games = await readAll();
    publish(games);
    return games;
  });

export const getRecentGamesSnapshot = (): RecentGame[] => snapshot;

/** For useSyncExternalStore: the first subscriber loads the list. */
export const subscribeRecentGames = (listener: () => void): (() => void) => {
  listeners.add(listener);
  if (!stopCrossTab) {
    stopCrossTab = subscribeCrossTab(CHANNEL_NAME, () => void loadRecentGames());
  }
  if (!loaded) void loadRecentGames();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && stopCrossTab) {
      stopCrossTab();
      stopCrossTab = null;
    }
  };
};

/**
 * Whether the game on the board needs writing to Recent again.
 *
 * Not when nothing recorded has changed: analysis arriving leaves the hash
 * alone. And not for a Library game's unsaved edits, once the game is in the
 * list: reopening it from Recent should show what the Library holds, with Save
 * not offered a version nobody chose to keep. Saving makes them the Library's,
 * and the next check records them.
 */
export const shouldRecordRecentGame = (args: {
  recordedHash: string | null;
  recordedLibraryFileId: string | null;
  contentHash: string;
  libraryFileId: string | null;
  unsaved: boolean;
}): boolean => {
  if (args.recordedHash === args.contentHash && args.recordedLibraryFileId === args.libraryFileId) return false;
  return !(args.libraryFileId && args.recordedHash !== null && args.unsaved);
};

export type RecentGameRecord = {
  /** The game on the board; it keeps this id while it is played. */
  id: string;
  name: string;
  sgf: string;
  contentHash: string;
  libraryFileId: string | null;
  now?: number;
};

/**
 * Records the game on the board as the newest Recent game.
 *
 * Any other entry holding the same game -- by its content, analysis aside --
 * is folded into this one, so opening a game twice lists it once. The list is
 * cut to its newest MAX_RECENT_GAMES.
 */
export const recordRecentGame = (record: RecentGameRecord): Promise<RecentGame> =>
  runTask(() => withCrossTabLock(LOCK_NAME, async () => {
    const now = record.now ?? Date.now();
    const games = await readAll();
    const existing = games.find((game) => game.id === record.id);
    const duplicates = games.filter((game) => game.id !== record.id && game.contentHash === record.contentHash);
    const createdAt = Math.min(now, existing?.createdAt ?? now, ...duplicates.map((game) => game.createdAt));
    const entry: RecentGame = {
      id: record.id,
      name: record.name,
      sgf: record.sgf,
      createdAt,
      updatedAt: now,
      moveCount: countSgfMoves(record.sgf),
      size: record.sgf.length,
      metadata: extractLibraryMetadata(record.sgf),
      contentHash: record.contentHash,
      libraryFileId: record.libraryFileId,
    };
    const duplicateIds = new Set(duplicates.map((game) => game.id));
    const next = newestFirst([entry, ...games.filter((game) => game.id !== record.id && !duplicateIds.has(game.id))]);
    const dropped = next.slice(MAX_RECENT_GAMES).map((game) => game.id);
    await writeChanges([entry], [...duplicateIds, ...dropped]);
    publish(next.slice(0, MAX_RECENT_GAMES));
    writeSessionStorage(TAB_RECENT_GAME_KEY, record.id);
    broadcastCrossTab(CHANNEL_NAME, { type: 'recent-games-changed' });
    return entry;
  }));

/** Empties the Recent list. */
export const clearRecentGames = (): Promise<void> =>
  runTask(() => withCrossTabLock(LOCK_NAME, async () => {
    const games = await readAll();
    await writeChanges([], games.map((game) => game.id));
    publish([]);
    broadcastCrossTab(CHANNEL_NAME, { type: 'recent-games-changed' });
  }));

let boardGeneration = 0;

/**
 * A game was opened or a new one started: what is recorded next is a
 * different game. Until something is, a reload of this tab restores nothing,
 * which is what an empty new board should come back as.
 */
export const noteBoardReplaced = (): void => {
  boardGeneration += 1;
  writeSessionStorage(TAB_RECENT_GAME_KEY, '');
};

/** Counts `noteBoardReplaced` calls, so the recorder can tell one game from the next. */
export const currentBoardGeneration = (): number => boardGeneration;

/**
 * The game to put back on the board at launch: the one this tab showed before
 * a reload, or in a new tab the newest. A tab that had moved on to an empty
 * board gets nothing back.
 */
export const pickRecentGameToRestore = async (): Promise<RecentGame | null> => {
  const shown = readSessionStorage(TAB_RECENT_GAME_KEY);
  if (shown === '') return null;
  const games = await loadRecentGames();
  return (shown ? games.find((game) => game.id === shown) : null) ?? games[0] ?? null;
};

/** A Library file as a Recent row, for when nothing has been opened yet. */
export const recentGameFromLibraryFile = (file: LibraryFile): RecentGame => ({
  id: `library:${file.id}`,
  name: file.name,
  sgf: file.sgf,
  createdAt: file.createdAt,
  updatedAt: file.updatedAt,
  moveCount: file.moveCount,
  size: file.size,
  metadata: file.metadata,
  contentHash: '',
  libraryFileId: file.id,
});
