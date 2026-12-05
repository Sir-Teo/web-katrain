import { normalizePracticeCard, type PracticeCard } from './practiceCards';
import { getIndexedDB, getLocalStorage, readLocalStorage, removeLocalStorage, writeLocalStorage } from './storage';

/**
 * Where practice cards live: their own IndexedDB database, one record per card.
 *
 * A database of their own rather than a store inside the library's: the
 * library opens `web-katrain-library` at a fixed version, and adding a store
 * there means a version bump every open of that database has to agree on --
 * including a second tab still running the old build, whose open would then
 * fail and take the library with it. Cards share nothing with library items
 * but the origin.
 *
 * One record per card, written as it changes: an answer touches one card, and
 * a collection of a few hundred should not be rewritten for it.
 *
 * When IndexedDB is missing or failing, the whole collection goes to a
 * localStorage key instead -- cards are a few kilobytes each -- marked as
 * holding work the database has not seen. The next time the database answers,
 * that copy is merged in (newest `updatedAt` wins) and the mark cleared. As
 * with the library (see `mergeLibrariesByNewest`), a card deleted during an
 * outage can come back; losing progress is the worse failure.
 */

const DB_NAME = 'web-katrain-practice';
const DB_VERSION = 1;
const CARD_STORE = 'cards';
export const PRACTICE_FALLBACK_KEY = 'web-katrain:practice_cards:v1';
const FALLBACK_UNFLUSHED_KEY = 'web-katrain:practice_cards_unflushed:v1';

/** Where the last write landed: the database, the fallback key, or nowhere but memory. */
export type PracticeStorageLocation = 'indexeddb' | 'local' | 'memory';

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

const openPracticeDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const indexedDb = getIndexedDB();
    if (!indexedDb) {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDb.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CARD_STORE)) db.createObjectStore(CARD_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open the practice database'));
  });

const normalizeAll = (records: readonly unknown[]): PracticeCard[] => {
  const cards: PracticeCard[] = [];
  for (const record of records) {
    const card = normalizePracticeCard(record);
    if (card) cards.push(card);
  }
  return cards;
};

const readDb = async (): Promise<PracticeCard[]> => {
  const db = await openPracticeDb();
  try {
    const tx = db.transaction(CARD_STORE, 'readonly');
    return normalizeAll(await requestToPromise(tx.objectStore(CARD_STORE).getAll()));
  } finally {
    db.close();
  }
};

const writeDb = async (change: { put?: readonly PracticeCard[]; remove?: readonly string[]; replace?: boolean }): Promise<void> => {
  const db = await openPracticeDb();
  try {
    const tx = db.transaction(CARD_STORE, 'readwrite');
    const store = tx.objectStore(CARD_STORE);
    if (change.replace) store.clear();
    for (const id of change.remove ?? []) store.delete(id);
    for (const card of change.put ?? []) store.put(card);
    await transactionDone(tx);
  } finally {
    db.close();
  }
};

const readFallback = (): PracticeCard[] => {
  const raw = readLocalStorage(PRACTICE_FALLBACK_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? normalizeAll(parsed) : [];
  } catch {
    return [];
  }
};

const hasUnflushedFallback = (): boolean => readLocalStorage(FALLBACK_UNFLUSHED_KEY) === 'true';

const clearFallback = (): void => {
  removeLocalStorage(PRACTICE_FALLBACK_KEY);
  removeLocalStorage(FALLBACK_UNFLUSHED_KEY);
};

const writeFallback = (cards: readonly PracticeCard[], databaseExists: boolean): PracticeStorageLocation => {
  if (!getLocalStorage()) return 'memory';
  if (!writeLocalStorage(PRACTICE_FALLBACK_KEY, JSON.stringify(cards))) return 'memory';
  // Only worth marking when there is a database to reconcile with later.
  if (databaseExists) writeLocalStorage(FALLBACK_UNFLUSHED_KEY, 'true');
  return 'local';
};

/** Newest `updatedAt` wins for a card both copies hold; see the module comment. */
export const mergePracticeCardsByNewest = (stored: readonly PracticeCard[], fallback: readonly PracticeCard[]): PracticeCard[] => {
  const byId = new Map<string, PracticeCard>();
  for (const card of [...stored, ...fallback]) {
    const existing = byId.get(card.id);
    if (!existing || card.updatedAt > existing.updatedAt) byId.set(card.id, card);
  }
  return [...byId.values()];
};

export async function loadPracticeCards(): Promise<{ cards: PracticeCard[]; location: PracticeStorageLocation }> {
  if (!getIndexedDB()) {
    return { cards: readFallback(), location: getLocalStorage() ? 'local' : 'memory' };
  }
  try {
    const stored = await readDb();
    if (!hasUnflushedFallback()) return { cards: stored, location: 'indexeddb' };
    const merged = mergePracticeCardsByNewest(stored, readFallback());
    await writeDb({ put: merged, replace: true });
    clearFallback();
    return { cards: merged, location: 'indexeddb' };
  } catch {
    // A failed read must not be written back over the database: the fallback
    // is shown, and the next good write reconciles the two.
    return { cards: readFallback(), location: getLocalStorage() ? 'local' : 'memory' };
  }
}

/**
 * Persists a change. `all` is the whole collection after it, used when the
 * database cannot take the change and the fallback needs a full copy -- and to
 * flush that copy back once the database answers again.
 */
export async function persistPracticeCards(
  all: readonly PracticeCard[],
  change: { put?: readonly PracticeCard[]; remove?: readonly string[] }
): Promise<PracticeStorageLocation> {
  const databaseExists = !!getIndexedDB();
  if (databaseExists) {
    try {
      if (hasUnflushedFallback()) {
        // Memory holds everything, so the database becomes an exact copy of it
        // and the outage copy is no longer needed.
        await writeDb({ put: all, replace: true });
        clearFallback();
      } else {
        await writeDb(change);
      }
      return 'indexeddb';
    } catch {
      // Fall through to the fallback copy.
    }
  }
  return writeFallback(all, databaseExists);
}
