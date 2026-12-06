import { getLocalStorage, readSessionStorage, writeSessionStorage } from './storage';
import { heldCrossTabLocks, holdCrossTabLock, withCrossTabLock } from './crossTab';

export type AutoSavedGame = {
  version: 1;
  savedAt: number;
  sgf: string;
};

type AutoSaveWriteResult = 'saved' | 'too-large' | 'failed';

type AutoSaveStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'key' | 'length'>>;

/**
 * The single recovery slot every tab used to share. One tab's edits wrote over
 * another's unsaved game, and a tab with nothing unsaved cleared the slot out
 * from under a tab that had. It is still read once, as a leftover, so a game
 * saved there before the change is offered as it always was.
 */
export const LEGACY_AUTO_SAVED_GAME_KEY = 'web-katrain:auto_saved_game:v1';
/** sessionStorage: survives a reload of this tab and nothing else. */
const TAB_ID_KEY = 'web-katrain:tab_id:v1';
const TAB_AUTO_SAVE_KEY_PATTERN = /^web-katrain:tab_auto_saved_game\.([\w-]+):v1$/;
const ADOPT_LOCK_NAME = 'web-katrain:auto_save_adopt:v1';
/** Leftovers kept beyond the one offered at launch; older ones are dropped. */
const MAX_KEPT_LEFTOVERS = 5;
export const AUTO_SAVE_MAX_BYTES = 5 * 1024 * 1024;
export const AUTO_SAVE_MAX_LABEL = '5 MB';

/** Each tab's own recovery copy. */
export const autoSaveKeyForTab = (tabId: string): string => `web-katrain:tab_auto_saved_game.${tabId}:v1`;
const tabLockName = (tabId: string): string => `web-katrain:tab.${tabId}:v1`;

const createTabId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};

let tabId: string | null = null;

const getTabId = (): string => {
  if (tabId) return tabId;
  const stored = readSessionStorage(TAB_ID_KEY);
  tabId = stored && /^[\w-]{1,64}$/.test(stored) ? stored : createTabId();
  writeSessionStorage(TAB_ID_KEY, tabId);
  return tabId;
};

/** Where this tab keeps its recovery copy. */
export const currentAutoSaveKey = (): string => autoSaveKeyForTab(getTabId());

let claimedTab: Promise<string> | null = null;

/**
 * Marks this tab as open for as long as it is, by holding a lock named after
 * it, so another tab can tell this tab's copy from one left by a tab that has
 * gone. "Duplicate tab" copies sessionStorage, and with it the id: the copy
 * finds the lock taken and starts an id of its own.
 */
const claimTab = (): Promise<string> => {
  claimedTab ??= (async () => {
    const id = getTabId();
    if ((await holdCrossTabLock(tabLockName(id))) !== 'busy') return id;
    tabId = createTabId();
    writeSessionStorage(TAB_ID_KEY, tabId);
    await holdCrossTabLock(tabLockName(tabId));
    return tabId;
  })();
  return claimedTab;
};

const getDefaultStorage = (): AutoSaveStorage | null => {
  return getLocalStorage();
};

function getSerializedByteLength(value: string): number {
  try {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(value).byteLength;
    }
  } catch {
    // Fall back to UTF-16 length if TextEncoder is unavailable or blocked.
  }
  return value.length;
}

function readSnapshotAt(storage: AutoSaveStorage, key: string): AutoSavedGame | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AutoSavedGame> | null;
    if (!parsed || parsed.version !== 1) return null;
    if (typeof parsed.sgf !== 'string' || !parsed.sgf.trim()) return null;
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;
    return { version: 1, savedAt: parsed.savedAt, sgf: parsed.sgf };
  } catch {
    return null;
  }
}

function removeQuietly(storage: AutoSaveStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}

function storedKeys(storage: AutoSaveStorage): string[] {
  const keys: string[] = [];
  try {
    if (typeof storage.key !== 'function' || typeof storage.length !== 'number') return keys;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key) keys.push(key);
    }
  } catch {
    // Storage that cannot be listed has no leftovers to find.
  }
  return keys;
}

