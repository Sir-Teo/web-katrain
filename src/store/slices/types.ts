/**
 * The store's shape: one state object, `GameStore`, built from the slices
 * in this folder and composed in `gameStore.ts`. Each slice declares its own
 * part; every slice creator is typed against the whole store, since actions
 * read and write across slices.
 */
import type { GameRules, GameState, Player, BoardDrawing, GameNode, BoardSize, EditTool } from '../../types';
import type { ParsedSgf } from '../../utils/sgf';
import type { ActiveBranchMap } from '../../utils/branchNavigation';
import type { PinnedVariation } from '../../utils/pinnedVariations';
import type { BranchClipboardNode, SegmentProperty } from '../gameTree';
import type { UiSlice } from './uiSlice';
import type { AnalysisSlice } from './analysisSlice';
import type { GameAnalysisSlice } from './gameAnalysisSlice';
import type { AiSlice } from './aiSlice';
import type { StudySlice } from './studySlice';

export type ApplyEditToolOptions = {
  paintOnly?: boolean;
};

export interface GameStore extends GameState, UiSlice, AnalysisSlice, GameAnalysisSlice, AiSlice, StudySlice {
  // Tree State
  rootNode: GameNode;
  currentNode: GameNode;
  treeVersion: number;
  activeBranchChildIds: ActiveBranchMap;

  isInsertMode: boolean;
  insertAfterNodeId: string | null; // Main-branch continuation to copy after insert.
  insertAnchorNodeId: string | null; // Where insert mode started.
  isEditMode: boolean;
  editTool: EditTool;
  copiedBranch: BranchClipboardNode | null;
  editUndoCount: number;
  editRedoCount: number;
  isTeachMode: boolean;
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

  // Timer (KaTrain-like)
  timerPaused: boolean;
  timerMainTimeUsedSeconds: number; // Shared main time used (KaTrain semantics)
  timerPeriodsUsed: { black: number; white: number }; // Byo-yomi periods used per player

  toggleTeachMode: () => void;
  toggleTimerPaused: () => void;
  playMove: (x: number, y: number, isLoad?: boolean) => void;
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
  resetGame: () => void;
  loadGame: (sgf: ParsedSgf) => void;
  passTurn: () => void;
  resign: (player?: Player) => void;
  /** Write the result of a counted game onto the record; see the action. */
  /** True when the result was recorded; false when this was only an estimate. */
  recordCountedResult: (result: string) => boolean;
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
  /**
   * Fills the open line from stored evaluations without searching, as Batch
   * review left them. With `reviewed`, a line it fills completely counts as
   * reviewed, and "Review game" is not offered for it again.
   */
  restorePersistedReview: (opts?: { reviewed?: boolean }) => Promise<number>;
  setKomi: (komi: number) => void;
  setHandicap: (handicap: number) => void;
  setRootProperty: (key: string, value: string) => void;
  setCurrentNodeNote: (note: string) => void;
  /** Write a note onto a node that is no longer the current one; see `getNoteDraftRescue`. */
  setNodeNote: (nodeId: string, note: string) => void;
  startNewGame: (opts: { komi: number; rules: GameRules; boardSize: BoardSize; handicap: number }) => void;
}

export type StoreNotification = NonNullable<GameStore['notification']>;

export type GameStoreGet = () => GameStore;

export type GameStoreSet = (partial: Partial<GameStore> | ((state: GameStore) => Partial<GameStore>)) => void;

export type GameAnalysisType = NonNullable<GameStore['gameAnalysisType']>;
