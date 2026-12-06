import { describe, expect, it } from 'vitest';
import { RANK_ESTIMATE_GRID } from '../src/utils/rankEstimate';
import { measureRankCurves, scoredPositionFor, type ScoreMoves } from '../src/utils/rankEstimateRun';
import { buildReviewedGame } from './helpers/reviewedGame';

// Forty placements, alternating colors, on distinct points.
const game = () =>
  buildReviewedGame(Array.from({ length: 40 }, (_, i) => ({ x: i % 19, y: Math.floor(i / 19) * 4 + 2, lead: 0, winRate: 0.5 })));

describe('measuring rank curves along a game', () => {
  it('scores each player from the position before the move, in small requests', async () => {
    const { root, nodes } = game();
    const requests: Parameters<ScoreMoves>[0][] = [];
    const progress: Array<[number, number]> = [];
    const score: ScoreMoves = async (req) => {
      requests.push(req);
      // Black's moves fit the strong end, White's the weak end.
      return req.positions.map((p) => RANK_ESTIMATE_GRID.map((g) => (p.currentPlayer === 'black' ? -g : g) / 100));
    };
    const curves = await measureRankCurves({ line: [root, ...nodes], rules: 'japanese', score, onProgress: (d, t) => progress.push([d, t]) });

    expect(curves.black.moves).toBe(20);
    expect(curves.white.moves).toBe(20);
    expect(curves.black.logLikelihood[0]).toBeGreaterThan(curves.black.logLikelihood.at(-1)!);
    expect(curves.white.logLikelihood[0]).toBeLessThan(curves.white.logLikelihood.at(-1)!);
    expect(requests.every((r) => r.positions.length <= 4 && r.profiles.length === RANK_ESTIMATE_GRID.length)).toBe(true);
    expect(requests[0]!.profiles[0]).toBe('rank_9d');
    expect(progress[0]).toEqual([0, 40]);
    expect(progress.at(-1)).toEqual([40, 40]);

    // The first scored position is the empty board, Black to play the first move.
    const first = requests[0]!.positions[0]!;
    expect(first.board.flat().every((c) => c === null)).toBe(true);
    expect(first.currentPlayer).toBe('black');
    expect(first.move).toEqual({ x: 0, y: 2 });
    expect(first.komi).toBe(6.5);
  });

  it('samples a long game down to the per-player limit', async () => {
    const { root, nodes } = game();
    const curves = await measureRankCurves({
      line: [root, ...nodes],
      rules: 'japanese',
      maxMovesPerPlayer: 5,
      score: async (req) => req.positions.map(() => RANK_ESTIMATE_GRID.map(() => -1)),
    });
    expect(curves.black.moves).toBe(5);
    expect(curves.white.moves).toBe(5);
  });

  it('stops when canceled', async () => {
    const { root, nodes } = game();
    const controller = new AbortController();
    let calls = 0;
    const run = measureRankCurves({
      line: [root, ...nodes],
      rules: 'japanese',
      signal: controller.signal,
      score: async (req) => {
        calls++;
        controller.abort();
        return req.positions.map(() => RANK_ESTIMATE_GRID.map(() => -1));
      },
    });
    await expect(run).rejects.toThrow(/canceled/);
    expect(calls).toBe(1);
  });

  it('builds the position from the parent node', () => {
    const { root, nodes } = game();
    const position = scoredPositionFor(nodes[2] as Parameters<typeof scoredPositionFor>[0], root.gameState.board, 'japanese');
    expect(position.board).toBe(nodes[1]!.gameState.board);
    expect(position.previousBoard).toBe(nodes[0]!.gameState.board);
    expect(position.moveHistory).toHaveLength(2);
    expect(position.currentPlayer).toBe('black');
  });
});
