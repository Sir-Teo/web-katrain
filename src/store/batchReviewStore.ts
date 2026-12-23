import { create } from 'zustand';
import { currentTranslator } from '../i18n/useT';
import type { GameNode, GameSettings } from '../types';
import { getKataGoEngineClient } from '../engine/katago/client';
import type { KataGoAnalysisPayload } from '../engine/katago/types';
import { analysisQueue } from '../utils/analysisQueue';
import {
  fromPersistedEvaluation,
  loadPersistedEvaluations,
  persistEvaluations,
  persistedEvaluationKey,
  persistedEvaluationModelId,
  toPersistedEvaluation,
  type PersistedEvaluation,
} from '../utils/analysisPersistence';
import { isReportReadyAnalysis } from '../utils/analysisCoverage';
import { computeGameReport } from '../utils/gameReport';
import { formatGameInfoTitle } from '../utils/gameInfoDisplay';
import { gameNodeAnalyzeArgs } from '../utils/gameNodeSearch';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import { reviewTier } from '../utils/reviewNetwork';
import { REVIEW_KEY_SATISFIED_VISITS, reviewKeyMoveBudget, reviewPassBudget, selectReviewKeyMoves } from '../utils/progressiveReview';
import { findOwnGamePuzzles, searchedVisits } from '../utils/ownGamePuzzles';
import { buildReviewGame, reviewGameKey, type ReviewGame } from '../utils/reviewGameTree';
import {
  BATCH_PUZZLE_SEARCHES_PER_GAME,
  batchQueueIsPersistent,
  loadBatchJobs,
  nextBatchJob,
  planBatchJobs,
  resumeBatchJobs,
  sortBatchJobs,
  writeBatchJobs,
  type BatchReviewGameInput,
  type BatchReviewJob,
  type BatchReviewJobPhase,
} from '../utils/batchReviewQueue';
import { currentDeviceHold, watchDeviceLoad, type DeviceHold } from '../utils/deviceLoad';
import { broadcastCrossTab, subscribeCrossTab, tryCrossTabLock, withCrossTabLock } from '../utils/crossTab';
import { readLocalStorage, removeLocalStorage, writeLocalStorage } from '../utils/storage';
import { nodeAnalysisPositionKey } from './gameTree';
import { isAnalysisCanceled, storeGameNodeAnalysis, useGameStore } from './gameStore';
import { keepReviewResults, studentSidesFor } from './reviewResults';

/**
 * Batch review: games reviewed in the background, one at a time, with the
 * same two-pass review "Review game" runs on the open board -- every position
 * shallow, then the costliest moves deeper -- and one more step for puzzles:
 * the few positions that look like an only move or a clear miss but were not
 * searched deep enough to say so are searched again.
 *
 * What it finds goes where the open board's review puts it: each position's
 * result to the stored evaluations (utils/analysisPersistence), and the game's
 * summary and puzzles (store/reviewResults). Opening a reviewed game reads them
 * back (store/studyServices), so its review is there at once.
 *
 * It never stands in the way of anything the user asked for. Its searches sit
 * at the bottom of the analysis queue, wait while anything else is queued or
 * running, and give way at once when something arrives: live analysis
 * preempts them, and anything else queued makes this cancel its own search
 * and retry it later. It holds while the tab is hidden, the browser saves
 * data or the battery runs low (utils/deviceLoad), and one tab runs it at a
 * time.
 */

export const BATCH_REVIEW_GROUP = 'batch-review';
/** Below every other kind of analysis (quick game analysis is 10). */
export const BATCH_REVIEW_PRIORITY = 5;
export const BATCH_REVIEW_PAUSED_KEY = 'web-katrain:batch-review-paused:v1';

const CHANNEL = 'web-katrain-batch-review';
const QUEUE_LOCK = 'web-katrain:batch-review-queue';
const RUN_LOCK = 'web-katrain:batch-review-runner';
/** How often a job's progress is written for other tabs and a reload. */
const PROGRESS_WRITE_MS = 3000;
/** How often a waiting runner looks at the engine again. */
const ENGINE_POLL_MS = 400;
/** How often another tab's runner is checked on. */
const OTHER_TAB_RETRY_MS = 10_000;
/** Evaluations written per transaction. */
const EVALUATION_BATCH = 24;

