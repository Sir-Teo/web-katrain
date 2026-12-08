import { joinSentences, translate, translatePlural } from '../i18n/translate';
import type { AppLocaleId } from '../types';
import { getIndexedDB } from './storage';
import type { DeviceHold } from './deviceLoad';

/**
 * Batch review's queue: the games waiting to be reviewed in the background,
 * the one under way and the ones done, kept in IndexedDB
 * (`web-katrain-batch-review`) so a reload, a crash or closing the app picks
 * up where it stopped. A job carries its game's SGF, so it does not depend
 * on the library item it came from staying put while it waits.
 *
 * What a job has searched is not kept here: each position's result goes to
 * the stored evaluations (utils/analysisPersistence) as it lands, and a
 * resumed job reads them back, so only the positions in flight are searched
 * twice.
 */

export type BatchReviewJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled';
export type BatchReviewJobPhase = 'pass' | 'keyMoves' | 'puzzles';

export interface BatchReviewJob {
  id: string;
  /** The game's review key (utils/reviewGameTree): one job per game. */
  gameKey: string;
  libraryItemId: string | null;
  title: string;
  sgf: string;
  status: BatchReviewJobStatus;
  phase: BatchReviewJobPhase | null;
  /** Progress through the phase. */
  done: number;
  total: number;
  /** Positions on the main line, for the time estimate. */
  positions: number;
  /** Queue order; lower runs first. */
  order: number;
  addedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  /** Puzzles the review kept as practice cards. */
  puzzles: number;
}

/** What a caller hands the queue for one game. */
export interface BatchReviewGameInput {
  gameKey: string;
  positions: number;
  sgf: string;
  title: string;
  libraryItemId: string | null;
}

const createJobId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};

const isActive = (job: BatchReviewJob): boolean => job.status === 'queued' || job.status === 'running';

/**
 * New jobs for `games`, after the ones already queued. A game already waiting
 * or under way is not queued twice; one reviewed before is queued again only
 * when `again` is set (its stored evaluations make the second run quick).
 */
export function planBatchJobs(
  existing: readonly BatchReviewJob[],
  games: readonly BatchReviewGameInput[],
  now: number,
  options: { again?: boolean } = {}
): { jobs: BatchReviewJob[]; skipped: number } {
  const blocked = new Set(existing.filter((job) => isActive(job) || (!options.again && job.status === 'done')).map((job) => job.gameKey));
  let order = existing.reduce((max, job) => Math.max(max, job.order), 0);
  const jobs: BatchReviewJob[] = [];
  let skipped = 0;
  for (const game of games) {
    if (blocked.has(game.gameKey)) {
      skipped++;
      continue;
    }
    blocked.add(game.gameKey);
    jobs.push({
      id: createJobId(),
      gameKey: game.gameKey,
      libraryItemId: game.libraryItemId,
      title: game.title,
      sgf: game.sgf,
      status: 'queued',
      phase: null,
      done: 0,
      total: 0,
      positions: game.positions,
      order: ++order,
      addedAt: now,
      startedAt: null,
      finishedAt: null,
      error: null,
      puzzles: 0,
    });
  }
  return { jobs, skipped };
}

/** The job to run next: the earliest queued. */
export function nextBatchJob(jobs: readonly BatchReviewJob[]): BatchReviewJob | null {
  let next: BatchReviewJob | null = null;
  for (const job of jobs) {
    if (job.status !== 'queued') continue;
    if (!next || job.order < next.order) next = job;
  }
  return next;
}

/**
 * The queue as a fresh page finds it: a job left "running" by a page that
 * went away is queued again, ahead of the rest as it was.
 */
export function resumeBatchJobs(jobs: readonly BatchReviewJob[]): BatchReviewJob[] {
  return jobs.map((job) => (job.status === 'running' ? { ...job, status: 'queued', phase: null, done: 0, total: 0 } : job));
}

/** Jobs in the order the panel lists them: by queue order. */
export function sortBatchJobs(jobs: readonly BatchReviewJob[]): BatchReviewJob[] {
  return [...jobs].sort((a, b) => a.order - b.order);
}

/**
 * Searches one game still needs, by kind: every position once in the first
 * pass, then the key moves' (twelve moves, two positions each) and a few
 * puzzle checks deeper.
 */
export const BATCH_KEY_SEARCHES_PER_GAME = 24;
export const BATCH_PUZZLE_SEARCHES_PER_GAME = 6;

