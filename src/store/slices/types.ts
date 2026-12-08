/**
 * The store's shape: one state object, `GameStore`, built from the slices
 * in this folder and composed in `gameStore.ts`. Each slice declares its own
 * part; every slice creator is typed against the whole store, since actions
 * read and write across slices.
 */
import type { GameState, Player, GameNode } from '../../types';
import type { ActiveBranchMap } from '../../utils/branchNavigation';
import type { PinnedVariation } from '../../utils/pinnedVariations';
import type { UiSlice } from './uiSlice';
import type { AnalysisSlice } from './analysisSlice';
import type { GameAnalysisSlice } from './gameAnalysisSlice';
import type { AiSlice } from './aiSlice';
import type { StudySlice } from './studySlice';
import type { EditSlice } from './editSlice';
import type { LibrarySlice } from './librarySlice';

export interface GameStore extends GameState, UiSlice, AnalysisSlice, GameAnalysisSlice, AiSlice, StudySlice, EditSlice, LibrarySlice {
  // Tree State
  rootNode: GameNode;
  currentNode: GameNode;
  treeVersion: number;
  activeBranchChildIds: ActiveBranchMap;

  isTeachMode: boolean;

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
  jumpToNode: (node: GameNode) => void; // Navigate to arbitrary node
  pinnedVariations: PinnedVariation[];
  pinCurrentVariation: () => void;
  recallVariation: (id: string) => void;
  unpinVariation: (id: string) => void;
  clearPinnedVariations: () => void;
  navigateNextMistake: () => void;
  navigatePrevMistake: () => void;
  passTurn: () => void;
  resign: (player?: Player) => void;
  /** Write the result of a counted game onto the record; see the action. */
  /** True when the result was recorded; false when this was only an estimate. */
  recordCountedResult: (result: string) => boolean;
}

export type StoreNotification = NonNullable<GameStore['notification']>;

export type GameStoreGet = () => GameStore;

export type GameStoreSet = (partial: Partial<GameStore> | ((state: GameStore) => Partial<GameStore>)) => void;

export type GameAnalysisType = NonNullable<GameStore['gameAnalysisType']>;