export interface BatchReviewRates {
  passMs: number;
  keyMs: number;
}

/** Before anything was measured: WASM's time caps. */
const DEFAULT_RATES: BatchReviewRates = { passMs: 320, keyMs: 1250 };

export interface BatchReviewState {
  loaded: boolean;
  jobs: BatchReviewJob[];
  /** Paused by the user; kept across reloads. */
  paused: boolean;
  /** Held by the device: tab hidden, saving data, low battery. */
  hold: DeviceHold | null;
  /** Waiting for the engine to finish something the user asked for. */
  waitingForEngine: boolean;
  /** Another tab is running the queue. */
  otherTab: boolean;
  /** Why the queue stopped by itself, until the user resumes it. */
  error: string | null;
  persistent: boolean;
  rates: BatchReviewRates;
  /** The job this tab is running. */
  activeJobId: string | null;

  /** Queues games; resolves to how many were added and skipped as already queued or reviewed. */
  addGames: (games: readonly BatchReviewGameInput[], options?: { again?: boolean }) => Promise<{ added: number; skipped: number }>;
  /** Queues SGF records, reading each; unreadable ones are counted, not queued. */
  addSgfs: (
    items: ReadonlyArray<{ sgf: string; title?: string | null; libraryItemId?: string | null }>,
    options?: { again?: boolean }
  ) => Promise<{ added: number; skipped: number; invalid: number }>;
  pause: () => void;
  resume: () => void;
  cancelJob: (id: string) => Promise<void>;
  cancelAll: () => Promise<void>;
  retryJob: (id: string) => Promise<void>;
  /** Removes finished, failed and canceled jobs from the list. */
  clearFinished: () => Promise<void>;
}

type BatchStopReason = 'pause' | 'cancel' | 'hold';

class BatchStop extends Error {
  readonly reason: BatchStopReason;

  constructor(reason: BatchStopReason) {
    super(`Batch review stopped: ${reason}`);
    this.name = 'BatchStop';
    this.reason = reason;
  }
}

const readPaused = (): boolean => readLocalStorage(BATCH_REVIEW_PAUSED_KEY) === '1';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const now = (): number => Date.now();

const errorText = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error);
  return text.trim() || 'The engine stopped.';
};

/** Only this tab's memory, when IndexedDB is missing or refused a write. */
let memoryJobs: BatchReviewJob[] = [];

export const useBatchReviewStore = create<BatchReviewState>((set, get) => ({
  loaded: false,
  jobs: [],
  paused: readPaused(),
  hold: null,
  waitingForEngine: false,
  otherTab: false,
  error: null,
  persistent: batchQueueIsPersistent(),
  rates: DEFAULT_RATES,
  activeJobId: null,

  addGames: async (games, options) => {
    await ensureLoaded();
    let added = 0;
    let skipped = 0;
    await mutateJobs((jobs) => {
      const plan = planBatchJobs(jobs, games, now(), options);
      added = plan.jobs.length;
      skipped = plan.skipped;
      return { put: plan.jobs };
    });
    if (added > 0) {
      set({ error: null });
      void pumpBatchQueue();
    }
    return { added, skipped };
  },

  addSgfs: async (items, options) => {
    const settings = useGameStore.getState().settings;
    const games: BatchReviewGameInput[] = [];
    let invalid = 0;
    for (const item of items) {
      const input = batchGameInput(item.sgf, settings, item.title ?? null, item.libraryItemId ?? null);
      if (input) games.push(input);
      else invalid++;
    }
    const result = games.length > 0 ? await get().addGames(games, options) : { added: 0, skipped: 0 };
    return { ...result, invalid };
  },

  pause: () => {
    writeLocalStorage(BATCH_REVIEW_PAUSED_KEY, '1');
    set({ paused: true });
    broadcastCrossTab(CHANNEL, { type: 'paused' });
    current?.stop('pause');
  },

  resume: () => {
    removeLocalStorage(BATCH_REVIEW_PAUSED_KEY);
    set({ paused: false, error: null });
    broadcastCrossTab(CHANNEL, { type: 'paused' });
    void pumpBatchQueue();
  },

  cancelJob: async (id) => {
    if (current?.jobId === id) {
      current.stop('cancel');
      return;
    }
    await mutateJobs((jobs) => {
      const job = jobs.find((item) => item.id === id);
      if (!job || (job.status !== 'queued' && job.status !== 'running')) return null;
      return { put: [{ ...job, status: 'canceled', phase: null, finishedAt: now() }] };
    });
  },

  cancelAll: async () => {
    current?.stop('cancel');
    await mutateJobs((jobs) => ({
      put: jobs
        .filter((job) => job.status === 'queued' || (job.status === 'running' && job.id !== current?.jobId))
        .map((job) => ({ ...job, status: 'canceled' as const, phase: null, finishedAt: now() })),
    }));
  },

  retryJob: async (id) => {
    await mutateJobs((jobs) => {
      const job = jobs.find((item) => item.id === id);
      if (!job || job.status === 'queued' || job.status === 'running') return null;
      const order = jobs.reduce((max, item) => Math.max(max, item.order), 0) + 1;
      return { put: [{ ...job, status: 'queued', phase: null, done: 0, total: 0, error: null, finishedAt: null, order }] };
    });
    set({ error: null });
    void pumpBatchQueue();
  },

  clearFinished: async () => {
    await mutateJobs((jobs) => ({
      remove: jobs.filter((job) => job.status !== 'queued' && job.status !== 'running').map((job) => job.id),
    }));
  },
}));

