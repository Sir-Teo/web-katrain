import type { BoardState, FloatArray, GameRules, KataGoBackendPreference, Move, Player, RegionOfInterest } from '../../types';
import type { SelfCheckReport } from './backendSelfCheck';

interface KataGoInitRequest {
  type: 'katago:init';
  modelUrl: string;
  backend?: KataGoBackendPreference;
}

interface KataGoInitResponse {
  type: 'katago:init_result';
  ok: boolean;
  backend?: string;
  modelName?: string;
  error?: string;
}

export interface KataGoAnalyzeRequest {
  type: 'katago:analyze';
  id: number;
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
  /** KataGo rootPolicyTemperature: above 1 flattens the root policy, widening the search. */
  rootPolicyTemperature?: number;
  /** KataGo playoutDoublingAdvantage: doublings of search one colour is treated as having. */
  playoutDoublingAdvantage?: number;
  /** Which colour that advantage belongs to (defaults to black). */
  playoutDoublingAdvantagePla?: Player;
  nnRandomize?: boolean;
  conservativePass?: boolean;
  /** KataGo fillDameBeforePass: under territory scoring, don't pass while dame remain. */
  fillDameBeforePass?: boolean;
  visits?: number;
  maxTimeMs?: number;
  batchSize?: number;
  maxChildren?: number;
  reportDuringSearchEveryMs?: number;
  ownershipRefreshIntervalMs?: number;
  reuseTree?: boolean;
  ownershipMode?: 'none' | 'root' | 'tree';
  /** KataGo human SL net, used only to report how a human of a given rank would play. */
  humanModelUrl?: string;
  humanSlProfile?: string;
  /**
   * KataGo humanSLRootExploreProbWeightless: how often a playout leaves the root by
   * the human policy without the root being charged for it. 0 (KataGo's default)
   * leaves the search alone; its human-bot config uses 0.8.
   */
  humanSlRootExploreProb?: number;
  /**
   * KataGo avoidMoves: moves the search may not play until `untilDepth` plies from
   * the root. `untilDepth` defaults to 1, which bans the move at the root alone.
   * `player` defaults to whoever is to move.
   */
  avoidMoves?: Array<{ x: number; y: number; player?: Player; untilDepth?: number }>;
  /** KataGo allowMoves: the complement, at most one entry per player. */
  allowMoves?: Array<{ moves: Array<{ x: number; y: number }>; player?: Player; untilDepth?: number }>;
  /**
   * KataGo ignorePreRootHistory. Defaults to true, as for its analysis engine;
   * AI moves send false, as its genmove does, so the net sees the moves played.
   */
  ignorePreRootHistory?: boolean;
}

export interface KataGoAnalysisPayload {
  rootWinRate: number;
  rootScoreLead: number;
  rootScoreSelfplay: number;
  rootScoreStdev: number;
  rootVisits: number;
  ownershipMode?: 'root' | 'tree' | 'none';
  engineWarning?: string;
  rootWeight?: number;
  rootUtility?: number;
  thisHash?: string;
  symHash?: string;
  humanWinRate?: number;
  humanScoreMean?: number;
  humanScoreStdev?: number;
  humanStWrError?: number;
  humanStScoreError?: number;

