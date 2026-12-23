import { territoryBalance } from './territoryBalance';
import type { BoardState, GameNode, GameSettings } from '../types';
import type { getKataGoEngineClient } from '../engine/katago/client';
import { getBoardSizeFromBoard, nodeAnalysisPositionKey, parentAnalysisPositionKey } from '../store/gameTree';
import { komiWithHandicapBonus } from './handicap';
import { resolveModelUrlForFetch } from './modelUrl';
import { engineSetupForNode, engineHistoryBoards } from './positionHistory';
import { repetitionHistoryForNode } from './treeSuperko';

export type GameNodeAnalyzeArgs = Omit<Parameters<ReturnType<typeof getKataGoEngineClient>['analyze']>[0], 'signal'>;

/**
 * The engine request for one search of a position on a game line, as game
 * analysis runs them: "Review game" on the open board and Batch review in the
 * background ask exactly the same of the engine, so a result either stores
 * is the one the other would have found.
 *
 * Searches go in line order with the tree carried from each position to the
 * next (the worker re-roots onto the played move when the previous search
 * was the parent, and searches afresh otherwise). `rootBoard` is the game's
 * starting board, which decides the handicap komi bonus.
 */
export function gameNodeAnalyzeArgs(
  settings: GameSettings,
  rootBoard: BoardState,
  node: GameNode,
  budget: { visits: number; maxTimeMs: number }
): GameNodeAnalyzeArgs {
  const boardSize = getBoardSizeFromBoard(node.gameState.board);
  const { previousBoard, previousPreviousBoard } = engineHistoryBoards(node);
  const rules = settings.gameRules;
  return {
    positionId: node.id,
    parentPositionId: node.parent?.id,
    positionKey: nodeAnalysisPositionKey(node, rules),
    parentPositionKey: parentAnalysisPositionKey(node, rules),
    modelUrl: resolveModelUrlForFetch(settings.katagoModelUrl),
    backend: settings.katagoBackend,
    board: node.gameState.board,
    previousBoard,
    previousPreviousBoard,
    currentPlayer: node.gameState.currentPlayer,
    moveHistory: node.gameState.moveHistory,
    setup: engineSetupForNode(node),
    territoryBalance: territoryBalance(node.gameState, rules),
    repetitionHistory: repetitionHistoryForNode(node, rules),
    komi: komiWithHandicapBonus(rootBoard, rules, node.gameState.komi),
    rules,
    topK: Math.max(1, Math.min(settings.katagoTopK, 10)),
    analysisPvLen: Math.max(0, Math.min(settings.katagoAnalysisPvLen, 15)),
    includeMovesOwnership: false,
    tuning: settings.katagoTuning,
    // No dice: a review grades moves, and the same game reviewed twice should
    // be graded the same. The root noise and random board symmetries that
    // widen live analysis moved a player's accuracy by several points and
    // changed which moves were picked as key moments.
    wideRootNoise: 0,
    rootPolicyTemperature: settings.katagoRootPolicyTemperature,
    fillDameBeforePass: settings.katagoFillDameBeforePass,
    nnRandomize: false,
    conservativePass: settings.katagoConservativePass,
    visits: budget.visits,
    maxTimeMs: budget.maxTimeMs,
    batchSize: Math.max(1, Math.min(settings.katagoBatchSize, 64)),
    maxChildren: Math.max(4, Math.min(settings.katagoMaxChildren, boardSize * boardSize)),
    reuseTree: true,
    // Root ownership is the network's own output for the position, so it
    // costs nothing extra -- and a review's explanations read where the
    // territory went from it (utils/momentExplanation).
    ownershipMode: 'root',
    analysisGroup: 'background',
  };
}