/**
 * Milliseconds left in the queue: what each unfinished job has still to
 * search, at the time a search of each kind has been taking. A job part-way
 * through counts only what is left of its phase.
 */
export function estimateBatchRemainingMs(
  jobs: readonly BatchReviewJob[],
  rates: { passMs: number; keyMs: number }
): number {
  let total = 0;
  for (const job of jobs) {
    if (!isActive(job)) continue;
    const keySearches = BATCH_KEY_SEARCHES_PER_GAME + BATCH_PUZZLE_SEARCHES_PER_GAME;
    if (job.status === 'queued' || job.phase === null) {
      total += job.positions * rates.passMs + keySearches * rates.keyMs;
    } else if (job.phase === 'pass') {
      total += Math.max(0, job.total - job.done) * rates.passMs + keySearches * rates.keyMs;
    } else if (job.phase === 'keyMoves') {
      total += (Math.max(0, job.total - job.done) + BATCH_PUZZLE_SEARCHES_PER_GAME) * rates.keyMs;
    } else {
      total += Math.max(0, job.total - job.done) * rates.keyMs;
    }
  }
  return total;
}

/** "about 3 minutes", "under a minute", for the panel. */
export function formatBatchEta(ms: number, locale: AppLocaleId = 'en'): string {
  if (!Number.isFinite(ms) || ms <= 0) return translate(locale, 'batch.eta.nearlyDone');
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return translate(locale, 'batch.eta.underMinute');
  if (minutes < 60) return translatePlural(locale, 'batch.eta.minutes', minutes, { count: minutes });
  const hours = Math.round(minutes / 6) / 10;
  return translatePlural(locale, 'batch.eta.hours', hours, { count: hours });
}

const HOLD_KEYS = {
  hidden: 'batch.state.hidden',
  'save-data': 'batch.state.saveData',
  battery: 'batch.state.battery',
} as const satisfies Record<DeviceHold, string>;

/** The toast for games handed to the queue. */
export function describeBatchQueued(
  result: { added: number; skipped: number; invalid?: number },
  locale: AppLocaleId = 'en'
): { message: string; type: 'success' | 'info' } {
  const notes: string[] = [];
  if (result.skipped > 0) notes.push(translatePlural(locale, 'batchQueue.alreadyQueued', result.skipped, { count: result.skipped }));
  if (result.invalid) notes.push(translatePlural(locale, 'batchQueue.unreadable', result.invalid, { count: result.invalid }));
  if (result.added > 0) {
    const queued = translatePlural(locale, 'batchQueue.queued', result.added, { count: result.added });
    return { message: joinSentences(locale, [queued, ...notes]), type: 'success' };
  }
  return {
    message: notes.length > 0
      ? translate(locale, 'batchQueue.nothingNew', { notes: joinSentences(locale, notes) })
      : translate(locale, 'batchQueue.noGames'),
    type: 'info',
  };
}

/** What the queue as a whole is doing, in a sentence, for the panel's status line. */
export function describeBatchQueue(view: {
  jobs: readonly BatchReviewJob[];
  paused: boolean;
  hold: DeviceHold | null;
  waitingForEngine: boolean;
  otherTab: boolean;
  error: string | null;
  rates: { passMs: number; keyMs: number };
}, locale: AppLocaleId = 'en'): string {
  const active = view.jobs.filter(isActive);
  if (view.error) return view.error;
  if (active.length === 0) return translate(locale, view.jobs.length > 0 ? 'batch.allDone' : 'batch.empty');
  const left = translatePlural(locale, 'batch.left', active.length, {
    count: active.length,
    eta: formatBatchEta(estimateBatchRemainingMs(view.jobs, view.rates), locale),
  });
  const state = view.paused
    ? 'batch.state.paused'
    : view.hold
      ? HOLD_KEYS[view.hold]
      : view.otherTab
        ? 'batch.state.otherTab'
        : view.waitingForEngine
          ? 'batch.state.waiting'
          : 'batch.state.running';
  return joinSentences(locale, [translate(locale, state), left]);
}

