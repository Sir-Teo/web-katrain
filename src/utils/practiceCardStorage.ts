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
 * localStorage key instead. The key itself signals work the database has
 * not seen, even if IndexedDB was missing entirely. On recovery that copy
 * is merged in (newest `updatedAt` wins) and the key is cleared. As
 * with the library (see `mergeLibrariesByNewest`), a card deleted during an
 * outage can come back; losing progress is the worse failure.
 */

const DB_NAME = 'web-katrain-practice';
const DB_VERSION = 1;
const CARD_STORE = 'cards';
const PRACTICE_FALLBACK_KEY = 'web-katrain:practice_cards:v1';
// Earlier builds also set a marker, cleared on recovery.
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

const writeDb = async (change: { put?: readonly PracticeCard[]; remove?: readonly string[] }): Promise<void> => {
  const db = await openPracticeDb();
  try {
    const tx = db.transaction(CARD_STORE, 'readwrite');
    const store = tx.objectStore(CARD_STORE);
    for (const id of change.remove ?? []) store.delete(id);
    for (const card of change.put ?? []) store.put(card);
    await transactionDone(tx);
  } finally {
    db.close();
  }
};

const readFallback = (raw: string | null): PracticeCard[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? normalizeAll(parsed) : [];
  } catch {
    return [];
  }
};

/** Newest `updatedAt` wins for a card both copies hold; see the module comment. */
const mergePracticeCardsByNewest = (stored: readonly PracticeCard[], fallback: readonly PracticeCard[]): PracticeCard[] => {
  const byId = new Map<string, PracticeCard>();
  for (const card of [...stored, ...fallback]) {
    const existing = byId.get(card.id);
    if (!existing || card.updatedAt > existing.updatedAt) byId.set(card.id, card);
  }
  return [...byId.values()];
};

// A tab may have started with only the local copy after a failed read.
// Compare and update in one transaction so a partial deck cannot erase
// unseen cards or overwrite progress saved by another tab.
const reconcile = async (raw: string, incoming: readonly PracticeCard[], remove: readonly string[] = []) => {
  const db = await openPracticeDb();
  try {
    const tx = db.transaction(CARD_STORE, 'readwrite');
    const store = tx.objectStore(CARD_STORE);
    const merged = requestToPromise(store.getAll()).then(records => {
      const stored = normalizeAll(records);
      const current = new Map(stored.map(card => [card.id, card]));
      const cards = mergePracticeCardsByNewest(stored, incoming);
      for (const card of cards) {
        if (current.get(card.id) !== card) store.put(card);
      }
      for (const id of remove) store.delete(id);
      return cards;
    });
    const [cards] = await Promise.all([merged, transactionDone(tx)]);
    if (readLocalStorage(PRACTICE_FALLBACK_KEY) === raw) {
      removeLocalStorage(PRACTICE_FALLBACK_KEY);
      removeLocalStorage(FALLBACK_UNFLUSHED_KEY);
    }
    return cards;
  } finally {
    db.close();
  }
};

export async function loadPracticeCards(): Promise<{ cards: PracticeCard[]; location: PracticeStorageLocation }> {
  const raw = readLocalStorage(PRACTICE_FALLBACK_KEY);
  const fallback = readFallback(raw);
  const location = getLocalStorage() ? 'local' : 'memory';
  if (!getIndexedDB()) return { cards: fallback, location };
  try {
    if (raw) {
      try {
        return { cards: await reconcile(raw, fallback), location: 'indexeddb' };
      } catch {
        // Quota errors can block writes while the full deck is readable.
        return { cards: mergePracticeCardsByNewest(await readDb(), fallback), location };
      }
    }
    return { cards: await readDb(), location: 'indexeddb' };
  } catch {
    return { cards: fallback, location };
  }
}

/** Persist only the change on a healthy database. Keep the whole collection
 * locally during an outage and merge it back when the database recovers. */
export async function persistPracticeCards(
  all: readonly PracticeCard[],
  change: { put?: readonly PracticeCard[]; remove?: readonly string[] }
): Promise<PracticeStorageLocation> {
  const pending = (raw: string | null) => raw ? mergePracticeCardsByNewest(all, readFallback(raw))
    .filter(card => !change.remove?.includes(card.id)) : all;
  if (getIndexedDB()) {
    try {
      const raw = readLocalStorage(PRACTICE_FALLBACK_KEY);
      if (raw) await reconcile(raw, pending(raw), change.remove);
      else await writeDb(change);
      return 'indexeddb';
    } catch {
      // Fall through to the fallback copy.
    }
  }
  // A second tab could have written a fallback while this tab waited.
  const latest = pending(readLocalStorage(PRACTICE_FALLBACK_KEY));
  return writeLocalStorage(PRACTICE_FALLBACK_KEY, JSON.stringify(latest)) ? 'local' : 'memory';
}
