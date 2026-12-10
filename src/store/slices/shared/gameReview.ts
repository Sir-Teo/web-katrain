/**
 * How far "Review game" has got on a line: which positions its shallow pass
 * and its deeper look at the key moves still have to search. Game analysis
 * runs the review; the guided review and a freshly loaded game ask whether
 * there is any left to do.
 */
import type { GameNode } from '../../../types';
import type { KataGoAnalysisPayload } from '../../../engine/katago/types';
import { computeGameReport } from '../../../utils/gameReport';
import {
  REVIEW_KEY_SATISFIED_VISITS,
  reviewKeyMoveBudget,
  reviewPassBudget,
  selectReviewKeyMoves,
} from '../../../utils/progressiveReview';
import { getEffectiveEvalThresholds } from '../../../utils/studentLevel';
import { isReportReadyAnalysis } from '../../../utils/analysisCoverage';
import { getCurrentLineNodes } from '../../../utils/branchNavigation';
import {
  nodeAnalysisVisitCount,
  getBoardSizeFromBoard,
  ownershipToTerritoryGrid,
  createEmptyTerritory,
} from '../../gameTree';
import type { GameStore } from '../types';

/** Visits a node's stored analysis stands for: what was searched, or what was asked for. */
export const gameNodeSearchedVisits = (node: GameNode): number =>
  Math.max(nodeAnalysisVisitCount(node), Math.floor(node.analysisVisitsRequested ?? 0) || 0);

/** Stores a game-analysis search on its node, unless something deeper landed meanwhile. */
export const storeGameNodeAnalysis = (node: GameNode, analysis: KataGoAnalysisPayload, visitsRequested: number): void => {
  if (node.analysis && isReportReadyAnalysis(node.analysis) && gameNodeSearchedVisits(node) >= Math.max(visitsRequested, analysis.rootVisits)) {
    return;
  }
  const boardSize = getBoardSizeFromBoard(node.gameState.board);
  node.analysis = {
    rootWinRate: analysis.rootWinRate,
    rootScoreLead: analysis.rootScoreLead,
    rootScoreSelfplay: analysis.rootScoreSelfplay,
    rootScoreStdev: analysis.rootScoreStdev,
    rootVisits: analysis.rootVisits,
    rawWinRate: analysis.rawWinRate,
    rawScoreLead: analysis.rawScoreLead,
    rawScoreSelfplay: analysis.rawScoreSelfplay,
    rawScoreSelfplayStdev: analysis.rawScoreSelfplayStdev,
    rawNoResultProb: analysis.rawNoResultProb,
    rawStWrError: analysis.rawStWrError,
    rawStScoreError: analysis.rawStScoreError,
    rawVarTimeLeft: analysis.rawVarTimeLeft,
    moves: analysis.moves,
    territory: analysis.ownership?.length
      ? ownershipToTerritoryGrid(analysis.ownership, boardSize)
      : createEmptyTerritory(boardSize),
    policy: undefined,
    ownershipStdev: undefined,
    ownershipMode: analysis.ownership?.length ? 'root' : 'none',
  };
  node.analysisVisitsRequested = Math.max(node.analysisVisitsRequested ?? 0, visitsRequested);
};

export const reviewEngineOf = (state: Pick<GameStore, 'settings' | 'engineBackend'>) => ({
  engineSource: state.settings.engineSource,
  backend: state.engineBackend,
});

/** The pass has nothing to add to a position already searched at least as deep. */
export const reviewPassSatisfied = (node: GameNode, passVisits: number): boolean =>
  isReportReadyAnalysis(node.analysis) && gameNodeSearchedVisits(node) >= passVisits;

export const reviewKeySatisfied = (node: GameNode, keyVisits: number): boolean =>
  isReportReadyAnalysis(node.analysis) && gameNodeSearchedVisits(node) >= Math.min(keyVisits, REVIEW_KEY_SATISFIED_VISITS);

/** The positions phase 2 searches: before and after each key move, in line order. */
export const reviewKeyNodes = (state: GameStore, lineNodes: readonly GameNode[]): GameNode[] => {
  const report = computeGameReport({
    currentNode: state.rootNode,
    thresholds: getEffectiveEvalThresholds(state.settings),
    activeBranchChildIds: state.activeBranchChildIds,
  });
  const ids = new Set<string>();
  for (const entry of selectReviewKeyMoves(report.moveEntries)) {
    if (entry.node.parent) ids.add(entry.node.parent.id);
    ids.add(entry.node.id);
  }
  return lineNodes.filter((node) => ids.has(node.id));
};

/**
 * Positions of lines whose review ran to the end. The deeper search changes
 * the figures it ranks by, so the costliest twelve afterwards are not always
 * the twelve it searched; asking again would chase that forever, and call a
 * finished review preliminary.
 */
export const reviewedLineNodes = new WeakSet<GameNode>();

/**
 * True when "Review game" has something left to do on the current line: a
 * position the pass has not covered, or a key move not yet searched deeper.
 */
export const gameReviewHasWork = (state: GameStore): boolean => {
  const lineNodes = getCurrentLineNodes(state.rootNode, state.activeBranchChildIds);
  if (lineNodes.length <= 1) return false;
  const engine = reviewEngineOf(state);
  const passVisits = reviewPassBudget(state.settings, engine).visits;
  if (lineNodes.some((node) => !reviewPassSatisfied(node, passVisits))) return true;
  const keyVisits = reviewKeyMoveBudget(state.settings, engine).visits;
  return reviewKeyNodes(state, lineNodes).some((node) => !reviewKeySatisfied(node, keyVisits) && !reviewedLineNodes.has(node));
};

/** Moves a loaded line needs before the board offers to review it: a game, not a problem or a joseki. */
export const REVIEW_OFFER_MIN_MOVES = 20;

/**
 * Whether the board offers "Review game" for the game just loaded: one long
 * enough to be a game, that a review would still add to, with no review or
 * drill already running.
 */
export const shouldOfferGameReview = (state: GameStore): boolean => {
  if (state.guidedReview || state.mistakeDrill) return false;
  const lineNodes = getCurrentLineNodes(state.rootNode, state.activeBranchChildIds);
  const moves = lineNodes.filter((node) => node.move && node.move.x >= 0).length;
  return moves >= REVIEW_OFFER_MIN_MOVES && gameReviewHasWork(state);
};