  // KataGo rootInfo's raw* fields: the network's own read, before any search.
  rawWinRate?: number;
  rawScoreLead?: number;
  rawScoreSelfplay?: number;
  rawScoreSelfplayStdev?: number;
  rawNoResultProb?: number;
  rawStWrError?: number; // -1 when the net does not predict it
  rawStScoreError?: number;
  rawVarTimeLeft?: number; // KataGo rawVarTimeLeft: how much game the net thinks is left
  ownership: FloatArray; // len 361, +1 black owns, -1 white owns
  ownershipStdev: FloatArray; // len 361
  policy: FloatArray; // len 362, illegal = -1, pass at index 361
  // Same shape as `policy`, from the human SL net for the requested profile.
  humanPolicy?: FloatArray;
  moves: Array<{
    x: number;
    y: number;
    winRate: number;
    winRateLost: number;
    scoreLead: number;
    scoreSelfplay: number;
    scoreStdev: number;
    visits: number;
    edgeVisits?: number; // what the parent paid for; visits can exceed it
    ownershipStdev?: FloatArray;
    isSymmetryOf?: { x: number; y: number };
    noResultValue?: number; // chance this move's subtree ends with no result
    weight?: number;
    edgeWeight?: number;
    pointsLost: number;
    relativePointsLost: number;
    order: number;
    prior: number;
    pv: string[];
    pvVisits?: number[]; // visits at each move of the pv (KataGo includePVVisits)
    pvEdgeVisits?: number[]; // visits this line paid for; never rises along the pv
    lcb?: number; // winrate-scale lower confidence bound, black perspective
    utilityLcb?: number; // utility-scale lower confidence bound, black perspective
    playSelectionValue?: number; // KataGo play selection weight (LCB adjusted)
    utility?: number; // KataGo utilityAvg for this child, black perspective
    humanPrior?: number; // human SL policy for this move, when that net is loaded
    ownership?: FloatArray; // len 361, +1 black owns, -1 white owns (position after this move)
  }>;
}

interface KataGoAnalyzeUpdate {
  type: 'katago:analyze_update';
  id: number;
  ok: boolean;
  canceled?: boolean;
  backend?: string;
  modelName?: string;
  analysis?: KataGoAnalysisPayload;
  error?: string;
  /** Set when a human SL policy was asked for but could not be produced. */
  humanPolicyError?: string;
}

interface KataGoAnalyzeResponse {
  type: 'katago:analyze_result';
  id: number;
  ok: boolean;
  canceled?: boolean;
  backend?: string;
  modelName?: string;
  /** Network evaluations a second at the best batch size so far, on this board. */
  evalsPerSecond?: number;
  boardArea?: number;
  analysis?: KataGoAnalysisPayload;
  error?: string;
  humanPolicyError?: string;
}

interface KataGoEvalRequest {
  type: 'katago:eval';
  id: number;
  modelUrl: string;
  backend?: KataGoBackendPreference;
  board: BoardState;
  previousBoard?: BoardState;
  previousPreviousBoard?: BoardState;
  currentPlayer: Player;
  moveHistory: Move[];
  /** Full exact situational keys for superko, separate from the five NN history moves. */
  territoryBalance?: number;
  repetitionHistory?: readonly string[];
  komi: number;
  rules?: GameRules;
  conservativePass?: boolean;
}

interface KataGoEvalResponse {
  type: 'katago:eval_result';
  id: number;
  ok: boolean;
  backend?: string;
  modelName?: string;
  eval?: {
    rootWinRate: number;
    rootScoreLead: number;
    rootScoreSelfplay: number;
    rootScoreStdev: number;
  };
  error?: string;
}

interface KataGoEvalBatchRequest {
  type: 'katago:eval_batch';
  id: number;
  modelUrl: string;
  backend?: KataGoBackendPreference;
  positions: Array<{
    board: BoardState;
    previousBoard?: BoardState;
    previousPreviousBoard?: BoardState;
    currentPlayer: Player;
    moveHistory: Move[];
    /** Full exact situational keys for superko, separate from the five NN history moves. */
    territoryBalance?: number;
    repetitionHistory?: readonly string[];
    komi: number;
  }>;
  rules?: GameRules;
  conservativePass?: boolean;
}

interface KataGoEvalBatchResponse {
  type: 'katago:eval_batch_result';
  id: number;
  ok: boolean;
  backend?: string;
  modelName?: string;
  evals?: Array<{
    rootWinRate: number;
    rootScoreLead: number;
    rootScoreSelfplay: number;
    rootScoreStdev: number;
  }>;
  error?: string;
}

/**
 * How probable each played move is under KataGo's human SL net, for several
 * rank profiles at once: the input to a playing-level estimate
 * (utils/rankEstimate.ts). Each position runs as one batch with a row per
 * profile, so the board inputs are built once.
 */
