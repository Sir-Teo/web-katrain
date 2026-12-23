import { analysisDetails } from './analysisDetails';
import type { AnalysisResult, CandidateMove, GameSettings } from '../types';
import { EMBEDDED_REVISION } from '../engine/katago/embeddedConfig';
import { nativeSession, pageSession } from '../engine/katago/engineSource';
import { getIndexedDB } from './storage';
import { KATAGO_SMALL_MODEL_PATH } from '../engine/katago/modelDefaults';
import { publicUrl } from './publicUrl';
import { resolveModelUrlForFetch } from './modelUrl';

/**
 * Root evaluations kept across sessions, one record per position, in their
 * own IndexedDB database (`web-katrain-analysis`), so reviewing a game a
 * second time -- reopened from the library, a file or a link -- starts from
 * what the first review found instead of searching again.
 *
 * What is kept is what a review reads: the root values, the candidate moves
 * with their lines, the visits behind them, and root ownership rounded to a
 * byte per point. Not the search tree, and not the network's raw outputs: the
 * worker's own cache holds those for the session, and a tree is many times the
 * size of what it concludes.
 *
 * A position is keyed by a hash of the network and the analysis position key
 * (board, side to move, komi, rules, the moves that led there), so another
 * network, other rules or another komi never read this one's figures. The
 * database holds at most `MAX_RECORDS` positions, about a hundred reviewed
 * games, and drops the oldest past that.
 *
 * A separate database rather than a store in the library's, for the reason
 * practice cards have their own (utils/practiceCardStorage): adding a store
 * means a version bump every open of that database must agree on.
 */

const DB_NAME = 'web-katrain-analysis';
const DB_VERSION = 1;
const STORE = 'evaluations';
const SAVED_AT_INDEX = 'savedAt';
export const MAX_RECORDS = 25_000;

export interface PersistedEvaluation {
  key: string;
  savedAt: number;
  /** Visits the search reached, and the visits it was asked for. */
  visits: number;
  visitsRequested: number;
  rootWinRate: number;
  rootScoreLead: number;
  rootScoreSelfplay?: number;
  rootScoreStdev?: number;
  moves: CandidateMove[];
  /** Root ownership, row-major, Black-positive, as -127..127; absent when the search had none. */
  ownership?: Int8Array;
  ownershipMode?: AnalysisResult['ownershipMode'];
  details?: ReturnType<typeof analysisDetails>;
  boardSize: number;
}

