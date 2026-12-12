import type { KataGoAnalyzeGroupEntry, KataGoWorkerRequest, KataGoWorkerResponse } from './types';
import type { BoardState, GameRules, KataGoBackendPreference, Player, RegionOfInterest } from '../../types';
import { getWorkerConstructor } from '../../utils/browserWorker';
import { recordEngineSpeed } from '../../utils/engineSpeed';
import type { AnalysisQueueSignal } from '../../utils/analysisQueue';
import { inputBalance } from '../../utils/territoryBalance';
import { lastMoves, moveHistoryToArray, type MoveHistory } from '../../utils/moveHistory';
import { KataGoCanceledError } from './canceled';
import { disposeEmbeddedClient, getEmbeddedClient } from './embeddedEngine';
import { getKataGoEngineSource } from './engineSource';
import { disposeRemoteKataGoClient, getRemoteKataGoClient } from './remoteClient';

export { KataGoCanceledError, isKataGoCanceledError } from './canceled';

type Analysis = NonNullable<Extract<KataGoWorkerResponse, { type: 'katago:analyze_result' }>['analysis']>;
type EvalResult = NonNullable<Extract<KataGoWorkerResponse, { type: 'katago:eval_result' }>['eval']>;
type EvalBatchResult = NonNullable<Extract<KataGoWorkerResponse, { type: 'katago:eval_batch_result' }>['evals']>;

/** The moves the network's input planes read; value-only evaluation needs nothing older. */
function fullBalance(pos: { board: BoardState; moveHistory: MoveHistory; territoryBalance?: number }, rules?: GameRules) {
  return pos.territoryBalance ?? inputBalance({ board: pos.board, moveHistory: moveHistoryToArray(pos.moveHistory), rules: rules ?? 'japanese' });
}
const takeFeatureHistory = (moves: MoveHistory, rules?: GameRules) =>
  rules === 'aga-button' ? moveHistoryToArray(moves) : lastMoves(moves, 5);

type WorkerErrorEventLike = { error?: unknown; message?: string };

/**
 * How many replacement workers may start within RESTART_WINDOW_MS. A worker
 * that dies for a passing reason -- a lost GPU device, the browser reclaiming
 * it -- is replaced on the next request. One that keeps dying (a script that
 * cannot load offline) would otherwise be restarted forever, so past this
 * many the crash is reported until the window has passed.
 */
const MAX_RESTARTS_PER_WINDOW = 2;
const RESTART_WINDOW_MS = 60_000;

class KataGoEngineClient {
  private worker: Worker | null = null;
  private restartTimes: number[] = [];
  private crashedAt = 0;
  private nextId = 1;
  private pendingInit: { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void } | null = null;
  private pending = new Map<
    number,
    { resolve: (a: Analysis) => void; reject: (e: Error) => void; onProgress?: (a: Analysis) => void }
  >();
  private pendingEval = new Map<number, { resolve: (e: EvalResult) => void; reject: (e: Error) => void }>();
  private pendingEvalBatch = new Map<number, { resolve: (e: EvalBatchResult) => void; reject: (e: Error) => void }>();
  private pendingHumanLikelihood = new Map<number, { resolve: (rows: number[][]) => void; reject: (e: Error) => void }>();
  private backend: string | null = null;
  private modelName: string | null = null;
  private lastLoggedBackendNote: string | null = null;
  /** Why the engine is not on the backend it was asked for, if it is not. */
  private backendNote: string | null = null;
  private lastLoggedEngineLabel: string | null = null;
  private lastHumanPolicyError: string | null = null;
  private crashed: Error | null = null;

  constructor() {
    if (!getWorkerConstructor()) {
      throw new Error('Browser Worker API is unavailable; KataGo analysis cannot run in this browser context.');
    }
    this.worker = this.spawnWorker();
  }

  private spawnWorker(): Worker {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      throw formatWorkerError(err, 'KataGo worker failed to start');
    }

