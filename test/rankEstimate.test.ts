import { describe, expect, it } from 'vitest';
import {
  MIN_MOVES_FOR_ESTIMATE,
  RANK_ESTIMATE_GRID,
  botProfileFor,
  combineCurves,
  curveFromMoves,
  describeRankEstimate,
  estimateRank,
  pickMovesForEstimate,
  rankLabelOf,
  rankProfileFor,
  type RankCurve,
} from '../src/utils/rankEstimate';

/** A curve whose log-likelihood is a downward parabola peaking at `peak` (an inverse rank). */
const parabola = (peak: number, width: number, moves = 30): RankCurve => ({
  grid: RANK_ESTIMATE_GRID,
  logLikelihood: RANK_ESTIMATE_GRID.map((g) => -(((g - peak) / width) ** 2)),
  moves,
});

describe('rank labels', () => {
  it('counts 9d as 1 and 20k as 29, rounding and clamping', () => {
    expect(rankLabelOf(1)).toBe('9d');
    expect(rankLabelOf(9)).toBe('1d');
    expect(rankLabelOf(10)).toBe('1k');
    expect(rankLabelOf(14.4)).toBe('5k');
    expect(rankLabelOf(29)).toBe('20k');
    expect(rankLabelOf(-3)).toBe('9d');
    expect(rankLabelOf(40)).toBe('20k');
    expect(rankProfileFor(14)).toBe('rank_5k');
  });

  it('asks the net about the whole range, strongest first', () => {
    expect(RANK_ESTIMATE_GRID[0]).toBe(1);
    expect(RANK_ESTIMATE_GRID.at(-1)).toBe(29);
    expect([...RANK_ESTIMATE_GRID].sort((a, b) => a - b)).toEqual(RANK_ESTIMATE_GRID);
  });
});

describe('estimating from a curve', () => {
  it('finds a peak between grid ranks', () => {
    const estimate = estimateRank(parabola(14.6, 4))!;
    expect(estimate.inverseRank).toBeCloseTo(14.6, 5);
    expect(estimate.rank).toBe('6k');
    expect(estimate.atStrongEdge || estimate.atWeakEdge).toBe(false);
  });

  it('reports where the fit stays within two of its best', () => {
    // -((g - 14) / 4)^2 >= -2 for g within 4 * sqrt(2) = 5.66 of 14; linear
    // interpolation between grid points widens that a little.
    const estimate = estimateRank(parabola(14, 4))!;
    expect(estimate.rank).toBe('5k');
    expect(estimate.strongest).toBe('2d');
    expect(estimate.weakest).toBe('11k');
    expect(describeRankEstimate(estimate)).toBe('about 5k (11k to 2d)');
  });

  it('narrows as the curve sharpens, which is what more moves do', () => {
    const one = parabola(14, 4);
    const three = combineCurves([one, one, one])!;
    expect(three.moves).toBe(90);
    const wide = estimateRank(one)!;
    const narrow = estimateRank(three)!;
    expect(narrow.rank).toBe(wide.rank);
    expect(rankIndex(narrow.weakest!) - rankIndex(narrow.strongest!)).toBeLessThan(rankIndex(wide.weakest!) - rankIndex(wide.strongest!));
  });

  it('says "or stronger" at the strong end, and "or weaker" at the weak end', () => {
    const strong = estimateRank(parabola(-5, 4))!;
    expect(strong.atStrongEdge).toBe(true);
    expect(describeRankEstimate(strong)).toMatch(/^at least \dd, best fit 9d or stronger$/);
    const weak = estimateRank(parabola(35, 4))!;
    expect(weak.atWeakEdge).toBe(true);
    expect(describeRankEstimate(weak)).toMatch(/^at most \d+k, best fit 20k or weaker$/);
    // A curve so sharp that the next rank falls off at once.
    expect(describeRankEstimate(estimateRank(parabola(-5, 0.5))!)).toBe('9d or stronger');
  });

  it('keeps the far end of the range when the best fit is at an edge', () => {
    // An OGS 8k's 24 moves: best at 20k, but 4k within two of it.
    const weak: RankCurve = { grid: RANK_ESTIMATE_GRID, logLikelihood: [-54.251, -44.861, -38.051, -31.361, -28.089, -26.917, -26.713, -26.609, -26.542, -26.511], moves: 24 };
    expect(describeRankEstimate(estimateRank(weak)!)).toBe('at most 4k, best fit 20k or weaker');
    // Reversed, it crosses between 8k and 11k: the grid is not evenly spaced.
    const strong: RankCurve = { ...weak, logLikelihood: [...weak.logLikelihood].reverse() };
    expect(describeRankEstimate(estimateRank(strong)!)).toBe('at least 8k, best fit 9d or stronger');
    const flat: RankCurve = { ...weak, logLikelihood: RANK_ESTIMATE_GRID.map((_, i) => -i * 0.1) };
    expect(describeRankEstimate(estimateRank(flat)!)).toMatch(/^no clear level/);
  });

  it('leaves an open end of the range open', () => {
    // Flat toward the strong side: nothing there falls two below the peak.
    const curve: RankCurve = { grid: RANK_ESTIMATE_GRID, logLikelihood: [-0.5, -0.4, -0.2, 0, -1, -3, -6, -9, -12, -15], moves: 30 };
    const estimate = estimateRank(curve)!;
    expect(estimate.strongest).toBeNull();
    expect(describeRankEstimate(estimate)).toMatch(/to 9d or stronger\)$/);
  });

  it('gives no reading from too few moves', () => {
    expect(estimateRank(parabola(14, 4, MIN_MOVES_FOR_ESTIMATE - 1))).toBeNull();
    expect(estimateRank(parabola(14, 4, MIN_MOVES_FOR_ESTIMATE))).not.toBeNull();
  });

  it('matches the bot to the nearest rank the net knows', () => {
    expect(botProfileFor(estimateRank(parabola(14.6, 4))!)).toBe('rank_6k');
  });
});

