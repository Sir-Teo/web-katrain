/**
 * The store's shape: one state object, `GameStore`, built from the slices
 * in this folder and composed in `gameStore.ts`. Each slice declares its own
 * part; every slice creator is typed against the whole store, since actions
 * read and write across slices.
 */
import type {
  GameRules,
  GameState,
  Player,
  AnalysisResult,
  BoardDrawing,
  GameNode,
  GameSettings,
  RegionOfInterest,
  BoardSize,
  EditTool,
} from '../../types';
import type { ParsedSgf } from '../../utils/sgf';
import type { GameReviewPhase } from '../../utils/progressiveReview';
import type { TenukiAnalysisState } from '../../utils/tenukiValue';
import type { DrillGuessEvaluation, DrillSide, MistakeDrillSession } from '../../utils/mistakeDrill';
import type { EnginePosition } from '../../utils/guessPosition';
import type { ReadFirstState } from '../../utils/readFirst';
import type { GuidedReviewSession } from '../../utils/guidedReview';
import type { KeyMomentPlayerFilter } from '../../utils/keyMoments';
import type { ActiveBranchMap } from '../../utils/branchNavigation';
import type { PinnedVariation } from '../../utils/pinnedVariations';
import type { BranchClipboardNode, SegmentProperty } from '../gameTree';

export type ApplyEditToolOptions = {
  paintOnly?: boolean;
};

/** Who asked for a guess to be searched; each can cancel only its own. */
export type GuessEvaluationOwner = 'drill' | 'practice';

export type GuessEvaluationRequest = {
  owner: GuessEvaluationOwner;
  /** Stable name for the position (a node or card id), for the worker's position id. */
  positionId: string;
  /** The position the guess is played in. */
  position: EnginePosition;
  guess: { x: number; y: number };
  /**
   * The score the guess is measured against, Black's perspective: the best
   * candidate's lead in the position's own analysis (`drillReferenceScoreLead`).
   */
  referenceScoreLead: number;
};

export interface GameStore extends GameState {
  // Tree State
  rootNode: GameNode;
  currentNode: GameNode;
  treeVersion: number;
  activeBranchChildIds: ActiveBranchMap;

  // Settings & Modes
  boardRotation: 0 | 1 | 2 | 3; // 0,90,180,270 degrees clockwise (KaTrain rotate)
  regionOfInterest: RegionOfInterest | null;
  isSelectingRegionOfInterest: boolean;
  isInsertMode: boolean;
  insertAfterNodeId: string | null; // Main-branch continuation to copy after insert.
  insertAnchorNodeId: string | null; // Where insert mode started.
  isEditMode: boolean;
  editTool: EditTool;
  copiedBranch: BranchClipboardNode | null;
  editUndoCount: number;
  editRedoCount: number;
  isSelfplayToEnd: boolean;
  /** Progress of a KaTrain-style "set up position" generation, or null when idle. */
  setupPositionProgress: { move: number; untilMove: number } | null;
  isGameAnalysisRunning: boolean;
  gameAnalysisType: 'quick' | 'fast' | 'full' | 'review' | null;
  /** Which phase of "Review game" is running (utils/progressiveReview); null for any other run. */
  gameAnalysisPhase: GameReviewPhase | null;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
  isAiPlaying: boolean;
  aiColor: Player | null;
  isAnalysisMode: boolean;
  isContinuousAnalysis: boolean;
  isTeachMode: boolean;
  /**
   * `undoable` is set by the edit actions that push onto the edit history, so
   * the toast can offer to take the change straight back — these fire from a
   * single click on the board and are easy to trigger by accident.
   */
  notification: { message: string, type: 'info' | 'error' | 'success', copyText?: string, undoable?: boolean, operationId?: string } | null;
  /**
   * Set by `loadGame` when an SGF held a move this ruleset rejects.
   *
   * A rejected move takes the rest of its line with it, so a long record can
   * come in as a handful of moves. That is worth saying out loud: it is not a
   * parse failure, nothing throws, and the game simply looks shorter than the
   * file. It is separate from `notification` because every caller of
   * `loadGame` toasts its own success message straight afterwards, which would
   * overwrite a notification set here.
   */
  sgfLoadWarning: string | null;
  analysisData: AnalysisResult | null;
  /**
   * "What do I lose by playing elsewhere?", answered by evaluating the position
   * again after the side to move passes. Kept off the game tree: it describes a
   * position that was never played, and attaching it to a node would put it in
   * exported SGF as if it had been. Carries the node id it belongs to rather
   * than being cleared on navigation -- consumers check it still matches.
   */
  tenukiAnalysis: TenukiAnalysisState | null;
  /**
   * A run through the mistakes on the line being reviewed, one position at a
   * time, with the engine's answer hidden until the player commits to a move.
   * Null when no drill is running.
   */
  mistakeDrill: MistakeDrillSession | null;
  /**
   * The node whose punish-quiz guess is armed, or null. The quiz lives in the
   * board, but its answer is the node's own candidate list, which the panels
   * showed while the board hid it.
   */
  punishQuizArmedNodeId: string | null;
  setPunishQuizArmedNodeId: (nodeId: string | null) => void;
  /**
   * Read-first: engine hints stay hidden on each position until a move has
   * been played from it. Null when off. Session-only; see `utils/readFirst.ts`.
   */
  readFirst: ReadFirstState | null;
  setReadFirst: (on: boolean) => void;
  /**
   * A guided review of the line's key moments, or null when none is running.
   * See `utils/guidedReview.ts` for the flow.
   */
  guidedReview: GuidedReviewSession | null;
  /**
   * The root id of a game just loaded from an SGF that the board offers to
   * review; the offer shows only while that game is open. See `loadGame`.
   */
  reviewOffer: string | null;
  dismissReviewOffer: () => void;
  /** Open the guided review, running a fast review first when the line lacks analysis. */
  startGuidedReview: (opts?: { player?: KeyMomentPlayerFilter; count?: number }) => void;
  /** Called when the fast review the guided review started has stopped. */
  finishGuidedReviewAnalysis: () => void;
  /** Re-pick the moments for another side or count, back on the summary. */
  setGuidedReviewOptions: (opts: { player?: KeyMomentPlayerFilter; count?: number }) => void;
  /** Go to a key moment by index; past the last one is the finish screen. */
  goToGuidedReviewMoment: (index: number) => void;
  /** Grade a board point as the answer to the moment on screen. */
  answerGuidedReview: (x: number, y: number) => void;
  /** Show the answer without guessing. */
  revealGuidedReview: () => void;
  /** Ask the moment on screen again. */
  retryGuidedReview: () => void;
  /** Put the board back on the moment being reviewed. */
  resumeGuidedReview: () => void;
  /** Step through the engine's line on the board; null hides it. */
  stepGuidedReviewLine: (delta: number | null) => void;
  stopGuidedReview: () => void;
  analysisCacheSize: number;
  settings: GameSettings;
  engineStatus: 'idle' | 'loading' | 'ready' | 'error';
  engineError: string | null;
  engineBackend: string | null;
  /** Why the engine is not on the backend it was asked for, when it is not. */
  engineBackendNote: string | null;
  engineModelName: string | null;
  /** True while an AI move request is in flight, so the UI can say so. */
  isAiThinking: boolean;

