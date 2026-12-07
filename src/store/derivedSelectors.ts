import { shallow } from 'zustand/shallow';
import { useGameStore } from './gameStore';
import type { GameNode } from '../types';
import {
  getActiveChild,
  getBranchInfo,
  getCurrentLineMoveCount,
  getCurrentLineMoveNumber,
  getCurrentLineNodes,
  isOnMainLine,
  type BranchInfo,
} from '../utils/branchNavigation';
import { getMistakeNavigationAvailability } from '../utils/mistakeNavigation';
import { getEffectiveMistakeThreshold } from '../utils/studentLevel';
import { computeMoveTimes, hasMoveTimeData } from '../utils/moveTimes';
import { computeJapaneseManualScoreFromOwnership, formatResultScoreLead, readRecordedResult, roundToHalf } from '../utils/manualScore';
import { computeTerritorySwing, describeTerritorySwing, resolveSwingBaseline } from '../utils/territorySwing';
import { formatMoveLabel } from '../components/layout/ui-utils';

/**
 * Narrow reads of the game store, for components that should not re-render on
 * every analysis update.
 *
 * Live analysis replaces `analysisData` twice a second, and until it settles it
 * bumps `treeVersion` with it. A component that subscribed to either -- the
 * whole of Layout did -- re-rendered the app on every update: 82 components a
 * tick on the desktop shell, measured. These selectors return primitives, or
 * flat objects compared shallowly, so a subscriber renders only when what it
 * shows has changed. The tree walks are cached on the inputs that can change
 * their answer, because a selector runs on every store update, not only on the
 * ones that matter to it.
 */

type StoreState = ReturnType<typeof useGameStore.getState>;

/** What the move into this node cost its player, from the two evaluations. */
export function computePointsLost(currentNode: GameNode): number | null {
  const move = currentNode.move;
  const parent = currentNode.parent;
  if (!move || !parent) return null;

  const parentScore = parent.analysis?.rootScoreLead;
  const childScore = currentNode.analysis?.rootScoreLead;
  if (typeof parentScore === 'number' && typeof childScore === 'number') {
    const sign = move.player === 'black' ? 1 : -1;
    return sign * (parentScore - childScore);
  }

  const candidate = parent.analysis?.moves.find((m) => m.x === move.x && m.y === move.y);
  return candidate?.pointsLost ?? null;
}

export interface LiveEvaluation {
  /** Black's win probability: the live search first, else what the node holds. */
  winRate: number | null;
  /** Black's lead, from the same source. */
  scoreLead: number | null;
  /** What the move into this position cost, or null before both sides are read. */
  pointsLost: number | null;
}

export function selectLiveEvaluation(state: StoreState): LiveEvaluation {
  const node = state.currentNode;
  return {
    winRate: state.analysisData?.rootWinRate ?? node.analysis?.rootWinRate ?? null,
    scoreLead: state.analysisData?.rootScoreLead ?? node.analysis?.rootScoreLead ?? null,
    pointsLost: computePointsLost(node),
  };
}

/** The evaluation figures, re-rendering only when one of them changes. */
export const useLiveEvaluation = (): LiveEvaluation => useGameStore(selectLiveEvaluation, shallow);

/** Whether there is any evaluation to show for this position. */
export function selectHasEvaluation(state: StoreState): boolean {
  const { winRate, scoreLead } = selectLiveEvaluation(state);
  return typeof winRate === 'number' || typeof scoreLead === 'number';
}

/** Whether Reset analysis has anything to reset. */
export function selectHasAnyAnalysis(state: StoreState): boolean {
  return state.analysisData !== null || state.currentNode.analysis !== null;
}

/** The candidate moves on screen: the live search, else the node's stored result. */
export function selectCandidateMoves(state: StoreState) {
  return state.analysisData?.moves ?? state.currentNode.analysis?.moves;
}

/**
 * Caches a derivation of the tree on everything that can change it: the root,
 * the current node, the active branches, and the tree's version for edits made
 * in place. `extra` names any other input (a setting, say).
 */