const setState = useBatchReviewStore.setState;
const getState = useBatchReviewStore.getState;

/** One game's queue entry from its SGF, or null when it cannot be read. */
export function batchGameInput(
  sgf: string,
  settings: Pick<GameSettings, 'gameRules'>,
  title: string | null,
  libraryItemId: string | null
): BatchReviewGameInput | null {
  let game: ReviewGame;
  try {
    game = buildReviewGame(sgf, settings.gameRules);
  } catch {
    return null;
  }
  if (game.line.length <= 1) return null;
  const named = formatGameInfoTitle(game.properties);
  return {
    gameKey: reviewGameKey(game.root),
    positions: game.line.length,
    sgf,
    title: named !== 'Untitled game' ? named : (title?.trim() || named),
    libraryItemId,
  };
}

// ---------------------------------------------------------------------------
// The stored queue
// ---------------------------------------------------------------------------

type JobChange = { put?: readonly BatchReviewJob[]; remove?: readonly string[] } | null;

const applyChange = (jobs: readonly BatchReviewJob[], change: JobChange): BatchReviewJob[] => {
  if (!change) return [...jobs];
  const removed = new Set(change.remove ?? []);
  const byId = new Map(jobs.filter((job) => !removed.has(job.id)).map((job) => [job.id, job]));
  for (const job of change.put ?? []) byId.set(job.id, job);
  return sortBatchJobs([...byId.values()]);
};

const readJobs = async (): Promise<BatchReviewJob[]> =>
  getState().persistent ? loadBatchJobs() : memoryJobs;

/**
 * Reads the queue, changes it and writes it back, under a lock every tab
 * takes for the same, so two tabs never write over each other's changes.
 */
async function mutateJobs(change: (jobs: BatchReviewJob[]) => JobChange): Promise<BatchReviewJob[]> {
  const next = await withCrossTabLock(QUEUE_LOCK, async () => {
    const jobs = await readJobs();
    const delta = change(jobs);
    const updated = applyChange(jobs, delta);
    if (delta && getState().persistent) {
      const stored = await writeBatchJobs(delta);
      if (!stored) {
        // The database refused (storage full, private mode): keep the queue
        // for this page rather than lose it.
        memoryJobs = updated;
        setState({ persistent: false });
      }
    } else {
      memoryJobs = updated;
    }
    return updated;
  });
  setState({ jobs: next });
  broadcastCrossTab(CHANNEL, { type: 'changed' });
  return next;
}

let loading: Promise<void> | null = null;

/** Reads the stored queue once per page. */
function ensureLoaded(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      const jobs = sortBatchJobs(await readJobs());
      setState({ loaded: true, jobs });
    })();
  }
  return loading;
}

async function reloadJobs(): Promise<void> {
  const jobs = sortBatchJobs(await readJobs());
  setState({ jobs });
  // Another tab canceled the job this one is running.
  if (current) {
    const stored = jobs.find((job) => job.id === current?.jobId);
    if (!stored || stored.status !== 'running') current.stop('cancel');
  }
}

