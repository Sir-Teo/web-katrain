import { getIndexedDB } from './storage';
import { normalizeReviewSummary, type ReviewSummary } from './reviewSummary';

/**
 * Where review summaries live: their own IndexedDB database
 * (`web-katrain-reviews`), one record per game, keyed by the game's review key.
 *
 * Their own database for the reason practice cards and stored evaluations
 * have theirs: a store added to another database's means a version bump every
 * open of that database has to agree on. Without IndexedDB they are kept in
 * memory for the session, which is what the review that made them can still
 * use.
 */

const DB_NAME = 'web-katrain-reviews';
const DB_VERSION = 1;
const STORE = 'reviewSummaries';

/** Summaries the database could not take, kept for the session. */
const memory = new Map<string, ReviewSummary>();
const listeners = new Set<() => void>();

/** Calls `listener` whenever a summary is saved or removed in this tab. */
export function subscribeReviewSummaries(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const notify = () => {
  for (const listener of [...listeners]) listener();
};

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
    let request: IDBOpenDBRequest;
    try {
      request = indexedDb.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open the review database'));
  });

/** Every stored summary, oldest review first. Never throws. */
export async function loadReviewSummaries(): Promise<ReviewSummary[]> {
  const found = new Map(memory);
  if (getIndexedDB()) {
    try {
      const db = await openDb();
      try {
        const records = await requestToPromise(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
        for (const record of records) {
          const summary = normalizeReviewSummary(record);
          const held = summary ? found.get(summary.key) : undefined;
          if (summary && (!held || held.reviewedAt <= summary.reviewedAt)) found.set(summary.key, summary);
        }
      } finally {
        db.close();
      }
    } catch {
      // What memory holds is all there is.
    }
  }
  return [...found.values()].sort((a, b) => a.reviewedAt - b.reviewedAt);
}

/** The summary of one game, or null. Never throws. */
export async function loadReviewSummary(key: string): Promise<ReviewSummary | null> {
  const held = memory.get(key) ?? null;
  if (!getIndexedDB()) return held;
  try {
    const db = await openDb();
    try {
      const stored = normalizeReviewSummary(await requestToPromise(db.transaction(STORE, 'readonly').objectStore(STORE).get(key)));
      if (!stored) return held;
      return held && held.reviewedAt > stored.reviewedAt ? held : stored;
    } finally {
      db.close();
    }
  } catch {
    return held;
  }
}

/**
 * Keeps a summary, replacing the game's last. A library item id the new one
 * lacks is carried over, so reviewing a library game opened from a file still
 * links back to it. Resolves false when only memory took it.
 */
export async function saveReviewSummary(summary: ReviewSummary): Promise<boolean> {
  const previous = await loadReviewSummary(summary.key);
  const record: ReviewSummary = { ...summary, libraryItemId: summary.libraryItemId ?? previous?.libraryItemId ?? null };
  let stored = false;
  if (getIndexedDB()) {
    try {
      const db = await openDb();
      try {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(record);
        await transactionDone(tx);
        stored = true;
      } finally {
        db.close();
      }
    } catch {
      stored = false;
    }
  }
  if (stored) memory.delete(record.key);
  else memory.set(record.key, record);
  notify();
  return stored;
}

/** Forgets every summary, as clearing the analysis does. */
export async function clearReviewSummaries(): Promise<void> {
  memory.clear();
  if (getIndexedDB()) {
    try {
      const db = await openDb();
      try {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).clear();
        await transactionDone(tx);
      } finally {
        db.close();
      }
    } catch {
      // Already as empty as it can be made.
    }
  }
  notify();
}