  // Timer (KaTrain-like)
  timerPaused: boolean;
  timerMainTimeUsedSeconds: number; // Shared main time used (KaTrain semantics)
  timerPeriodsUsed: { black: number; white: number }; // Byo-yomi periods used per player

  // Actions
  toggleAi: (color: Player) => void;
  toggleAnalysisMode: () => void;
  toggleContinuousAnalysis: (quiet?: boolean) => void;
  stopAnalysis: () => void;
  /** Evaluate the position after the side to move passes; see `tenukiAnalysis`. */
  analyzeTenuki: () => void;
  clearTenukiAnalysis: () => void;
  clearAnalysisCache: () => void;
  toggleTeachMode: () => void;
  clearNotification: () => void;
  toggleTimerPaused: () => void;
  playMove: (x: number, y: number, isLoad?: boolean) => void;
  makeAiMove: (opts?: { force?: boolean }) => void;
  scheduleAiMove: (delayMs?: number) => void;
  undoMove: () => void; // Go back
  navigateBack: () => void;
  navigateForward: () => void; // Go forward (main branch)
  navigateToMove: (moveNumber: number) => void;
  navigateStart: () => void;
  navigateEnd: () => void;
  switchBranch: (direction: 1 | -1) => void;
  switchToBranchIndex: (index: number) => void;
  undoToBranchPoint: () => void;
  undoToMainBranch: () => void;
  makeCurrentNodeMainBranch: () => void;
  toggleBranchCollapse: (nodeId?: string) => void;
  addPvVariation: (pv: string[], upToMove?: number) => void;
  expandAllBranches: () => void;
  shiftCurrentVariation: (direction: 'left' | 'right') => void;
  findMistake: (direction: 'undo' | 'redo') => void;
  deleteCurrentNode: () => void;
  pruneCurrentBranch: () => void;
  undoEdit: () => void;
  redoEdit: () => void;
  copyCurrentBranch: () => void;
  pasteCopiedBranch: () => void;
  jumpToNode: (node: GameNode) => void; // Navigate to arbitrary node
  pinnedVariations: PinnedVariation[];
  pinCurrentVariation: () => void;
  recallVariation: (id: string) => void;
  unpinVariation: (id: string) => void;
  clearPinnedVariations: () => void;
  navigateNextMistake: () => void;
  navigatePrevMistake: () => void;
  /** Begin drilling the mistakes on the current line; see `mistakeDrill`. */
  startMistakeDrill: (side?: DrillSide) => void;
  /** Grade a board point as the answer to the position being drilled. */
  answerMistakeDrill: (x: number, y: number) => void;
  /**
   * Search the position after a guess and say what the guess gave up, for a
   * guess the position's own analysis never listed. Shared by the mistake drill
   * and the practice cards; rejects with a queue or engine cancellation when a
   * newer check, Stop, or `cancelGuessEvaluation` supersedes it.
   */
  evaluateGuess: (request: GuessEvaluationRequest) => Promise<DrillGuessEvaluation>;
  cancelGuessEvaluation: (owner: GuessEvaluationOwner) => void;
  /** Give up on the current position and show what the engine wanted. */
  revealMistakeDrill: () => void;
  /**
   * Keep the position on the board as a practice card, graded against its
   * analysis. The move played from here on this line, when it gave up more
   * than the close-enough margin, is kept as the move to avoid.
   */
  rememberPosition: () => void;
  /** Move on to the next position, or finish. */
  advanceMistakeDrill: () => void;
  /** Put the board back on the position the drill is asking about. */
  resumeMistakeDrill: () => void;
  stopMistakeDrill: () => void;
  resetGame: () => void;
  loadGame: (sgf: ParsedSgf) => void;
  passTurn: () => void;
  resign: (player?: Player) => void;
  /** Write the result of a counted game onto the record; see the action. */
  /** True when the result was recorded; false when this was only an estimate. */
  recordCountedResult: (result: string) => boolean;
  /**
   * After a finished game against the human-style bot, move it one rank
   * toward the player when the ladder is on. Returns a sentence saying so, or
   * null when nothing changed.
   */
  adaptHumanBotToResult: (result: string, aiColor: Player | null) => string | null;
  runAnalysis: (opts?: {
    force?: boolean;
    /** Automatic triggers may await current work with the same position and search settings,
     * even when its visit/time budget differs. Explicit deepening/restarts omit this. */
    ifIdle?: boolean;
    visits?: number;
    maxTimeMs?: number;
    batchSize?: number;
    maxChildren?: number;
    topK?: number;
    analysisPvLen?: number;
    wideRootNoise?: number;
    nnRandomize?: boolean;
    conservativePass?: boolean;
    reuseTree?: boolean;
    ownershipRefreshIntervalMs?: number;
    reportEveryMs?: number;
    /** Moves the search may not play at the root (KataGo avoidMoves). */
    avoidMoves?: Array<{ x: number; y: number }>;
  }) => Promise<void>;
  analyzeExtra: (mode: 'extra' | 'equalize' | 'sweep' | 'alternative' | 'without-top' | 'stop') => void;
  resetCurrentAnalysis: () => void;
  startSelectRegionOfInterest: () => void;
  cancelSelectRegionOfInterest: () => void;
  setRegionOfInterest: (roi: RegionOfInterest | null) => void;
  toggleInsertMode: () => void;
  toggleEditMode: () => void;
  setEditTool: (tool: EditTool) => void;
  applyEditTool: (x: number, y: number, options?: ApplyEditToolOptions) => void;
  toggleBoardPointMarkup: (x: number, y: number) => void;
  clearCurrentNodeSetupStones: () => void;
  applySetupStones: (stones: Array<{ x: number; y: number; player: Player | null }>) => number;
  frameAsTsumego: (opts: { margin: number; koAllowed: boolean }) => void;
  clearCurrentNodeAnnotations: () => void;
  addSegmentMarkup: (prop: SegmentProperty, sx: number, sy: number, ex: number, ey: number) => void;
  addNodeDrawing: (drawing: BoardDrawing) => void;
  clearNodeDrawings: () => void;
  selfplayToEnd: () => void;
  stopSelfplayToEnd: () => void;
  generateSetupPosition: (opts: { untilMove: number; targetAdvantage: number }) => void;
  stopSetupPositionGeneration: () => void;
  startQuickGameAnalysis: () => void;
  startFastGameAnalysis: (opts?: { moveRange?: [number, number] | null }) => void;
  /** "Review game": a shallow pass over every move, then the key moves deeper (utils/progressiveReview). */
  startGameReview: () => void;
  /**
   * Fills the open line from stored evaluations without searching, as Batch
   * review left them. With `reviewed`, a line it fills completely counts as
   * reviewed, and "Review game" is not offered for it again.
   */
  restorePersistedReview: (opts?: { reviewed?: boolean }) => Promise<number>;
  startFullGameAnalysis: (opts: { visits: number; moveRange?: [number, number] | null; mistakesOnly?: boolean }) => void;
  stopGameAnalysis: () => void;
  updateSettings: (newSettings: Partial<GameSettings>) => void;
  setKomi: (komi: number) => void;
  setHandicap: (handicap: number) => void;
  setRootProperty: (key: string, value: string) => void;
  setCurrentNodeNote: (note: string) => void;
  /** Write a note onto a node that is no longer the current one; see `getNoteDraftRescue`. */
  setNodeNote: (nodeId: string, note: string) => void;
  rotateBoard: () => void;
  startNewGame: (opts: { komi: number; rules: GameRules; boardSize: BoardSize; handicap: number }) => void;
}

export type StoreNotification = NonNullable<GameStore['notification']>;

export type GameStoreGet = () => GameStore;

export type GameStoreSet = (partial: Partial<GameStore> | ((state: GameStore) => Partial<GameStore>)) => void;

export type GameAnalysisType = NonNullable<GameStore['gameAnalysisType']>;