/** cyrb53: a fast 53-bit string hash; two seeds make the key collision-proof in practice. */
function cyrb53(text: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The network a stored evaluation was made with: the engine and its model
 * setting. "Review game" and Batch review both key by it, so either finds
 * what the other stored.
 */
export function persistedEvaluationModelId(settings: Pick<GameSettings, 'engineSource' | 'katagoModelUrl'> & Partial<GameSettings>): string {
  const url = settings.katagoModelUrl.trim();
  const model = settings.engineSource === 'local'
    ? nativeSession(settings.localEngineUrl ?? '')
    : [resolveModelUrlForFetch(url), url === publicUrl(KATAGO_SMALL_MODEL_PATH) || url === KATAGO_SMALL_MODEL_PATH ? 'g170-b6c96-s175395328-d26788732' : pageSession];
  return JSON.stringify(['analysis-v3', settings.engineSource, model,
    settings.engineSource === 'embedded'
      // Automatic threads (0) read and write the records of the fixed 2 they
      // replaced: the network and the budget are the same, and reviews already saved stay found.
      ? [EMBEDDED_REVISION, settings.embeddedMode, settings.embeddedCleanup, settings.embeddedThreads || 2, settings.embeddedOverrides]
      : settings.katagoBackend, settings.katagoBatchSize, settings.humanSlEnabled ? settings.humanSlModelUrl : undefined,
    settings.katagoTuning, settings.katagoConservativePass, settings.katagoFillDameBeforePass, settings.katagoRootPolicyTemperature,
    // A fixed true where the random-symmetry setting stood: it was the default,
    // so the reviews saved before it changed stay found.
    settings.katagoWideRootNoise, true, settings.katagoMaxChildren,
    settings.humanSlEnabled, settings.humanSlProfile, settings.katagoTopK, settings.katagoAnalysisPvLen]);
}

/** The record key for a position analysed with a network. */
export function persistedEvaluationKey(modelUrl: string, positionKey: string): string {
  const text = `${modelUrl}\n${positionKey}`;
  return `${cyrb53(text, 1)}.${cyrb53(text, 2)}`;
}

/** The fields of a candidate a review reads; per-move ownership is left behind. */
function compactMove(move: CandidateMove): CandidateMove {
  const { ownership: _ownership, ownershipStdev: _stdev, ...rest } = move;
  void _ownership;
  void _stdev;
  return rest;
}

/** A record for `analysis`, or null when it has nothing a review could use. */
export function toPersistedEvaluation(args: {
  key: string;
  analysis: AnalysisResult;
  visitsRequested: number;
  savedAt?: number;
}): PersistedEvaluation | null {
  const { analysis } = args;
  if (!Number.isFinite(analysis.rootWinRate) || !Number.isFinite(analysis.rootScoreLead)) return null;
  if (analysis.moves.length === 0) return null;
  const boardSize = analysis.territory.length;
  let ownership: Int8Array | undefined;
  if (analysis.ownershipMode && analysis.ownershipMode !== 'none' && boardSize > 0) {
    ownership = new Int8Array(boardSize * boardSize);
    for (let y = 0; y < boardSize; y++) {
      for (let x = 0; x < boardSize; x++) {
        const value = analysis.territory[y]?.[x] ?? 0;
        ownership[y * boardSize + x] = Math.round(Math.max(-1, Math.min(1, value)) * 127);
      }
    }
  }
  return {
    key: args.key,
    savedAt: args.savedAt ?? Date.now(),
    visits: Math.max(0, Math.floor(analysis.rootVisits ?? 0)),
    visitsRequested: Math.max(0, Math.floor(args.visitsRequested)),
    rootWinRate: analysis.rootWinRate,
    rootScoreLead: analysis.rootScoreLead,
    rootScoreSelfplay: analysis.rootScoreSelfplay,
    rootScoreStdev: analysis.rootScoreStdev,
    moves: analysis.moves.map(compactMove),
    details: analysisDetails(analysis),
    ...(ownership ? { ownership, ownershipMode: analysis.ownershipMode } : {}),
    boardSize,
  };
}

/** The analysis a record stands for, as a node stores it. */
export function fromPersistedEvaluation(record: PersistedEvaluation): AnalysisResult {
  const size = record.boardSize;
  const territory: number[][] = [];
  for (let y = 0; y < size; y++) {
    const row: number[] = [];
    for (let x = 0; x < size; x++) row.push(record.ownership ? (record.ownership[y * size + x] ?? 0) / 127 : 0);
    territory.push(row);
  }
  return {
    rootWinRate: record.rootWinRate,
    rootScoreLead: record.rootScoreLead,
    rootScoreSelfplay: record.rootScoreSelfplay,
    rootScoreStdev: record.rootScoreStdev,
    rootVisits: record.visits,
    moves: record.moves,
    territory,
    policy: undefined,
    ownershipStdev: undefined,
    ...analysisDetails(record.details ?? {}),
    ownershipMode: record.ownership ? (record.ownershipMode ?? 'root') : 'none',
  };
}

function isPersistedEvaluation(value: unknown): value is PersistedEvaluation {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<PersistedEvaluation>;
  return typeof record.key === 'string'
    && typeof record.visits === 'number'
    && typeof record.boardSize === 'number'
    && Number.isFinite(record.rootWinRate)
    && Number.isFinite(record.rootScoreLead)
    && Array.isArray(record.moves)
    && record.moves.length > 0;
}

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
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex(SAVED_AT_INDEX, 'savedAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open the analysis database'));
  });

/**
 * The records held for `keys`, by key. Never throws: without a working
 * database a review simply searches, so a failure reads as nothing stored.
 */
export async function loadPersistedEvaluations(keys: readonly string[]): Promise<Map<string, PersistedEvaluation>> {
  const found = new Map<string, PersistedEvaluation>();
  if (keys.length === 0 || !getIndexedDB()) return found;
  try {
    const db = await openDb();
    try {
      const store = db.transaction(STORE, 'readonly').objectStore(STORE);
      const records = await Promise.all(keys.map((key) => requestToPromise(store.get(key)).catch(() => undefined)));
      records.forEach((record) => {
        if (isPersistedEvaluation(record)) found.set(record.key, record);
      });
    } finally {
      db.close();
    }
  } catch {
    // Nothing stored, as far as the caller can tell.
  }
  return found;
}

/**
 * Stores `records`, replacing older ones for the same positions, and drops
 * the oldest past `MAX_RECORDS`. Resolves false when the database could not
 * take them; the review it came from is unaffected.
 */
export async function persistEvaluations(
  records: readonly PersistedEvaluation[],
  maxRecords: number = MAX_RECORDS
): Promise<boolean> {
  if (records.length === 0) return true;
  if (!getIndexedDB()) return false;
  try {
    const db = await openDb();
    try {
      // One request per transaction past the writes: a transaction commits
      // once nothing is pending, so a read awaited inside it may find it gone.
      const write = db.transaction(STORE, 'readwrite');
      for (const record of records) write.objectStore(STORE).put(record);
      await transactionDone(write);
      const count = await requestToPromise(db.transaction(STORE, 'readonly').objectStore(STORE).count());
      const excess = count - Math.max(0, maxRecords);
      if (excess > 0) {
        const oldest = await requestToPromise(
          db.transaction(STORE, 'readonly').objectStore(STORE).index(SAVED_AT_INDEX).getAllKeys(null, excess)
        );
        const prune = db.transaction(STORE, 'readwrite');
        for (const key of oldest) prune.objectStore(STORE).delete(key);
        await transactionDone(prune);
      }
    } finally {
      db.close();
    }
    return true;
  } catch {
    return false;
  }
}

/** Forgets every stored evaluation, as "Clear analysis" asks. */
export async function clearPersistedEvaluations(): Promise<void> {
  if (!getIndexedDB()) return;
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