    worker.onmessage = (ev: MessageEvent<KataGoWorkerResponse>) => {
      // A message from a worker already replaced says nothing about the new one.
      if (worker !== this.worker) return;
      // The worker is clearly alive again, so future requests are allowed through.
      this.crashed = null;
      const msg = ev.data;
      if (msg.type === 'katago:fatal') {
        this.handleWorkerCrash(new Error(`KataGo worker stopped: ${msg.message}`));
        return;
      }
      if (msg.type === 'katago:notice') {
        if (msg.message !== this.lastLoggedBackendNote) {
          this.lastLoggedBackendNote = msg.message;
          this.backendNote = msg.message;
          if (msg.level === 'warn') console.warn(`[katago] ${msg.message}`);
          else console.info(`[katago] ${msg.message}`);
        }
        return;
      }
      if (msg.type === 'katago:backend_check') {
        // Logged for bug reports; a failure already reaches the user as a notice.
        if (!msg.cached) {
          const r = msg.report;
          console.info(
            `[katago] ${msg.backend} self-check ${msg.passed ? 'passed' : 'failed'} for ${msg.modelName}` +
              ` at ${msg.size}x${msg.size}, batch ${msg.batches.join(' and ')}, against ${msg.reference}` +
              (r ? ` (policy ${r.policy.toExponential(1)}, value ${r.value.toExponential(1)}, ownership ${r.ownership.toExponential(1)})` : ''),
          );
        }
        return;
      }
      if (msg.type === 'katago:init_result') {
        const pendingInit = this.pendingInit;
        if (!pendingInit) return;
        this.pendingInit = null;
        if (msg.ok) {
          this.syncEngineInfo(msg);
        }
        if (!msg.ok) pendingInit.reject(new Error(msg.error ?? 'Init failed'));
        else pendingInit.resolve();
        return;
      }
      if (msg.type === 'katago:analyze_update') {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        if (msg.canceled || msg.error === 'canceled') return;
        this.syncEngineInfo(msg);
        this.reportHumanPolicyError(msg.humanPolicyError);
        if (!msg.ok || !msg.analysis) return;
        pending.onProgress?.(msg.analysis);
        return;
      }
      if (msg.type === 'katago:analyze_result') {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        if (msg.canceled || msg.error === 'canceled') {
          pending.reject(new KataGoCanceledError());
          return;
        }
        this.syncEngineInfo(msg);
        this.reportHumanPolicyError(msg.humanPolicyError);
        if (!msg.ok || !msg.analysis) {
          pending.reject(new Error(msg.error ?? 'Analysis failed'));
          return;
        }
        recordEngineSpeed(msg);
        pending.resolve(msg.analysis);
        return;
      }
      if (msg.type === 'katago:eval_result') {
        const pending = this.pendingEval.get(msg.id);
        if (!pending) return;
        this.pendingEval.delete(msg.id);
        this.syncEngineInfo(msg);
        if (!msg.ok || !msg.eval) pending.reject(new Error(msg.error ?? 'Eval failed'));
        else pending.resolve(msg.eval);
        return;
      }
      if (msg.type === 'katago:eval_batch_result') {
        const pending = this.pendingEvalBatch.get(msg.id);
        if (!pending) return;
        this.pendingEvalBatch.delete(msg.id);
        this.syncEngineInfo(msg);
        if (!msg.ok || !msg.evals) pending.reject(new Error(msg.error ?? 'Eval batch failed'));
        else pending.resolve(msg.evals);
        return;
      }
      if (msg.type === 'katago:human_likelihood_result') {
        const pending = this.pendingHumanLikelihood.get(msg.id);
        if (!pending) return;
        this.pendingHumanLikelihood.delete(msg.id);
        if (!msg.ok || !msg.logLikelihoods) pending.reject(new Error(msg.error ?? 'Human move likelihoods failed'));
        else pending.resolve(msg.logLikelihoods);
      }
    };