// ---------------------------------------------------------------------------
// The engine's time
// ---------------------------------------------------------------------------

/**
 * True while the engine has something else to do: anything in the analysis
 * queue that is not this, or the app running a review, an AI move or
 * self-play of its own.
 */
export function engineBusyForBatch(): boolean {
  const snapshot = analysisQueue.getSnapshot();
  if (snapshot.pending.some((job) => job.group !== BATCH_REVIEW_GROUP)) return true;
  if (snapshot.active.some((job) => job.group !== BATCH_REVIEW_GROUP)) return true;
  const game = useGameStore.getState();
  return game.isAiThinking || game.isGameAnalysisRunning || game.isSelfplayToEnd;
}

/** Why the queue cannot run now, or null when it can. */
function blockedReason(): string | null {
  const state = getState();
  if (state.paused) return 'paused';
  if (state.error) return 'error';
  if (state.hold) return 'hold';
  return null;
}

let current: { jobId: string; stop: (reason: BatchStopReason) => void } | null = null;

type JobControl = { stopped: BatchStopReason | null; controller: AbortController };

const throwIfStopped = (control: JobControl): void => {
  if (control.stopped) throw new BatchStop(control.stopped);
};

/** Waits until nothing else wants the engine. */
async function waitForEngine(control: JobControl): Promise<void> {
  throwIfStopped(control);
  if (!engineBusyForBatch()) return;
  setState({ waitingForEngine: true });
  try {
    while (engineBusyForBatch()) {
      await sleep(ENGINE_POLL_MS);
      throwIfStopped(control);
    }
  } finally {
    setState({ waitingForEngine: false });
  }
}

const updateRate = (kind: keyof BatchReviewRates, ms: number): void => {
  const rates = getState().rates;
  const blended = Math.round(rates[kind] * 0.8 + ms * 0.2);
  setState({ rates: { ...rates, [kind]: blended } });
};

/** One search of a position, retried for as long as other work keeps cutting in. */
async function searchPosition(args: {
  game: ReviewGame;
  node: GameNode;
  settings: GameSettings;
  budget: { visits: number; maxTimeMs: number };
  rate: keyof BatchReviewRates;
  jobId: string;
  control: JobControl;
}): Promise<void> {
  const { game, node, settings, budget, control } = args;
  let engineFailures = 0;
  for (;;) {
    await waitForEngine(control);
    const requestArgs = gameNodeAnalyzeArgs(settings, game.root.gameState.board, node, budget);
    const started = now();
    // Something the user asked for that cannot preempt this search waits at
    // most this long for it.
    const watch = setInterval(() => {
      if (engineBusyForBatch()) analysisQueue.cancelGroup(BATCH_REVIEW_GROUP, 'Batch review gives way');
    }, 250);
    try {
      const analysis = await analysisQueue.enqueue<KataGoAnalysisPayload>({
        id: `batch:${args.jobId}:${node.id}`,
        label: 'Batch review',
        group: BATCH_REVIEW_GROUP,
        priority: BATCH_REVIEW_PRIORITY,
        run: (ctx) => getKataGoEngineClient().analyze({ ...requestArgs, signal: ctx.signal }),
      });
      throwIfStopped(control);
      storeGameNodeAnalysis(node, analysis, budget.visits);
      updateRate(args.rate, now() - started);
      return;
    } catch (error) {
      throwIfStopped(control);
      // Preempted by live analysis, or given way: try again when it is done.
      if (isAnalysisCanceled(error)) continue;
      engineFailures++;
      if (engineFailures >= 2) throw error;
      await sleep(1500);
    } finally {
      clearInterval(watch);
    }
  }
}

// ---------------------------------------------------------------------------
// One game
// ---------------------------------------------------------------------------

const reviewEngine = (settings: GameSettings) => ({
  engineSource: settings.engineSource,
  backend: useGameStore.getState().engineBackend,
  tier: reviewTier(settings),
  reference: settings.embeddedMode === 'reference',
});

/** Writes a running job's progress, unless another tab canceled it meanwhile. */
async function writeProgress(job: BatchReviewJob, control: JobControl, patch: Partial<BatchReviewJob>): Promise<BatchReviewJob> {
  let updated = { ...job, ...patch };
  await mutateJobs((jobs) => {
    const stored = jobs.find((item) => item.id === job.id);
    if (!stored || stored.status !== 'running') {
      control.stopped = 'cancel';
      return null;
    }
    updated = { ...stored, ...patch };
    return { put: [updated] };
  });
  throwIfStopped(control);
  return updated;
}

