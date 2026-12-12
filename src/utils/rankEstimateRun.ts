import { territoryBalance } from './territoryBalance';
import type { GameNode, GameRules, Player } from '../types';
import type { ScoredPosition } from '../engine/katago/humanLikelihood';
import { komiWithHandicapBonus } from './handicap';
import { engineHistoryBoards } from './positionHistory';
import { moveHistoryToArray } from './moveHistory';
import { RANK_ESTIMATE_GRID, curveFromMoves, pickMovesForEstimate, rankProfileFor, type RankCurve } from './rankEstimate';
import { repetitionHistoryForNode } from './treeSuperko';

/**
 * Moves scored per player. Each costs one batch of ten through the human net
 * (b18): a few seconds in all on a GPU, a few minutes on WASM.
 */
const RANK_ESTIMATE_MOVES_PER_PLAYER = 30;

/**
 * Positions per worker request. Each position is one batch of ten profiles,
 * so this keeps a request short and lets live analysis take its turn in the
 * worker's queue between requests.
 */
const POSITIONS_PER_REQUEST = 4;

export type ScoreMoves = (args: { profiles: string[]; positions: ScoredPosition[] }) => Promise<number[][]>;

interface Pick {
  node: GameNode & { move: NonNullable<GameNode['move']>; parent: GameNode };
  player: Player;
  isPass: boolean;
}

/** The position the move at `node` was played from, in the shape the worker takes. */
export function scoredPositionFor(node: Pick['node'], rootBoard: GameNode['gameState']['board'], rules: GameRules): ScoredPosition {
  const parent = node.parent;
  return {
    board: parent.gameState.board,
    ...engineHistoryBoards(parent),
    currentPlayer: node.move.player,
    moveHistory: moveHistoryToArray(parent.gameState.moveHistory),
    territoryBalance: territoryBalance(parent.gameState, rules),
    repetitionHistory: repetitionHistoryForNode(parent, rules),
    komi: komiWithHandicapBonus(rootBoard, rules, parent.gameState.komi),
    move: { x: node.move.x, y: node.move.y },
  };
}

/**
 * Scores both players' moves along `line` (root first) under each rank in the
 * grid and returns a curve per player. Moves are sampled evenly across the
 * game when there are more than `maxMovesPerPlayer`.
 */
export async function measureRankCurves(args: {
  line: readonly GameNode[];
  rules: GameRules;
  score: ScoreMoves;
  maxMovesPerPlayer?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}): Promise<Record<Player, RankCurve>> {
  const root = args.line[0];
  const max = args.maxMovesPerPlayer ?? RANK_ESTIMATE_MOVES_PER_PLAYER;
  const moves: Pick[] = [];
  for (const node of args.line) {
    if (!node.move || !node.parent) continue;
    moves.push({ node: node as Pick['node'], player: node.move.player, isPass: node.move.x < 0 || node.move.y < 0 });
  }
  const picked = {
    black: pickMovesForEstimate(moves.filter((m) => m.player === 'black'), max),
    white: pickMovesForEstimate(moves.filter((m) => m.player === 'white'), max),
  };
  const queue = [...picked.black, ...picked.white];
  const rows = new Map<Pick, number[]>();
  const profiles = RANK_ESTIMATE_GRID.map(rankProfileFor);
  args.onProgress?.(0, queue.length);
  for (let i = 0; i < queue.length; i += POSITIONS_PER_REQUEST) {
    if (args.signal?.aborted) throw new DOMException('Rank estimate canceled', 'AbortError');
    const chunk = queue.slice(i, i + POSITIONS_PER_REQUEST);
    const result = await args.score({
      profiles,
      positions: chunk.map((m) => scoredPositionFor(m.node, root!.gameState.board, args.rules)),
    });
    chunk.forEach((m, k) => {
      const row = result[k];
      if (row) rows.set(m, row);
    });
    args.onProgress?.(Math.min(queue.length, i + chunk.length), queue.length);
  }
  if (args.signal?.aborted) throw new DOMException('Rank estimate canceled', 'AbortError');
  const curveOf = (list: Pick[]) => curveFromMoves(RANK_ESTIMATE_GRID, list.flatMap((m) => (rows.has(m) ? [rows.get(m)!] : [])));
  return { black: curveOf(picked.black), white: curveOf(picked.white) };
}