function memoOnTree<T>(compute: (state: StoreState) => T, extra?: (state: StoreState) => unknown) {
  let cached: {
    root: GameNode;
    node: GameNode;
    active: StoreState['activeBranchChildIds'];
    version: number;
    extra: unknown;
    value: T;
  } | null = null;
  return (state: StoreState): T => {
    const extraKey = extra ? extra(state) : undefined;
    if (
      cached
      && cached.root === state.rootNode
      && cached.node === state.currentNode
      && cached.active === state.activeBranchChildIds
      && cached.version === state.treeVersion
      && cached.extra === extraKey
    ) {
      return cached.value;
    }
    const value = compute(state);
    cached = {
      root: state.rootNode,
      node: state.currentNode,
      active: state.activeBranchChildIds,
      version: state.treeVersion,
      extra: extraKey,
      value,
    };
    return value;
  };
}

export interface LinePosition {
  /** Moves played to reach the current node along its line. */
  moveNumber: number;
  /** Moves in the current line, to its end. */
  totalMoves: number;
  canNavigateBack: boolean;
  canNavigateForward: boolean;
}

export const selectLinePosition = memoOnTree<LinePosition>((state) => ({
  moveNumber: getCurrentLineMoveNumber(state.currentNode),
  totalMoves: getCurrentLineMoveCount(state.currentNode, state.activeBranchChildIds),
  canNavigateBack: state.currentNode.parent !== null,
  canNavigateForward: getActiveChild(state.currentNode, state.activeBranchChildIds) !== null,
}));

export const useLinePosition = (): LinePosition => useGameStore(selectLinePosition, shallow);

export const selectBranchInfo = memoOnTree<BranchInfo>((state) => getBranchInfo(state.currentNode));

export const useBranchInfo = (): BranchInfo => useGameStore(selectBranchInfo, shallow);

export const selectMistakeNavigation = memoOnTree(
  (state) => getMistakeNavigationAvailability({
    currentNode: state.currentNode,
    activeBranchChildIds: state.activeBranchChildIds,
    // The store's mistake search scales with the student's level; the buttons
    // that trigger it have to agree about whether there is one.
    threshold: getEffectiveMistakeThreshold(state.settings),
  }),
  (state) => state.settings,
);

export const useMistakeNavigation = (): { previous: boolean; next: boolean } =>
  useGameStore(selectMistakeNavigation, shallow);

/** Nodes in the game carrying a note, for the comment badge. */
export const selectNoteCount = memoOnTree((state) => {
  let count = 0;
  const stack: GameNode[] = [state.rootNode];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.note && node.note.trim()) count += 1;
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return count;
});

/**
 * Whether the loaded SGF carries a usable clock. Games played locally have
 * none, so the graph's Time toggle is only offered when it can actually draw
 * something.
 */
export const selectHasMoveTimes = memoOnTree((state) =>
  hasMoveTimeData(computeMoveTimes(getCurrentLineNodes(state.currentNode, state.activeBranchChildIds), state.rootNode.properties)),
);

/**
 * The game's result for the strip: recorded on the node or the root, or -- at a
 * two-pass end -- counted from ownership (Japanese) or read off the score lead.
 * Keyed on the two evaluations it reads, which change in place.
 */
export function selectEndResult(state: StoreState): string | null {
  const { currentNode, rootNode } = state;
  const nodeEnd = readRecordedResult(currentNode.endState);
  if (nodeEnd) return nodeEnd;
  const rootEnd = readRecordedResult(rootNode.properties?.RE?.[0]);
  if (rootEnd) return rootEnd;
  const pass = (n: GameNode | null | undefined) => !!n?.move && (n.move.x < 0 || n.move.y < 0);
  if (!(pass(currentNode) && pass(currentNode.parent))) return null;
  return countedEndResult(state);
}