/** This tab's recovery copy. */
export function readAutoSavedGame(storage: AutoSaveStorage | null = getDefaultStorage()): AutoSavedGame | null {
  if (!storage) return null;
  return readSnapshotAt(storage, currentAutoSaveKey());
}

/**
 * Writes this tab's recovery copy.
 *
 * A write that fails also removes the copy written before it. Left in place,
 * that older copy was offered at the next launch -- after a toast had said
 * this game would not come back -- as a version of the game missing whatever
 * the failed writes were meant to keep.
 */
export function writeAutoSavedGame(
  sgf: string,
  storage: AutoSaveStorage | null = getDefaultStorage(),
  savedAt = Date.now()
): AutoSaveWriteResult {
  if (!storage) return 'failed';
  const key = currentAutoSaveKey();
  if (!sgf.trim()) {
    removeQuietly(storage, key);
    return 'failed';
  }
  try {
    const snapshot: AutoSavedGame = { version: 1, savedAt, sgf };
    const serialized = JSON.stringify(snapshot);
    if (getSerializedByteLength(serialized) > AUTO_SAVE_MAX_BYTES) {
      storage.removeItem(key);
      return 'too-large';
    }
    storage.setItem(key, serialized);
    return 'saved';
  } catch {
    removeQuietly(storage, key);
    return 'failed';
  }
}

/** Removes this tab's recovery copy; other tabs' copies are theirs. */
export function clearAutoSavedGame(storage: AutoSaveStorage | null = getDefaultStorage()): void {
  if (!storage) return;
  removeQuietly(storage, currentAutoSaveKey());
}

/**
 * The game to offer at launch, if any.
 *
 * A reload finds this tab's own copy. A new tab or window finds none, and is
 * offered the newest copy left by a tab that is no longer open -- closed with
 * unsaved changes, or crashed -- which it takes over as its own, so offering
 * it again later, or discarding it, is this tab's business. A copy belonging
 * to a tab that is still open is never offered: that tab still has the game.
 * Without Web Locks no tab can be seen to be open, and the newest copy is
 * offered regardless; taking over a live tab's copy duplicates a game rather
 * than losing one.
 */
export async function findRecoverableAutoSave(
  storage: AutoSaveStorage | null = getDefaultStorage()
): Promise<AutoSavedGame | null> {
  if (!storage) return null;
  const ownKey = autoSaveKeyForTab(await claimTab());
  const own = readSnapshotAt(storage, ownKey);
  if (own) return own;

  return withCrossTabLock(ADOPT_LOCK_NAME, async () => {
    const openTabs = await heldCrossTabLocks();
    const candidates = new Set([...storedKeys(storage), LEGACY_AUTO_SAVED_GAME_KEY]);
    const leftovers: Array<{ key: string; snapshot: AutoSavedGame }> = [];
    for (const key of candidates) {
      if (key === ownKey) continue;
      const match = TAB_AUTO_SAVE_KEY_PATTERN.exec(key);
      if (!match && key !== LEGACY_AUTO_SAVED_GAME_KEY) continue;
      if (match && openTabs?.has(tabLockName(match[1]!))) continue;
      const snapshot = readSnapshotAt(storage, key);
      if (snapshot) leftovers.push({ key, snapshot });
    }
    leftovers.sort((a, b) => b.snapshot.savedAt - a.snapshot.savedAt);
    for (const stale of leftovers.slice(1 + MAX_KEPT_LEFTOVERS)) removeQuietly(storage, stale.key);

    const newest = leftovers[0];
    if (!newest) return null;
    try {
      storage.setItem(ownKey, JSON.stringify(newest.snapshot));
      storage.removeItem(newest.key);
    } catch {
      // Not taken over: it stays where it is and is offered again next time.
    }
    return newest.snapshot;
  });
}