    // Without these handlers a worker that dies mid-request (script load
    // failure, throw during module evaluation, browser reclaiming the worker)
    // would leave every pending promise unsettled forever, wedging the
    // analysis queue behind it.
    worker.onerror = (ev: WorkerErrorEventLike) => {
      if (worker !== this.worker) return;
      const cause =
        ev.error instanceof Error
          ? ev.error
          : new Error(ev.message || 'unknown error');
      this.handleWorkerCrash(formatWorkerError(cause, 'KataGo worker crashed'));
    };
    worker.onmessageerror = () => {
      if (worker !== this.worker) return;
      this.handleWorkerCrash(new Error('KataGo worker posted an undecodable message'));
    };
    return worker;
  }

  private handleWorkerCrash(error: Error): void {
    this.failAllPending(error);
    // A crashed worker used to stay in place, failing every request until it
    // happened to post again -- which a dead worker never does, so analysis
    // was gone until a reload. Replace it on the next request instead.
    const dead = this.worker;
    this.worker = null;
    try {
      dead?.terminate();
    } catch {
      // Already gone.
    }
    this.backend = null;
    this.modelName = null;
    const now = Date.now();
    this.restartTimes = this.restartTimes.filter((at) => now - at < RESTART_WINDOW_MS);
    if (this.restartTimes.length >= MAX_RESTARTS_PER_WINDOW) {
      this.crashed = error;
      this.crashedAt = now;
    }
  }

  /** The live worker, starting a replacement if the last one died. */
  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    this.rejectIfCrashed();
    this.restartTimes.push(Date.now());
    this.worker = this.spawnWorker();
    return this.worker;
  }

  private failAllPending(error: Error): void {
    if (this.pendingInit) {
      const { reject } = this.pendingInit;
      this.pendingInit = null;
      reject(error);
    }
    const pendingAnalyze = [...this.pending.values()];
    this.pending.clear();
    const pendingEval = [...this.pendingEval.values()];
    this.pendingEval.clear();
    const pendingEvalBatch = [...this.pendingEvalBatch.values()];
    this.pendingEvalBatch.clear();
    const pendingHumanLikelihood = [...this.pendingHumanLikelihood.values()];
    this.pendingHumanLikelihood.clear();
    for (const entry of pendingAnalyze) entry.reject(error);
    for (const entry of pendingEval) entry.reject(error);
    for (const entry of pendingEvalBatch) entry.reject(error);
    for (const entry of pendingHumanLikelihood) entry.reject(error);
  }

  private rejectIfCrashed(): void {
    if (!this.crashed) return;
    // Repeated crashes are reported for a while, not forever: whatever kept
    // killing the worker (no network for its script, a GPU in trouble) may
    // have passed.
    if (Date.now() - this.crashedAt >= RESTART_WINDOW_MS) {
      this.crashed = null;
      this.restartTimes = [];
      return;
    }
    throw this.crashed;
  }

  dispose(): void {
    this.failAllPending(new Error('KataGo engine client was disposed'));
    this.worker?.terminate();
    this.worker = null;
  }

  private postToWorker(message: KataGoWorkerRequest): void {
    const worker = this.ensureWorker();
    try {
      worker.postMessage(message);
    } catch (err) {
      throw formatWorkerError(err, 'KataGo worker message failed');
    }
  }

  /**
   * The human SL net is optional and never blocks the analysis, so a failure to
   * load it would otherwise be invisible. Report each distinct problem once.
   */
  private reportHumanPolicyError(message?: string): void {
    if (!message || message === this.lastHumanPolicyError) return;
    this.lastHumanPolicyError = message;
    console.warn(`[katago] human policy unavailable: ${message}`);
  }

  private syncEngineInfo(msg: { backend?: string; modelName?: string }): void {
    let changed = false;
    if (typeof msg.backend === 'string' && msg.backend !== this.backend) {
      this.backend = msg.backend;
      changed = true;
    }
    if (typeof msg.modelName === 'string' && msg.modelName !== this.modelName) {
      this.modelName = msg.modelName;
      changed = true;
    }
    if (!changed) return;

    const parts: string[] = [];
    if (this.backend) parts.push(this.backend);
    if (this.modelName) parts.push(this.modelName);
    const label = parts.join(' / ');
    if (!label || label === this.lastLoggedEngineLabel) return;
    this.lastLoggedEngineLabel = label;
    console.info(`[katago] engine: ${label}`);
  }

  getEngineInfo(): { backend: string | null; modelName: string | null; backendNote: string | null } {
    return { backend: this.backend, modelName: this.modelName, backendNote: this.backendNote };
  }

  init(modelUrl: string, backend?: KataGoBackendPreference): Promise<void> {
    if (this.pendingInit) return this.pendingInit.promise;
    try {
      this.rejectIfCrashed();
    } catch (err) {
      return Promise.reject(err);
    }
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.pendingInit = { promise, resolve, reject };
    const initMsg: KataGoWorkerRequest = { type: 'katago:init', modelUrl, backend };
    try {
      this.postToWorker(initMsg);
    } catch (err) {
      this.pendingInit = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
    return promise;
  }

  async analyze(args: {
    signal?: Pick<AnalysisQueueSignal, 'aborted' | 'addAbortListener'>;
    analysisGroup?: 'interactive' | 'background';
    positionId?: string;
    parentPositionId?: string;
    positionKey?: string;
    parentPositionKey?: string;
    modelUrl: string;
    backend?: KataGoBackendPreference;
    board: BoardState;
    previousBoard?: BoardState;
    previousPreviousBoard?: BoardState;
    currentPlayer: Player;
    moveHistory: MoveHistory;
    /** Full exact situational keys for superko, separate from the five NN history moves. */
    setup?: import('../../utils/positionHistory').EngineSetup;
    territoryBalance?: number;
    repetitionHistory?: readonly string[];
    komi: number;
    rules?: GameRules;
    regionOfInterest?: RegionOfInterest | null;
    topK?: number;
    analysisPvLen?: number;
    includeMovesOwnership?: boolean;
    tuning?: import('./tuning').SearchTuning;
    antiMirror?: boolean;
    focus?: import('./tuning').SearchFocus;
    wideRootNoise?: number;
    playoutDoublingAdvantage?: number;
    playoutDoublingAdvantagePla?: Player;
    nnRandomize?: boolean;
    conservativePass?: boolean;
    visits?: number;
    maxTimeMs?: number;
    batchSize?: number;
    maxChildren?: number;
    reportDuringSearchEveryMs?: number;
    ownershipRefreshIntervalMs?: number;
    reuseTree?: boolean;
    ownershipMode?: 'none' | 'root' | 'tree';
    humanModelUrl?: string;
    humanSlProfile?: string;
    humanSlRootExploreProb?: number;
    rootPolicyTemperature?: number;
    fillDameBeforePass?: boolean;
    avoidMoves?: Array<{ x: number; y: number; player?: Player; untilDepth?: number }>;
    allowMoves?: Array<{ moves: Array<{ x: number; y: number }>; player?: Player; untilDepth?: number }>;
    ignorePreRootHistory?: boolean;
    onProgress?: (analysis: Analysis) => void;
  }): Promise<Analysis> {
    this.rejectIfCrashed();
    if (args.signal?.aborted) throw new KataGoCanceledError();
    const id = this.nextId++;
    const req: KataGoWorkerRequest = {
      type: 'katago:analyze',
      id,
      analysisGroup: args.analysisGroup,
      positionId: args.positionId,
      parentPositionId: args.parentPositionId,
      positionKey: args.positionKey,
      parentPositionKey: args.parentPositionKey,
      modelUrl: args.modelUrl,
      backend: args.backend,
      board: args.board,
      previousBoard: args.previousBoard,
      previousPreviousBoard: args.previousPreviousBoard,
      currentPlayer: args.currentPlayer,
      // Search uses the true turn number and repeated opponent passes, beyond
      // the five recent moves that the neural input planes consume.
      moveHistory: moveHistoryToArray(args.moveHistory),
      territoryBalance: args.territoryBalance,
      repetitionHistory: args.repetitionHistory,
      komi: args.komi,
      rules: args.rules,
      regionOfInterest: args.regionOfInterest,
      topK: args.topK,
      analysisPvLen: args.analysisPvLen,
      includeMovesOwnership: args.includeMovesOwnership,
      focus: args.focus,
      tuning: args.tuning,
      wideRootNoise: args.wideRootNoise,
      playoutDoublingAdvantage: args.playoutDoublingAdvantage,
      playoutDoublingAdvantagePla: args.playoutDoublingAdvantagePla,
      nnRandomize: args.nnRandomize,
      conservativePass: args.conservativePass,
      visits: args.visits,
      maxTimeMs: args.maxTimeMs,
      batchSize: args.batchSize,
      maxChildren: args.maxChildren,
      reportDuringSearchEveryMs: args.reportDuringSearchEveryMs,
      ownershipRefreshIntervalMs: args.ownershipRefreshIntervalMs,
      reuseTree: args.reuseTree,
      ownershipMode: args.ownershipMode,
      humanModelUrl: args.humanModelUrl,
      humanSlProfile: args.humanSlProfile,
      humanSlRootExploreProb: args.humanSlRootExploreProb,
      rootPolicyTemperature: args.rootPolicyTemperature,
      fillDameBeforePass: args.fillDameBeforePass,
      avoidMoves: args.avoidMoves,
      allowMoves: args.allowMoves,
      ignorePreRootHistory: args.ignorePreRootHistory,
    };
    const promise = new Promise<Analysis>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress: args.onProgress });
    });
    let unsubscribe: (() => void) | undefined;
    try {
      this.postToWorker(req);
      unsubscribe = args.signal?.addAbortListener(() => {
        const pending = this.pending.get(id);
        if (!pending) return;
        // Settle locally so Stop releases the queue even while the worker is
        // finishing its current batch. Ignore any later progress or result.
        this.pending.delete(id);
        try {
          this.postToWorker({ type: 'katago:cancel', id, analysisGroup: args.analysisGroup ?? 'background' });
          pending.reject(new KataGoCanceledError());
        } catch (err) {
          pending.reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
      return await promise;
    } finally {
      unsubscribe?.();
      this.pending.delete(id);
    }
  }

  /**
   * Searches several positions side by side, their network calls sent as one
   * batch (searchGroup.ts); each search is the one `analyze` would run for its
   * entry. Resolves with the entries' analyses in order. The searches share
   * the entries' time, and a stop cancels all of them.
   */
  async analyzeGroup(args: {
    signal?: Pick<AnalysisQueueSignal, 'aborted' | 'addAbortListener'>;
    analysisGroup?: 'interactive' | 'background';
    entries: KataGoAnalyzeGroupEntryArgs[];
  }): Promise<Analysis[]> {
    this.rejectIfCrashed();
    if (args.signal?.aborted) throw new KataGoCanceledError();
    const id = this.nextId++;
    const analysisGroup = args.analysisGroup ?? 'background';
    const entries: KataGoAnalyzeGroupEntry[] = args.entries.map((entry) => ({
      id: this.nextId++,
      positionId: entry.positionId,
      parentPositionId: entry.parentPositionId,
      positionKey: entry.positionKey,
      parentPositionKey: entry.parentPositionKey,
      modelUrl: entry.modelUrl,
      backend: entry.backend,
      board: entry.board,
      previousBoard: entry.previousBoard,
      previousPreviousBoard: entry.previousPreviousBoard,
      currentPlayer: entry.currentPlayer,
      moveHistory: moveHistoryToArray(entry.moveHistory),
      territoryBalance: entry.territoryBalance,
      repetitionHistory: entry.repetitionHistory,
      komi: entry.komi,
      rules: entry.rules,
      topK: entry.topK,
      analysisPvLen: entry.analysisPvLen,
      includeMovesOwnership: entry.includeMovesOwnership,
      tuning: entry.tuning,
      wideRootNoise: entry.wideRootNoise,
      rootPolicyTemperature: entry.rootPolicyTemperature,
      fillDameBeforePass: entry.fillDameBeforePass,
      nnRandomize: entry.nnRandomize,
      conservativePass: entry.conservativePass,
      visits: entry.visits,
      maxTimeMs: entry.maxTimeMs,
      batchSize: entry.batchSize,
      maxChildren: entry.maxChildren,
      ownershipRefreshIntervalMs: entry.ownershipRefreshIntervalMs,
      reuseTree: entry.reuseTree,
      ownershipMode: entry.ownershipMode,
      ignorePreRootHistory: entry.ignorePreRootHistory,
    }));
    const results = entries.map(
      (entry) =>
        new Promise<Analysis>((resolve, reject) => {
          this.pending.set(entry.id, { resolve, reject });
        })
    );
    let unsubscribe: (() => void) | undefined;
    try {
      this.postToWorker({ type: 'katago:analyze_group', id, analysisGroup, entries });
      unsubscribe = args.signal?.addAbortListener(() => {
        const waiting = entries.flatMap((entry) => {
          const pending = this.pending.get(entry.id);
          this.pending.delete(entry.id);
          return pending ? [pending] : [];
        });
        if (waiting.length === 0) return;
        let error: Error = new KataGoCanceledError();
        try {
          this.postToWorker({ type: 'katago:cancel', id, analysisGroup });
        } catch (err) {
          error = err instanceof Error ? err : new Error(String(err));
        }
        for (const pending of waiting) pending.reject(error);
      });
      return await Promise.all(results);
    } finally {
      unsubscribe?.();
      for (const entry of entries) this.pending.delete(entry.id);
    }
  }

  async evaluate(args: {
    modelUrl: string;
    backend?: KataGoBackendPreference;
    board: BoardState;
    previousBoard?: BoardState;
    previousPreviousBoard?: BoardState;
    currentPlayer: Player;
    moveHistory: MoveHistory;
    /** Full exact situational keys for superko, separate from the five NN history moves. */
    setup?: import('../../utils/positionHistory').EngineSetup;
    territoryBalance?: number;
    repetitionHistory?: readonly string[];
    komi: number;
    rules?: GameRules;
    conservativePass?: boolean;
  }): Promise<EvalResult> {
    this.rejectIfCrashed();
    const id = this.nextId++;
    const req: KataGoWorkerRequest = {
      type: 'katago:eval',
      id,
      modelUrl: args.modelUrl,
      backend: args.backend,
      board: args.board,
      previousBoard: args.previousBoard,
      previousPreviousBoard: args.previousPreviousBoard,
      currentPlayer: args.currentPlayer,
      moveHistory: takeFeatureHistory(args.moveHistory, args.rules),
      territoryBalance: fullBalance(args, args.rules),
      repetitionHistory: args.repetitionHistory,
      komi: args.komi,
      rules: args.rules,
      conservativePass: args.conservativePass,
    };
    const promise = new Promise<EvalResult>((resolve, reject) => {
      this.pendingEval.set(id, { resolve, reject });
    });
    try {
      this.postToWorker(req);
    } catch (err) {
      this.pendingEval.delete(id);
      throw err;
    }
    return promise;
  }

  async evaluateBatch(args: {
    modelUrl: string;
    backend?: KataGoBackendPreference;
    positions: Array<{
      board: BoardState;
      previousBoard?: BoardState;
      previousPreviousBoard?: BoardState;
      currentPlayer: Player;
      moveHistory: MoveHistory;
      /** Full exact situational keys for superko, separate from the five NN history moves. */
      setup?: import('../../utils/positionHistory').EngineSetup;
      territoryBalance?: number;
      repetitionHistory?: readonly string[];
      komi: number;
    }>;
    rules?: GameRules;
    conservativePass?: boolean;
  }): Promise<EvalBatchResult> {
    this.rejectIfCrashed();
    const id = this.nextId++;
    const req: KataGoWorkerRequest = {
      type: 'katago:eval_batch',
      id,
      modelUrl: args.modelUrl,
      backend: args.backend,
      positions: args.positions.map((p) => ({
        board: p.board,
        previousBoard: p.previousBoard,
        previousPreviousBoard: p.previousPreviousBoard,
        currentPlayer: p.currentPlayer,
        moveHistory: takeFeatureHistory(p.moveHistory, args.rules),
        territoryBalance: fullBalance(p, args.rules),
        repetitionHistory: p.repetitionHistory,
        komi: p.komi,
      })),
      rules: args.rules,
      conservativePass: args.conservativePass,
    };
    const promise = new Promise<EvalBatchResult>((resolve, reject) => {
      this.pendingEvalBatch.set(id, { resolve, reject });
    });
    try {
      this.postToWorker(req);
    } catch (err) {
      this.pendingEvalBatch.delete(id);
      throw err;
    }
    return promise;
  }

  /**
   * The log-probability of each played move under each human SL profile:
   * [position][profile]. See utils/rankEstimate.ts.
   */
  async humanMoveLikelihoods(args: {
    modelUrl: string;
    backend?: KataGoBackendPreference;
    humanModelUrl: string;
    profiles: string[];
    positions: Array<{
      board: BoardState;
      previousBoard?: BoardState;
      previousPreviousBoard?: BoardState;
      currentPlayer: Player;
      moveHistory: MoveHistory;
      setup?: import('../../utils/positionHistory').EngineSetup;
      territoryBalance?: number;
      repetitionHistory?: readonly string[];
      komi: number;
      move: { x: number; y: number };
    }>;
    rules?: GameRules;
    conservativePass?: boolean;
  }): Promise<number[][]> {
    this.rejectIfCrashed();
    const id = this.nextId++;
    const req: KataGoWorkerRequest = {
      type: 'katago:human_likelihood',
      id,
      modelUrl: args.modelUrl,
      backend: args.backend,
      humanModelUrl: args.humanModelUrl,
      profiles: args.profiles,
      positions: args.positions.map((p) => ({ ...p, territoryBalance: fullBalance(p, args.rules), moveHistory: takeFeatureHistory(p.moveHistory, args.rules) })),
      rules: args.rules,
      conservativePass: args.conservativePass,
    };
    const promise = new Promise<number[][]>((resolve, reject) => {
      this.pendingHumanLikelihood.set(id, { resolve, reject });
    });
    try {
      this.postToWorker(req);
    } catch (err) {
      this.pendingHumanLikelihood.delete(id);
      throw err;
    }
    return promise;
  }
}

type KataGoAnalyzeArgs = Parameters<KataGoEngineClient['analyze']>[0];
/** One position of `analyzeGroup`: what a search group can search (types.ts, KataGoAnalyzeGroupEntry). */
export type KataGoAnalyzeGroupEntryArgs = Omit<
  KataGoAnalyzeArgs,
  | 'signal'
  | 'analysisGroup'
  | 'onProgress'
  | 'regionOfInterest'
  | 'playoutDoublingAdvantage'
  | 'playoutDoublingAdvantagePla'
  | 'reportDuringSearchEveryMs'
  | 'humanModelUrl'
  | 'humanSlProfile'
  | 'humanSlRootExploreProb'
  | 'avoidMoves'
  | 'allowMoves'
>;
type KataGoEvaluateArgs = Parameters<KataGoEngineClient['evaluate']>[0];
type KataGoEvaluateBatchArgs = Parameters<KataGoEngineClient['evaluateBatch']>[0];

/** What the app asks of an engine, whether it runs in the browser or natively. */
interface KataGoEngine {
  clearCache?(): Promise<void>;
  analyze(args: KataGoAnalyzeArgs): Promise<Analysis>;
  /** The browser engine's search groups; an engine without them is asked one position at a time. */
  analyzeGroup?: KataGoEngineClient['analyzeGroup'];
  evaluate(args: KataGoEvaluateArgs): Promise<EvalResult>;
  evaluateBatch(args: KataGoEvaluateBatchArgs): Promise<EvalBatchResult>;
  getEngineInfo(): { backend: string | null; modelName: string | null; backendNote: string | null };
  init(modelUrl: string, backend?: KataGoBackendPreference): Promise<void>;
  dispose(): void;
}

let singleton: KataGoEngineClient | null = null;

function formatWorkerError(err: unknown, prefix: string): Error {
  const message = err instanceof Error ? err.message : String(err);
  return new Error(message ? `${prefix}: ${message}` : prefix);
}

/**
 * The engine for the next request, chosen by the engine source setting. Asked
 * per request, so switching engines takes effect without a reload; the browser
 * worker is only started once something actually needs it.
 */
export function getKataGoEngineClient(): KataGoEngine {
  const source = getKataGoEngineSource();
  if (source.kind === 'embedded') {
    disposeRemoteKataGoClient();
    return getEmbeddedClient(source.options);
  }
  disposeEmbeddedClient();
  if (source.kind === 'local') return getRemoteKataGoClient(source.url);
  // Back on the browser engine: let the bridge's KataGo stop working for us.
  disposeRemoteKataGoClient();
  if (!singleton) singleton = new KataGoEngineClient();
  return singleton;
}

/**
 * The in-browser engine, whichever engine analysis uses. The playing-level
 * reading needs the human net's policy under ten ranks at once, which only
 * this engine answers in one request; asking for it leaves a Local KataGo
 * connection as it is.
 */
export function getBrowserKataGoEngineClient(): KataGoEngineClient {
  if (!singleton) singleton = new KataGoEngineClient();
  return singleton;
}

export function resetKataGoEngineClientForTests(): void {
  disposeEmbeddedClient();
  singleton?.dispose();
  singleton = null;
  disposeRemoteKataGoClient();
}