let countedCache: { key: unknown[]; value: string } | null = null;
function countedEndResult(state: StoreState): string {
  const { currentNode, board, komi, capturedBlack, capturedWhite } = state;
  const rules = state.settings.gameRules;
  const key = [currentNode, currentNode.analysis, currentNode.parent?.analysis, board, komi, capturedBlack, capturedWhite, rules];
  if (countedCache && countedCache.key.every((value, index) => value === key[index])) return countedCache.value;
  let value: string | null = null;
  if (rules === 'japanese') {
    const currentOwnership =
      currentNode.analysis && (currentNode.analysis.ownershipMode ?? 'root') !== 'none'
        ? currentNode.analysis.territory
        : null;
    const previousOwnership =
      currentNode.parent?.analysis && (currentNode.parent.analysis.ownershipMode ?? 'root') !== 'none'
        ? currentNode.parent.analysis.territory
        : null;
    if (currentOwnership && previousOwnership) {
      value = computeJapaneseManualScoreFromOwnership({
        board,
        komi,
        capturedBlack,
        capturedWhite,
        currentOwnership,
        previousOwnership,
      });
    }
  }
  if (!value) {
    const scoreLead = currentNode.analysis?.rootScoreLead;
    value = Number.isFinite(scoreLead) ? `${formatResultScoreLead(roundToHalf(scoreLead as number))}?` : 'Game ended';
  }
  countedCache = { key, value };
  return value;
}

/**
 * Whether scoring can start from the engine's ownership map for this position
 * (otherwise it falls back to local playouts). The map itself is read when the
 * estimate runs, so the panel only re-renders when the answer flips.
 */
export function selectScoringOwnership(state: StoreState): number[][] | null {
  const analysis = state.currentNode.analysis;
  if (!analysis || (analysis.ownershipMode ?? 'root') === 'none') return null;
  const ownership = analysis.territory;
  if (ownership.length !== state.board.length) return null;
  const width = state.board[0]?.length ?? 0;
  if (!ownership.every((row) => row.length === width)) return null;
  return ownership;
}

export const selectHasScoringOwnership = (state: StoreState): boolean => selectScoringOwnership(state) !== null;

/** Whether the dashboard's metric strip has any analysis figure to show. */
export function selectHasAnalysisMetrics(state: StoreState): boolean {
  const { winRate, scoreLead, pointsLost } = selectLiveEvaluation(state);
  return winRate != null || scoreLead != null || pointsLost != null || !!state.currentNode.analysis?.moves?.[0];
}

/** Whether every fork on the way to the current node takes its first line. */
export const selectIsOnMainLine = (state: StoreState): boolean => isOnMainLine(state.currentNode);

/**
 * What the move that reached this position changed, for the Swing chip's
 * tooltip. Counted in intersections rather than points on purpose -- see
 * `territorySwing.ts` on why an ownership total must not be quoted as a score.
 *
 * Read from the state on every call rather than memoized on the node: analysis
 * is written onto nodes in place, so the node keeps its identity when this
 * position (or the one before) is analysed, and a memo keyed on it went on
 * saying "needs this move and the one before it analyzed" until a move away
 * and back. A string, so subscribers re-render only when the text changes.
 */
export function selectSwingSummary(state: StoreState, boardSize: number): string {
  const { currentNode, settings } = state;
  const after = currentNode.analysis?.territory;
  const baseline = resolveSwingBaseline(currentNode, settings.analysisSwingCompare, (x, y) =>
    formatMoveLabel(x, y, boardSize)
  );
  // Say why there is nothing rather than nothing at all: turning the chip on
  // and seeing the board unchanged reads as a broken toggle, and each reason
  // wants something different from the reader -- wait, play a move, or "that
  // is the answer".
  if (baseline.kind === 'unavailable') return baseline.reason;
  if (!after) return 'needs this move analyzed';
  const against = baseline.kind === 'best' ? `vs ${baseline.label}` : 'vs the move before';
  const summary = describeTerritorySwing(computeTerritorySwing(baseline.territory, after));
  return summary ? `${against}: ${summary}` : `${against}: nothing moved`;
}