interface KataGoHumanLikelihoodRequest {
  type: 'katago:human_likelihood';
  id: number;
  /** The main model: loading it settles the backend the human net runs on. */
  modelUrl: string;
  backend?: KataGoBackendPreference;
  humanModelUrl: string;
  /** humanSLProfile strings, e.g. rank_5k. */
  profiles: string[];
  positions: Array<{
    board: BoardState;
    previousBoard?: BoardState;
    previousPreviousBoard?: BoardState;
    currentPlayer: Player;
    moveHistory: Move[];
    territoryBalance?: number;
    repetitionHistory?: readonly string[];
    komi: number;
    /** The move that was played from this position; passes are not scored. */
    move: { x: number; y: number };
  }>;
  rules?: GameRules;
  conservativePass?: boolean;
}

interface KataGoHumanLikelihoodResponse {
  type: 'katago:human_likelihood_result';
  id: number;
  ok: boolean;
  /** Natural log of each played move's probability, as [position][profile]. */
  logLikelihoods?: number[][];
  error?: string;
}

/**
 * One position of a search group: an analyze request with none of the options
 * that make a search particular to one position on screen (a region, avoided
 * moves, the human net, progress reports).
 */
export type KataGoAnalyzeGroupEntry = Omit<
  KataGoAnalyzeRequest,
  | 'type'
  | 'analysisGroup'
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

/**
 * Several positions searched side by side, their network calls joined into one
 * batch (searchGroup.ts). Each entry is answered with a `katago:analyze_result`
 * under its own id; the group's id is the one a cancel names. The group shares
 * its entries' time: every search may run for their `maxTimeMs` added up.
 */
export interface KataGoAnalyzeGroupRequest {
  type: 'katago:analyze_group';
  id: number;
  analysisGroup?: 'interactive' | 'background';
  entries: KataGoAnalyzeGroupEntry[];
}

interface KataGoCancelRequest {
  type: 'katago:cancel';
  id: number;
  analysisGroup: 'interactive' | 'background';
}

export type KataGoWorkerRequest =
  | KataGoInitRequest
  | KataGoAnalyzeRequest
  | KataGoAnalyzeGroupRequest
  | KataGoCancelRequest
  | KataGoEvalRequest
  | KataGoEvalBatchRequest
  | KataGoHumanLikelihoodRequest;
/** A one-off diagnostic from the worker, such as why a backend fell back. */
/**
 * The result of comparing a GPU backend's network with the same network on
 * WASM, or on the CPU for small boards (see backendSelfCheck.ts). Diagnostic:
 * the client only logs it, and a failure also arrives as a notice when the
 * engine falls back to WASM.
 */
interface KataGoBackendCheck {
  type: 'katago:backend_check';
  backend: string;
  modelName: string;
  /** Which of the worker's networks was checked: the analysis net or the human SL net. */
  network: 'main' | 'human';
  passed: boolean;
  /** True when an earlier verdict on this GPU was reused instead of re-running. */
  cached: boolean;
  /** The board size the positions were on. */
  size: number;
  /** The batch sizes the GPU ran them at. */
  batches: number[];
  /** The backend the GPU's outputs were compared with. */
  reference: 'wasm' | 'cpu';
  report?: SelfCheckReport;
  /** Why the check failed, when it did. */
  failure?: string;
}

interface KataGoNotice {
  type: 'katago:notice';
  level: 'warn' | 'info';
  message: string;
}

/**
 * The worker can no longer serve requests and must be replaced: a lost WebGPU
 * device cannot be revived inside TF.js, whose backend factory is consumed when
 * the dead backend is removed. The client terminates the worker and starts a
 * fresh one, which initialises a new device (or falls back) on its next request.
 */
interface KataGoFatal {
  type: 'katago:fatal';
  message: string;
}

export type KataGoWorkerResponse =
  | KataGoNotice
  | KataGoBackendCheck
  | KataGoFatal
  | KataGoInitResponse
  | KataGoAnalyzeUpdate
  | KataGoAnalyzeResponse
  | KataGoEvalResponse
  | KataGoEvalBatchResponse
  | KataGoHumanLikelihoodResponse;
