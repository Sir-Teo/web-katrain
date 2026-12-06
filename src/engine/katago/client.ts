import type { KataGoWorkerRequest, KataGoWorkerResponse } from './types';
import type { BoardState, GameRules, KataGoBackendPreference, Move, Player, RegionOfInterest } from '../../types';
import { getWorkerConstructor } from '../../utils/browserWorker';
import type { AnalysisQueueSignal } from '../../utils/analysisQueue';
import { KataGoCanceledError } from './canceled';
import { getKataGoEngineSource } from './engineSource';
import { disposeRemoteKataGoClient, getRemoteKataGoClient } from './remoteClient';

export { KataGoCanceledError, isKataGoCanceledError } from './canceled';

type Analysis = NonNullable<Extract<KataGoWorkerResponse, { type: 'katago:analyze_result' }>['analysis']>;
type EvalResult = NonNullable<Extract<KataGoWorkerResponse, { type: 'katago:eval_result' }>['eval']>;
type EvalBatchResult = NonNullable<Extract<KataGoWorkerResponse, { type: 'katago:eval_batch_result' }>['evals']>;

const takeFeatureHistory = (moves: Move[]): Move[] => (moves.length <= 5 ? moves : moves.slice(moves.length - 5));

type WorkerErrorEventLike = { error?: unknown; message?: string };

class KataGoEngineClient {
  private readonly worker: Worker;
  private nextId = 1;
  private pendingInit: { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void } | null = null;
  private pending = new Map<
    number,
    { resolve: (a: Analysis) => void; reject: (e: Error) => void; onProgress?: (a: Analysis) => void }
  >();
  private pendingEval = new Map<number, { resolve: (e: EvalResult) => void; reject: (e: Error) => void }>();
  private pendingEvalBatch = new Map<number, { resolve: (e: EvalBatchResult) => void; reject: (e: Error) => void }>();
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

    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      throw formatWorkerError(err, 'KataGo worker failed to start');
    }

    this.worker.onmessage = (ev: MessageEvent<KataGoWorkerResponse>) => {
      // The worker is clearly alive again, so future requests are allowed through.
      this.crashed = null;
      const msg = ev.data;
      if (msg.type === 'katago:notice') {
        if (msg.message !== this.lastLoggedBackendNote) {
          this.lastLoggedBackendNote = msg.message;
          this.backendNote = msg.message;
          if (msg.level === 'warn') console.warn(`[katago] ${msg.message}`);
          else console.info(`[katago] ${msg.message}`);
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
        if (!msg.ok || !msg.analysis) pending.reject(new Error(msg.error ?? 'Analysis failed'));
        else pending.resolve(msg.analysis);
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
      }
    };

    // Without these handlers a worker that dies mid-request (script load
    // failure, throw during module evaluation, browser reclaiming the worker)
    // would leave every pending promise unsettled forever, wedging the
    // analysis queue behind it.
    this.worker.onerror = (ev: WorkerErrorEventLike) => {
      const cause =
        ev.error instanceof Error
          ? ev.error
          : new Error(ev.message || 'unknown error');
      this.handleWorkerCrash(formatWorkerError(cause, 'KataGo worker crashed'));
    };
    this.worker.onmessageerror = () => {
      this.handleWorkerCrash(new Error('KataGo worker posted an undecodable message'));
    };
  }

  private handleWorkerCrash(error: Error): void {
    this.crashed = error;
    this.failAllPending(error);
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
    for (const entry of pendingAnalyze) entry.reject(error);
    for (const entry of pendingEval) entry.reject(error);
    for (const entry of pendingEvalBatch) entry.reject(error);
  }

  private rejectIfCrashed(): void {
    if (!this.crashed) return;
    throw this.crashed;
  }

  dispose(): void {
    this.failAllPending(new Error('KataGo engine client was disposed'));
    this.worker.terminate();
  }

  private postToWorker(message: KataGoWorkerRequest): void {
    try {
      this.worker.postMessage(message);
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
    if (this.crashed) return Promise.reject(this.crashed);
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
    moveHistory: Move[];
    /** Full exact situational keys for superko, separate from the five NN history moves. */
    repetitionHistory?: readonly string[];
    komi: number;
    rules?: GameRules;
    regionOfInterest?: RegionOfInterest | null;
    topK?: number;
    analysisPvLen?: number;
    includeMovesOwnership?: boolean;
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
      moveHistory: args.moveHistory,
      repetitionHistory: args.repetitionHistory,
      komi: args.komi,
      rules: args.rules,
      regionOfInterest: args.regionOfInterest,
      topK: args.topK,
      analysisPvLen: args.analysisPvLen,
      includeMovesOwnership: args.includeMovesOwnership,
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

  async evaluate(args: {
    modelUrl: string;
    backend?: KataGoBackendPreference;
    board: BoardState;
    previousBoard?: BoardState;
    previousPreviousBoard?: BoardState;
    currentPlayer: Player;
    moveHistory: Move[];
    /** Full exact situational keys for superko, separate from the five NN history moves. */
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
      moveHistory: takeFeatureHistory(args.moveHistory),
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
      moveHistory: Move[];
      /** Full exact situational keys for superko, separate from the five NN history moves. */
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
        moveHistory: takeFeatureHistory(p.moveHistory),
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
}

export type KataGoAnalyzeArgs = Parameters<KataGoEngineClient['analyze']>[0];
export type KataGoEvaluateArgs = Parameters<KataGoEngineClient['evaluate']>[0];
export type KataGoEvaluateBatchArgs = Parameters<KataGoEngineClient['evaluateBatch']>[0];

/** What the app asks of an engine, whether it runs in the browser or natively. */
export interface KataGoEngine {
  analyze(args: KataGoAnalyzeArgs): Promise<Analysis>;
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
  if (source.kind === 'local') return getRemoteKataGoClient(source.url);
  // Back on the browser engine: let the bridge's KataGo stop working for us.
  disposeRemoteKataGoClient();
  if (!singleton) singleton = new KataGoEngineClient();
  return singleton;
}

export function resetKataGoEngineClientForTests(): void {
  singleton?.dispose();
  singleton = null;
  disposeRemoteKataGoClient();
}
