import type { AnalysisResult, CandidateMove, GameNode, GameState, Move } from '../../src/types';
import { appendMove } from '../../src/utils/moveHistory';

/**
 * A short, fully analysed game for review tests.
 *
 * Each step is a move with the score lead (Black's) and Black's win rate after
 * it, and the engine's preferred reply in the position it left. Every node
 * carries report-ready analysis -- root values plus a candidate list whose
 * first entry is the engine's move -- which is what `computeGameReport`, the
 * drill grader and the guided review all read.
 */
export interface ReviewedStep {
  x: number;
  y: number;
  /** Black's score lead after the move. */
  lead: number;
  /** Black's win rate after the move. */
  winRate: number;
  /** The engine's move in the position *after* this one, with alternatives. */
  next?: Array<{ x: number; y: number; pointsLost: number }>;
}

const SIZE = 19;

const candidate = (x: number, y: number, pointsLost: number, order: number): CandidateMove => ({
  x,
  y,
  winRate: 0.5,
  scoreLead: 0,
  visits: 200,
  pointsLost,
  order,
  prior: 0.1,
  pv: ['Q16', 'D4', 'Q4'].slice(0, 3),
});

const analysis = (lead: number, winRate: number, moves: CandidateMove[]): AnalysisResult => ({
  rootScoreLead: lead,
  rootWinRate: winRate,
  rootVisits: 200,
  territory: Array.from({ length: SIZE }, () => Array<number>(SIZE).fill(0)),
  moves,
});

const emptyBoard = (): GameState['board'] => Array.from({ length: SIZE }, () => Array<null>(SIZE).fill(null));

const candidatesFrom = (list: ReviewedStep['next']): CandidateMove[] =>
  (list ?? [{ x: 15, y: 3, pointsLost: 0 }]).map((item, order) => candidate(item.x, item.y, item.pointsLost, order));

export function buildReviewedGame(
  steps: ReviewedStep[],
  root: { lead?: number; winRate?: number; next?: ReviewedStep['next'] } = {}
): { root: GameNode; nodes: GameNode[] } {
  const rootNode: GameNode = {
    id: 'root',
    parent: null,
    children: [],
    move: null,
    gameState: { board: emptyBoard(), currentPlayer: 'black', moveHistory: [], capturedBlack: 0, capturedWhite: 0, komi: 6.5 },
    properties: { SZ: ['19'], PB: ['Student'], PW: ['Rival'], RE: ['W+1.5'] },
  };
  rootNode.analysis = analysis(root.lead ?? 0, root.winRate ?? 0.5, candidatesFrom(root.next));

  const nodes: GameNode[] = [];
  let parent = rootNode;
  steps.forEach((step, index) => {
    const player = index % 2 === 0 ? 'black' : 'white';
    const move: Move = { x: step.x, y: step.y, player };
    const board = parent.gameState.board.map((row) => [...row]);
    board[step.y]![step.x] = player;
    const node: GameNode = {
      id: `m${index + 1}`,
      parent,
      children: [],
      move,
      gameState: {
        board,
        currentPlayer: player === 'black' ? 'white' : 'black',
        moveHistory: appendMove(parent.gameState.moveHistory, move),
        capturedBlack: 0,
        capturedWhite: 0,
        komi: 6.5,
      },
    };
    node.analysis = analysis(step.lead, step.winRate, candidatesFrom(step.next));
    parent.children.push(node);
    nodes.push(node);
    parent = node;
  });
  return { root: rootNode, nodes };
}

/**
 * Twelve moves. Black throws away five points at move 5 and White seven at
 * move 8; Black's 2.5-point slip at move 11 is the smaller third moment.
 */
export const reviewedTwelveMoveGame = () =>
  buildReviewedGame([
    { x: 3, y: 3, lead: 0.5, winRate: 0.52 },
    { x: 15, y: 15, lead: 0.5, winRate: 0.52 },
    { x: 15, y: 2, lead: 0.4, winRate: 0.51 },
    // The position before Black's blunder: the engine wants Q16, Black can
    // also get away with D16.
    { x: 2, y: 15, lead: 0.4, winRate: 0.51, next: [{ x: 15, y: 3, pointsLost: 0 }, { x: 3, y: 15, pointsLost: 0.4 }, { x: 9, y: 9, pointsLost: 4.6 }] },
    { x: 9, y: 9, lead: -4.6, winRate: 0.25 },
    { x: 10, y: 10, lead: -4.6, winRate: 0.25 },
    { x: 16, y: 9, lead: -4.5, winRate: 0.25 },
    { x: 2, y: 9, lead: 2.5, winRate: 0.6 },
    { x: 9, y: 2, lead: 2.5, winRate: 0.6 },
    { x: 9, y: 16, lead: 2.4, winRate: 0.6 },
    { x: 13, y: 13, lead: -0.1, winRate: 0.48 },
    { x: 5, y: 5, lead: -0.1, winRate: 0.48 },
  ]);
