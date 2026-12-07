/**
 * Undo and redo for edits to the game record: snapshots of the tree taken
 * before each edit. Board edits, game info, settings that rewrite the record
 * (rules) and branch reordering all push here; a new move clears it.
 */
import type { GameRules, GameNode } from '../../../types';
import { analysisQueue } from '../../../utils/analysisQueue';
import type { ActiveBranchMap } from '../../../utils/branchNavigation';
import {
  getPinGameId,
  PIN_GAME_ID_PROP,
  repathPinnedVariations,
  writeStoredPinnedVariations,
  type PinnedVariation,
} from '../../../utils/pinnedVariations';
import { saveStoredSettings } from '../../settingsPersistence';
import { cloneGameNodeTree, clearAnalysisInSubtree, findNodeById, getAnalysisCacheSize } from '../../gameTree';
import { runTokens } from './runState';
import type { GameStore } from '../types';

type EditHistoryEntry = {
  rootNode: GameNode;
  currentNodeId: string;
  activeBranchChildIds: ActiveBranchMap;
  gameRules: GameRules;
  analysisRevision: number;
};

export const EDIT_HISTORY_LIMIT = 50;

// Undo and redo (the edit slice) move entries between the two; only this
// module replaces them.
export let editUndoStack: EditHistoryEntry[] = [];
export let editRedoStack: EditHistoryEntry[] = [];

export const editHistoryCounts = () => ({
  editUndoCount: editUndoStack.length,
  editRedoCount: editRedoStack.length,
});

export const clearEditHistory = () => {
  editUndoStack = [];
  editRedoStack = [];
  return editHistoryCounts();
};

export const captureEditHistory = (state: GameStore): EditHistoryEntry => ({
  rootNode: cloneGameNodeTree(state.rootNode),
  currentNodeId: state.currentNode.id,
  activeBranchChildIds: { ...state.activeBranchChildIds },
  gameRules: state.settings.gameRules,
  analysisRevision: runTokens.analysisRevision,
});

/** Record a snapshot taken earlier, for edits that only know afterwards whether they changed anything. */
export const commitEditHistory = (entry: EditHistoryEntry) => {
  editUndoStack.push(entry);
  if (editUndoStack.length > EDIT_HISTORY_LIMIT) editUndoStack.shift();
  editRedoStack = [];
  return editHistoryCounts();
};

export const pushEditHistory = (state: GameStore) => commitEditHistory(captureEditHistory(state));

/**
 * Pins follow their nodes through an edit that moves children around, and
 * the stored copy -- which is by path, since node ids do not survive a reload
 * -- follows too. `root` is the tree after the edit.
 */
export const repathPins = (root: GameNode, pins: PinnedVariation[]): { pinnedVariations?: PinnedVariation[] } => {
  const next = repathPinnedVariations(root, pins);
  if (next === pins) return {};
  writeStoredPinnedVariations(getPinGameId(root), next);
  return { pinnedVariations: next };
};

export const restoreEditHistory = (entry: EditHistoryEntry, state: GameStore) => {
  // Pinning names the game on its root (WKID) without recording an edit, so
  // an older snapshot lacks it; restored without it, the pins could not be
  // found again after a reload.
  const pinGameId = getPinGameId(state.rootNode);
  if (pinGameId && !getPinGameId(entry.rootNode)) {
    entry.rootNode.properties = { ...entry.rootNode.properties, [PIN_GAME_ID_PROP]: [pinGameId] };
  }
  const rulesChanged = entry.gameRules !== state.settings.gameRules;
  const settings = rulesChanged ? { ...state.settings, gameRules: entry.gameRules } : state.settings;
  if (rulesChanged) {
    runTokens.analysisRevision++;
    analysisQueue.clearCache();
    saveStoredSettings(settings);
  }
  // Old edits can outlive a model switch or an explicit cache clear. Keep
  // their annotations and positions, but never revive their stale evaluations.
  if (entry.analysisRevision !== runTokens.analysisRevision) clearAnalysisInSubtree(entry.rootNode);
  const currentNode = findNodeById(entry.rootNode, entry.currentNodeId) ?? entry.rootNode;
  return {
    settings,
    rootNode: entry.rootNode,
    currentNode,
    activeBranchChildIds: { ...entry.activeBranchChildIds },
    board: currentNode.gameState.board,
    currentPlayer: currentNode.gameState.currentPlayer,
    moveHistory: currentNode.gameState.moveHistory,
    capturedBlack: currentNode.gameState.capturedBlack,
    capturedWhite: currentNode.gameState.capturedWhite,
    komi: currentNode.gameState.komi,
    analysisData: currentNode.analysis || null,
    analysisCacheSize: getAnalysisCacheSize(entry.rootNode),
    treeVersion: state.treeVersion + 1,
    // Undo and redo stop every running job (their tokens are bumped and the
    // queue cancelled); the flags go with them, or a review sat at "0/3" and
    // play-to-end read as running with nothing behind either.
    isAiThinking: false,
    isContinuousAnalysis: false,
    isSelfplayToEnd: false,
    setupPositionProgress: null,
    isGameAnalysisRunning: false,
    gameAnalysisType: null,
    gameAnalysisPhase: null,
  };
};