/** Puts back what earlier searches of these positions stored. */
async function restoreStored(nodes: readonly GameNode[], settings: GameSettings, modelId: string): Promise<void> {
  const keys = nodes.map((node) => persistedEvaluationKey(modelId, nodeAnalysisPositionKey(node, settings.gameRules)));
  const records = await loadPersistedEvaluations(keys);
  nodes.forEach((node, index) => {
    const record = records.get(keys[index]!);
    if (!record) return;
    if (isReportReadyAnalysis(node.analysis) && searchedVisits(node) >= record.visits) return;
    node.analysis = fromPersistedEvaluation(record);
    node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, record.visitsRequested);
  });
}

/**
 * Reviews one game: restore, pass, key moves, puzzles, then keep the
 * results. Resolves to the number of new practice cards; throws BatchStop
 * when stopped, or the engine's error.
 */
async function reviewJob(job: BatchReviewJob, control: JobControl): Promise<number> {
  // The settings the review starts with hold for the whole game, so its
  // positions are stored under one network and one ruleset.
  const base = useGameStore.getState().settings;
  let game: ReviewGame;
  try {
    game = buildReviewGame(job.sgf, base.gameRules);
  } catch {
    throw new Error('This game could not be read.');
  }
  if (game.line.length <= 1) throw new Error('This game has no moves to review.');
  const settings: GameSettings = { ...base, gameRules: game.rules };
  const engine = reviewEngine(settings);
  if (settings.engineSource === 'local') await getKataGoEngineClient().init(settings.katagoModelUrl);
  const modelId = persistedEvaluationModelId(settings);
  const thresholds = getEffectiveEvalThresholds(settings);

  let pending: PersistedEvaluation[] = [];
  const flush = async () => {
    const batch = pending;
    pending = [];
    if (batch.length > 0) await persistEvaluations(batch);
  };
  const keep = (node: GameNode, visits: number) => {
    if (!node.analysis) return;
    if (modelId !== persistedEvaluationModelId(settings)) throw new Error('The engine changed during batch review.');
    const key = persistedEvaluationKey(modelId, nodeAnalysisPositionKey(node, settings.gameRules));
    const record = toPersistedEvaluation({ key, analysis: node.analysis, visitsRequested: visits });
    if (record) pending.push(record);
    if (pending.length >= EVALUATION_BATCH) void flush();
  };

  await restoreStored(game.line, settings, modelId);

  let progress = job;
  let lastWrite = 0;
  const runPhase = async (
    phase: BatchReviewJobPhase,
    nodes: readonly GameNode[],
    satisfied: (node: GameNode) => boolean,
    budget: { visits: number; maxTimeMs: number },
    rate: keyof BatchReviewRates
  ) => {
    progress = await writeProgress(progress, control, { phase, done: 0, total: nodes.length });
    lastWrite = now();
    let done = 0;
    for (const node of nodes) {
      throwIfStopped(control);
      if (!satisfied(node)) {
        await searchPosition({ game, node, settings, budget, rate, jobId: job.id, control });
        keep(node, budget.visits);
      }
      done++;
      if (now() - lastWrite >= PROGRESS_WRITE_MS || done === nodes.length) {
        progress = await writeProgress(progress, control, { done });
        lastWrite = now();
      } else {
        setState({ jobs: getState().jobs.map((item) => (item.id === job.id ? { ...item, done } : item)) });
      }
    }
    await flush();
  };

  try {
    // 1. Every position, shallow.
    const passBudget = reviewPassBudget(settings, engine);
    await runPhase(
      'pass',
      game.line,
      (node) => isReportReadyAnalysis(node.analysis) && searchedVisits(node) >= passBudget.visits,
      passBudget,
      'passMs'
    );

    // 2. The costliest moves, deeper, before and after.
    const keyBudget = reviewKeyMoveBudget(settings, engine);
    const keyDepth = Math.min(keyBudget.visits, REVIEW_KEY_SATISFIED_VISITS);
    const deepEnough = (node: GameNode) => isReportReadyAnalysis(node.analysis) && searchedVisits(node) >= keyDepth;
    const keyIds = new Set<string>();
    const report = computeGameReport({ currentNode: game.root, thresholds });
    for (const entry of selectReviewKeyMoves(report.moveEntries)) {
      if (entry.node.parent) keyIds.add(entry.node.parent.id);
      keyIds.add(entry.node.id);
    }
    await runPhase('keyMoves', game.line.filter((node) => keyIds.has(node.id)), deepEnough, keyBudget, 'keyMs');

    // 3. Positions that look like puzzles at the pass's depth, deep enough to say.
    const { sides } = studentSidesFor(game.root);
    const deeper = computeGameReport({ currentNode: game.root, thresholds, labelThresholds: thresholds });
    const candidates = findOwnGamePuzzles({ entries: deeper.moveEntries, thresholds, sides, minVisits: 0 });
    const puzzleIds = new Set<string>();
    for (const puzzle of candidates) {
      if (puzzleIds.size >= BATCH_PUZZLE_SEARCHES_PER_GAME) break;
      if (!deepEnough(puzzle.position)) puzzleIds.add(puzzle.position.id);
      if (puzzle.kind === 'missed' && !deepEnough(puzzle.playedNode)) puzzleIds.add(puzzle.playedNode.id);
    }
    await runPhase('puzzles', game.line.filter((node) => puzzleIds.has(node.id)), deepEnough, keyBudget, 'keyMs');
  } finally {
    await flush();
  }

  const { cardsAdded } = await keepReviewResults({
    root: game.root,
    rules: game.rules,
    settings,
    engine,
    libraryItemId: job.libraryItemId,
    source: 'batch',
    key: job.gameKey,
    signal: control.controller.signal,
  });
  throwIfStopped(control);
  return cardsAdded;
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

let pumping = false;
let otherTabTimer: ReturnType<typeof setTimeout> | null = null;
let finishedThisRun = { games: 0, puzzles: 0 };

/** Takes the next job, marking it running. A job left running by a closed page is picked up again. */
async function claimNextJob(resumeStale: boolean): Promise<BatchReviewJob | null> {
  let claimed: BatchReviewJob | null = null;
  await mutateJobs((jobs) => {
    const resumed = resumeStale ? resumeBatchJobs(jobs) : jobs;
    const next = nextBatchJob(resumed);
    const changed = resumed.filter((job, index) => job !== jobs[index]);
    if (!next) return changed.length > 0 ? { put: changed } : null;
    claimed = { ...next, status: 'running', phase: null, done: 0, total: 0, startedAt: next.startedAt ?? now(), error: null };
    return { put: [...changed.filter((job) => job.id !== next.id), claimed] };
  });
  return claimed;
}

async function finishJob(job: BatchReviewJob, patch: Partial<BatchReviewJob>): Promise<void> {
  await mutateJobs((jobs) => {
    const stored = jobs.find((item) => item.id === job.id);
    if (!stored) return null;
    // Canceled from another tab while it ran: canceled it stays.
    if (stored.status === 'canceled' && patch.status !== 'canceled') return null;
    return { put: [{ ...stored, ...patch }] };
  });
}

async function runOneJob(job: BatchReviewJob): Promise<void> {
  const control: JobControl = { stopped: null, controller: new AbortController() };
  current = {
    jobId: job.id,
    stop: (reason) => {
      if (control.stopped) return;
      control.stopped = reason;
      control.controller.abort();
      analysisQueue.cancelGroup(BATCH_REVIEW_GROUP, 'Batch review stopped');
    },
  };
  setState({ activeJobId: job.id });
  try {
    const puzzles = await reviewJob(job, control);
    await finishJob(job, { status: 'done', phase: null, finishedAt: now(), error: null, puzzles });
    finishedThisRun = { games: finishedThisRun.games + 1, puzzles: finishedThisRun.puzzles + puzzles };
  } catch (error) {
    if (error instanceof BatchStop || control.stopped) {
      const reason = error instanceof BatchStop ? error.reason : control.stopped;
      if (reason === 'cancel') {
        await finishJob(job, { status: 'canceled', phase: null, finishedAt: now() });
      } else {
        // Paused or held: back in the queue, ahead as it was. What it found
        // is stored, so starting again skips it.
        await finishJob(job, { status: 'queued', phase: null, done: 0, total: 0 });
      }
      return;
    }
    const message = errorText(error);
    if (message === 'This game could not be read.' || message === 'This game has no moves to review.') {
      await finishJob(job, { status: 'failed', phase: null, finishedAt: now(), error: message });
      return;
    }
    // The engine failed. Every later game would fail the same way, so the
    // queue stops with this one waiting, until the user resumes it.
    await finishJob(job, { status: 'queued', phase: null, done: 0, total: 0 });
    setState({ error: currentTranslator()('toast.batchStopped', { reason: message }) });
  } finally {
    current = null;
    setState({ activeJobId: null, waitingForEngine: false });
  }
}

const announceFinished = (): void => {
  const { games, puzzles } = finishedThisRun;
  finishedThisRun = { games: 0, puzzles: 0 };
  if (games === 0) return;
  const t = currentTranslator();
  const message = t.sentences(
    t.plural('toast.batchFinished', games, { count: games }),
    puzzles > 0 && t.plural('toast.batchPuzzles', puzzles, { count: puzzles })
  );
  useGameStore.setState({ notification: { message, type: 'success' } });
};

/**
 * Runs queued jobs until there are none, or something holds the queue. Safe
 * to call at any time: one loop runs per page, and one page per browser.
 */
export async function pumpBatchQueue(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    await ensureLoaded();
    for (;;) {
      if (blockedReason()) return;
      if (!getState().jobs.some((job) => job.status === 'queued' || job.status === 'running')) {
        setState({ otherTab: false });
        announceFinished();
        return;
      }
      const lock = await tryCrossTabLock(RUN_LOCK);
      if (lock === 'busy') {
        setState({ otherTab: true });
        if (otherTabTimer === null) {
          otherTabTimer = setTimeout(() => {
            otherTabTimer = null;
            void pumpBatchQueue();
          }, OTHER_TAB_RETRY_MS);
        }
        return;
      }
      setState({ otherTab: false });
      try {
        // Holding the runner lock, any job marked running was left by a page
        // that went away. Without Web Locks that cannot be known, so only the
        // first run after a load picks such jobs up.
        const job = await claimNextJob(lock !== 'unsupported' || !resumedWithoutLocks);
        resumedWithoutLocks = true;
        if (!job) {
          announceFinished();
          return;
        }
        await runOneJob(job);
      } finally {
        if (typeof lock === 'object') await lock.release();
      }
    }
  } finally {
    pumping = false;
  }
}