/** One job's state, for its row in the panel. */
export function describeBatchJob(
  job: Pick<BatchReviewJob, 'status' | 'phase' | 'done' | 'total' | 'error' | 'puzzles'>,
  locale: AppLocaleId = 'en'
): string {
  const progress = { done: job.done, total: job.total };
  switch (job.status) {
    case 'queued':
      return translate(locale, 'batch.job.waiting');
    case 'running':
      if (job.phase === 'pass') return translate(locale, 'batch.job.pass', progress);
      if (job.phase === 'keyMoves') return translate(locale, 'batch.job.keyMoves', progress);
      if (job.phase === 'puzzles') return translate(locale, 'batch.job.puzzles', progress);
      return translate(locale, 'batch.job.starting');
    case 'done':
      return job.puzzles > 0
        ? translatePlural(locale, 'batch.job.reviewedPuzzles', job.puzzles, { count: job.puzzles })
        : translate(locale, 'batch.job.reviewed');
    case 'failed':
      return job.error ? translate(locale, 'batch.job.failedWith', { error: job.error }) : translate(locale, 'batch.job.failed');
    case 'canceled':
      return translate(locale, 'batch.job.canceled');
  }
}

/** How far a job has got, 0 to 1: the pass is most of a review, the deeper steps the rest. */
export function batchJobFraction(job: Pick<BatchReviewJob, 'status' | 'phase' | 'done' | 'total'>): number {
  if (job.status === 'done') return 1;
  if (job.status !== 'running' || !job.phase) return 0;
  const within = job.total > 0 ? Math.min(1, job.done / job.total) : 1;
  if (job.phase === 'pass') return 0.6 * within;
  if (job.phase === 'keyMoves') return 0.6 + 0.3 * within;
  return 0.9 + 0.1 * within;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

const DB_NAME = 'web-katrain-batch-review';
const DB_VERSION = 1;
const STORE = 'batchJobs';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const STATUSES: readonly BatchReviewJobStatus[] = ['queued', 'running', 'done', 'failed', 'canceled'];
const PHASES: readonly BatchReviewJobPhase[] = ['pass', 'keyMoves', 'puzzles'];

/** A job from storage, or null for anything that does not hold together. */
export function normalizeBatchJob(raw: unknown): BatchReviewJob | null {
  if (!isRecord(raw)) return null;
  const { id, gameKey, sgf, title } = raw;
  if (typeof id !== 'string' || !id || typeof gameKey !== 'string' || !gameKey || typeof sgf !== 'string' || !sgf) return null;
  const status = STATUSES.includes(raw.status as BatchReviewJobStatus) ? (raw.status as BatchReviewJobStatus) : null;
  if (!status || !finite(raw.order)) return null;
  const count = (value: unknown) => (finite(value) ? Math.max(0, Math.floor(value)) : 0);
  return {
    id,
    gameKey,
    libraryItemId: typeof raw.libraryItemId === 'string' ? raw.libraryItemId : null,
    title: typeof title === 'string' && title ? title : 'Untitled game',
    sgf,
    status,
    phase: PHASES.includes(raw.phase as BatchReviewJobPhase) ? (raw.phase as BatchReviewJobPhase) : null,
    done: count(raw.done),
    total: count(raw.total),
    positions: count(raw.positions),
    order: raw.order,
    addedAt: finite(raw.addedAt) ? raw.addedAt : 0,
    startedAt: finite(raw.startedAt) ? raw.startedAt : null,
    finishedAt: finite(raw.finishedAt) ? raw.finishedAt : null,
    error: typeof raw.error === 'string' ? raw.error : null,
    puzzles: count(raw.puzzles),
  };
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
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open the batch review database'));
  });

/** Whether the queue can outlive this page. */
export const batchQueueIsPersistent = (): boolean => !!getIndexedDB();

/** Every stored job; an empty queue when the database cannot be read. */
export async function loadBatchJobs(): Promise<BatchReviewJob[]> {
  if (!getIndexedDB()) return [];
  try {
    const db = await openDb();
    try {
      const records = await requestToPromise(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
      return records.map(normalizeBatchJob).filter((job): job is BatchReviewJob => job !== null);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** Writes jobs and removes others by id, in one transaction. Resolves false when it did not land. */
export async function writeBatchJobs(change: { put?: readonly BatchReviewJob[]; remove?: readonly string[] }): Promise<boolean> {
  if (!getIndexedDB()) return false;
  if (!change.put?.length && !change.remove?.length) return true;
  try {
    const db = await openDb();
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const id of change.remove ?? []) store.delete(id);
      for (const job of change.put ?? []) store.put(job);
      await transactionDone(tx);
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}
