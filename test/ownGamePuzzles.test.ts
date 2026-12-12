import { describe, expect, it } from 'vitest';
import type { AnalysisResult, CandidateMove, GameNode, Move, Player } from '../src/types';
import { createNode } from '../src/store/gameTree';
import { appendMove } from '../src/utils/moveHistory';
import { createEmptyBoard } from '../src/utils/boardSize';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { scaleEvalThresholds } from '../src/utils/studentLevel';
import {
  buildOwnGamePuzzleCards,
  findOwnGamePuzzles,
  MAX_MISSED_PUZZLES_PER_GAME,
} from '../src/utils/ownGamePuzzles';
import { normalizePracticeCard } from '../src/utils/practiceCards';

const candidate = (x: number, y: number, order: number, behind: number, visits = 40): CandidateMove => ({
  x, y, order, visits, winRate: 0.5, scoreLead: 0, pointsLost: behind, relativePointsLost: behind, prior: 0.1, pv: [],
});

const analysis = (moves: CandidateMove[], visits = 200): AnalysisResult => ({
  rootWinRate: 0.5,
  rootScoreLead: 0,
  rootVisits: visits,
  moves,
  territory: createEmptyBoard(9).map((row) => row.map(() => 0)),
  ownershipMode: 'root',
});

/** A line of moves on 9x9, each node holding the analysis of the position after it. */
const line = (moves: Array<[number, number]>) => {
  const root = createNode(null, null, {
    board: createEmptyBoard(9), currentPlayer: 'black', moveHistory: [], capturedBlack: 0, capturedWhite: 0, komi: 7,
  }, 'root');
  const nodes: GameNode[] = [root];
  let player: Player = 'black';
  for (const [x, y] of moves) {
    const parent = nodes[nodes.length - 1]!;
    const board = parent.gameState.board.map((row) => [...row]);
    board[y]![x] = player;
    const move: Move = { x, y, player };
    const next: Player = player === 'black' ? 'white' : 'black';
    const node = createNode(parent, move, { ...parent.gameState, board, currentPlayer: next, moveHistory: appendMove(parent.gameState.moveHistory, move) });
    parent.children.push(node);
    nodes.push(node);
    player = next;
  }
  return { root, nodes };
};

const entry = (node: GameNode, pointsLost: number) => ({
  node, player: node.move!.player, moveNumber: node.gameState.moveHistory.length, pointsLost,
});

const find = (entries: ReturnType<typeof entry>[], thresholds: readonly number[] = DEFAULT_EVAL_THRESHOLDS, sides: Player[] = ['black', 'white']) =>
  findOwnGamePuzzles({ entries, thresholds, sides, minVisits: 100 });

describe('puzzles from your own games', () => {
  it('keeps a missed move when the played move lost a Mistake and one move was clearly best', () => {
    const { root, nodes } = line([[2, 2]]);
    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 2), candidate(2, 2, 2, 4)]);
    const [puzzle] = find([entry(nodes[1]!, 4)]);
    expect(puzzle).toMatchObject({ kind: 'missed', best: { x: 4, y: 4 }, gap: 2, pointsLost: 4, moveNumber: 1 });
  });

  it('does not call a move missed when another was nearly as good', () => {
    const { root, nodes } = line([[2, 2]]);
    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 1), candidate(2, 2, 2, 4)]);
    expect(find([entry(nodes[1]!, 4)])).toEqual([]);
  });

  it('keeps an only move the player found: two or more alternatives, every one a Mistake behind', () => {
    const { root, nodes } = line([[4, 4]]);
    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 3.2), candidate(3, 3, 2, 7)]);
    const [puzzle] = find([entry(nodes[1]!, 0)]);
    expect(puzzle).toMatchObject({ kind: 'only-move', gap: 3.2 });

    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 3.2)]);
    expect(find([entry(nodes[1]!, 0)]), 'one alternative is not enough').toEqual([]);
    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 2.5), candidate(3, 3, 2, 7)]);
    expect(find([entry(nodes[1]!, 0)]), 'one alternative held').toEqual([]);
  });

  it('scales both thresholds with the student level, as the labels do', () => {
    const { root, nodes } = line([[2, 2]]);
    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 2), candidate(2, 2, 2, 4)]);
    const twentyKyu = scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, '20k');
    expect(find([entry(nodes[1]!, 4)], twentyKyu)).toEqual([]);
    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 6), candidate(2, 2, 2, 12)]);
    expect(find([entry(nodes[1]!, 12)], twentyKyu)).toHaveLength(1);
  });

  it('skips shallow positions, passes and the other side', () => {
    const { root, nodes } = line([[2, 2], [6, 6]]);
    root.analysis = analysis([candidate(4, 4, 0, 0), candidate(5, 5, 1, 2), candidate(2, 2, 2, 4)], 8);
    root.analysisVisitsRequested = 5000;
    expect(find([entry(nodes[1]!, 4)]), 'searched 8 visits').toEqual([]);
    nodes[1]!.analysis = analysis([candidate(3, 3, 0, 0), candidate(5, 5, 1, 2), candidate(6, 6, 2, 4)]);
    expect(find([entry(nodes[2]!, 4)], DEFAULT_EVAL_THRESHOLDS, ['black'])).toEqual([]);
    expect(find([entry(nodes[2]!, 4)], DEFAULT_EVAL_THRESHOLDS, ['white'])).toHaveLength(1);
    nodes[1]!.analysis = analysis([candidate(-1, -1, 0, 0), candidate(5, 5, 1, 2), candidate(6, 6, 2, 4)]);
    expect(find([entry(nodes[2]!, 4)]), 'the engine passes').toEqual([]);
  });

  it('keeps the costliest misses of a game, in game order', () => {
    const moves: Array<[number, number]> = Array.from({ length: 8 }, (_, i) => [i, 0] as [number, number]);
    const { nodes } = line(moves);
    const entries = nodes.slice(1).map((node, index) => {
      node.parent!.analysis = analysis([candidate(8, 8 - index % 2, 0, 0), candidate(7, 7, 1, 2), candidate(node.move!.x, 0, 2, 4)]);
      return entry(node, 3 + index);
    });
    const puzzles = find(entries);
    expect(puzzles).toHaveLength(MAX_MISSED_PUZZLES_PER_GAME);
    expect(puzzles.map((p) => p.moveNumber)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('makes practice cards in the cards’ own format, marked as from the game', () => {
    const { root, nodes } = line([[2, 2]]);
    root.properties = { PB: ['Ann'], PW: ['Bob'], DT: ['2026-11-01'] };
    root.analysis = analysis([
      { ...candidate(4, 4, 0, 0), pv: ['E5', 'F6'] },
      candidate(5, 5, 1, 2),
      candidate(2, 2, 2, 4),
    ]);
    const puzzles = find([entry(nodes[1]!, 4)]);
    const [card] = buildOwnGamePuzzleCards({ puzzles, root, rules: 'japanese', gameId: 'g1', now: 1000 });
    expect(card).toMatchObject({
      origin: 'own-game',
      source: { title: 'Ann vs Bob', date: '2026-11-01', moveNumber: 1, gameId: 'g1' },
      played: { x: 2, y: 2, pointsLost: 4 },
    });
    expect(card!.answers[0]).toMatchObject({ x: 4, y: 4 });
    expect(card!.tags).toEqual(expect.arrayContaining(['own-game', 'missed', '9x9', 'black']));
    const stored = normalizePracticeCard(JSON.parse(JSON.stringify(card)));
    expect(stored?.origin).toBe('own-game');
    expect(stored?.source.gameId).toBe('g1');
  });
});