describe('building curves', () => {
  it('sums per-move rows and skips malformed ones', () => {
    const grid = [1, 2, 3];
    const curve = curveFromMoves(grid, [[-1, -2, -3], [-2, -2, -2], [-1, -1], [0, Number.NaN, 0]]);
    expect(curve.logLikelihood).toEqual([-3, -4, -5]);
    expect(curve.moves).toBe(2);
  });

  it('adds only curves over the same grid', () => {
    const a = { grid: [1, 2, 3], logLikelihood: [-1, -1, -1], moves: 5 };
    const b = { grid: [1, 2, 4], logLikelihood: [-9, -9, -9], moves: 5 };
    expect(combineCurves([a, b])).toEqual({ grid: [1, 2, 3], logLikelihood: [-1, -1, -1], moves: 5 });
    expect(combineCurves([])).toBeNull();
  });
});

describe('picking moves', () => {
  const moves = Array.from({ length: 100 }, (_, i) => ({ i, isPass: i % 10 === 9 }));

  it('skips passes and spreads the picks across the game', () => {
    const picked = pickMovesForEstimate(moves, 30);
    expect(picked).toHaveLength(30);
    expect(picked.every((m) => !m.isPass)).toBe(true);
    expect(picked[0]!.i).toBe(0);
    expect(picked.at(-1)!.i).toBeGreaterThan(90);
  });

  it('keeps every placement of a short game', () => {
    expect(pickMovesForEstimate(moves.slice(0, 20), 30)).toHaveLength(18);
  });
});

const RANK_ORDER = ['9d', '8d', '7d', '6d', '5d', '4d', '3d', '2d', '1d', '1k', '2k', '3k', '4k', '5k', '6k', '7k', '8k', '9k', '10k', '11k', '12k', '13k', '14k', '15k', '16k', '17k', '18k', '19k', '20k'];
const rankIndex = (rank: string) => RANK_ORDER.indexOf(rank);