let resumedWithoutLocks = false;
let installed: (() => void) | null = null;

/**
 * Starts the queue for this page: reads it back, picks up where a reload
 * stopped, and watches the device and the other tabs. Returns a function
 * that stops watching.
 */
export function installBatchReview(): () => void {
  if (installed) return installed;
  setState({ hold: currentDeviceHold(), paused: readPaused() });
  const stopDevice = watchDeviceLoad(() => {
    const hold = currentDeviceHold();
    if (hold === getState().hold) return;
    setState({ hold });
    if (hold) current?.stop('hold');
    else void pumpBatchQueue();
  });
  const stopChannel = subscribeCrossTab(CHANNEL, (message) => {
    if (message.type === 'paused') {
      const paused = readPaused();
      setState({ paused });
      if (paused) current?.stop('pause');
      else void pumpBatchQueue();
      return;
    }
    if (message.type === 'changed') {
      void reloadJobs().then(() => {
        if (!current) void pumpBatchQueue();
      });
    }
  });
  void pumpBatchQueue();
  installed = () => {
    stopDevice();
    stopChannel();
    installed = null;
  };
  return installed;
}

/** For tests: forget this page's queue state. */
export function resetBatchReviewForTests(): void {
  installed?.();
  current = null;
  pumping = false;
  loading = null;
  memoryJobs = [];
  resumedWithoutLocks = false;
  finishedThisRun = { games: 0, puzzles: 0 };
  if (otherTabTimer !== null) clearTimeout(otherTabTimer);
  otherTabTimer = null;
  setState({
    loaded: false,
    jobs: [],
    paused: readPaused(),
    hold: null,
    waitingForEngine: false,
    otherTab: false,
    error: null,
    persistent: batchQueueIsPersistent(),
    rates: DEFAULT_RATES,
    activeJobId: null,
  });
}
