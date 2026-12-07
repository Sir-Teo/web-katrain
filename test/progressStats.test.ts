import { describe, expect, it } from 'vitest';
import {
  computeProgressStats,
  filterByRange,
  levelHistory,
  rankAxisLabel,
} from '../src/utils/progressStats';
import type { ReviewPhaseStats, ReviewPlayerStats, ReviewSummary } from '../src/utils/reviewSummary';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { RANK_ESTIMATE_GRID } from '../src/utils/rankEstimate';
import type { RankHistoryEntry } from '../src/utils/rankHistory';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 6);

const phase = (moves: number, accuracy: number | null, totalPtLoss: number): ReviewPhaseStats => ({ moves, accuracy, totalPtLoss });

/** A side whose moves lost `losses`, split 2/rest/0 across the phases. */
const side = (losses: number[], accuracy: number): ReviewPlayerStats => {
  const total = losses.reduce((sum, loss) => sum + loss, 0);
  const opening = losses.slice(0, 2);
  const middle = losses.slice(2);
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  return {
    moves: losses.length,
    accuracy,
    totalPtLoss: total,
    phases: {
      opening: phase(opening.length, opening.length ? accuracy + 5 : null, sum(opening)),
      middleGame: phase(middle.length, middle.length ? accuracy - 5 : null, sum(middle)),
      endgame: phase(0, null, 0),
    },
    losses,
    onlyMoves: 0,
    misses: 0,
  };
};

const summary = (key: string, extra: Partial<ReviewSummary>): ReviewSummary => ({
  key,
  version: 1,
  libraryItemId: null,
  title: `Game ${key}`,
  black: 'Black',
  white: 'White',
  date: null,
  playedAt: null,
  result: null,
  boardSize: 19,
  moveCount: 20,
  reviewedAt: NOW,
  source: 'batch',
  studentSide: null,
  stats: { black: side([0, 0, 0, 0], 90), white: side([0, 0, 0, 0], 90) },
  puzzles: { onlyMove: 0, missed: 0, missedTags: {} },
  ...extra,
});

// The default ladder: Inaccuracy from 1.5 points, Mistake from 3, Blunder from 6.
const games = [
  summary('a', {
    playedAt: NOW - 10 * DAY,
    studentSide: 'black',
    stats: { black: side([0, 2, 4, 0, 7, 1], 80), white: side([9, 9], 10) },
    puzzles: { onlyMove: 1, missed: 2, missedTags: { ko: 1, capture: 2 } },
  }),
  summary('b', {
    playedAt: NOW - 40 * DAY,
    studentSide: 'white',
    stats: { black: side([0], 99), white: side([3, 0, 0, 0], 60) },
    puzzles: { onlyMove: 0, missed: 1, missedTags: { capture: 1 } },
  }),
  summary('c', {
    playedAt: null,
    reviewedAt: NOW - 400 * DAY,
    studentSide: null,
    stats: { black: side([2, 2], 70), white: side([0, 0], 100) },
    puzzles: { onlyMove: 0, missed: 1, missedTags: { ladder: 1 } },
  }),
];

describe('progress figures', () => {
  it("adds up the student's moves, weighting accuracy by moves", () => {
    const stats = computeProgressStats(games, { thresholds: DEFAULT_EVAL_THRESHOLDS, perspective: 'student' });
    expect(stats.games).toBe(2);
    expect(stats.unknownSide).toBe(1);
    expect(stats.moves).toBe(10);
    // (80 x 6 + 60 x 4) / 10
    expect(stats.accuracy).toBe(72);
    // (14 + 3) / 10
    expect(stats.ptLossPerMove).toBe(1.7);
    // (85 x 2 + 65 x 2) / 4 and 5 points over 4 moves.
    expect(stats.phases.opening).toEqual({ moves: 4, accuracy: 75, ptLossPerMove: 1.25 });
    // (75 x 4 + 55 x 2) / 6 and 12 points over 6 moves.
    expect(stats.phases.middleGame).toEqual({ moves: 6, accuracy: 68.3, ptLossPerMove: 2 });
    expect(stats.phases.endgame).toEqual({ moves: 0, accuracy: null, ptLossPerMove: null });
  });

  it('bands each move at the ladder it is given, per 100 moves', () => {
    const stats = computeProgressStats(games, { thresholds: DEFAULT_EVAL_THRESHOLDS, perspective: 'student' });
    // Losses 2 (inaccuracy), 4 (mistake), 7 (blunder), 3 (mistake) over 10 moves.
    expect(stats.bands.map((band) => [band.band, band.count, band.per100])).toEqual([
      ['inaccuracy', 1, 10],
      ['mistake', 2, 20],
      ['blunder', 1, 10],
    ]);
    // A looser ladder (a weaker student) calls fewer of them mistakes.
    const loose = computeProgressStats(games, { thresholds: [24, 12, 6, 3, 1, 0], perspective: 'student' });
    expect(loose.bands.map((band) => band.count)).toEqual([2, 1, 0]);
  });

  it('splits by color', () => {
    const stats = computeProgressStats(games, { thresholds: DEFAULT_EVAL_THRESHOLDS, perspective: 'student' });
    expect(stats.byColor.black).toMatchObject({ games: 1, moves: 6, accuracy: 80, mistakesPer100: 33.3 });
    expect(stats.byColor.white).toMatchObject({ games: 1, moves: 4, accuracy: 60, ptLossPerMove: 0.75, mistakesPer100: 25 });
  });

  it('counts both players of a game whose side is unknown only when asked to', () => {
    const both = computeProgressStats(games, { thresholds: DEFAULT_EVAL_THRESHOLDS, perspective: 'both' });
    expect(both.games).toBe(3);
    expect(both.unknownSide).toBe(0);
    expect(both.moves).toBe(14);
    expect(both.perGame.map((game) => game.key)).toEqual(['c', 'b', 'a']);
  });

  it('lists the tags of missed positions, commonest first', () => {
    const stats = computeProgressStats(games, { thresholds: DEFAULT_EVAL_THRESHOLDS, perspective: 'student' });
    expect(stats.missedTags).toEqual([
      { tag: 'capture', label: 'Capture and atari', count: 3 },
      { tag: 'ko', label: 'Ko', count: 1 },
    ]);
  });

  it('keeps games played in the range, by record date or else review date', () => {
    expect(filterByRange(games, '30d', NOW).map((game) => game.key)).toEqual(['a']);
    expect(filterByRange(games, '90d', NOW).map((game) => game.key)).toEqual(['a', 'b']);
    expect(filterByRange(games, '365d', NOW).map((game) => game.key)).toEqual(['a', 'b']);
    expect(filterByRange(games, 'all', NOW)).toHaveLength(3);
  });

  it('reads the playing level over time from the games marked "This was me"', () => {
    const peakAt = (inverseRank: number) => RANK_ESTIMATE_GRID.map((g) => -(((g - inverseRank) / 4) ** 2));
    const entry = (id: string, daysAgo: number, peak: number, moves = 40): RankHistoryEntry => ({
      id,
      savedAt: new Date(NOW - daysAgo * DAY).toISOString(),
      label: 'Me (5k)',
      side: 'black',
      curve: { grid: RANK_ESTIMATE_GRID, logLikelihood: peakAt(peak), moves },
    });
    const history = [entry('new', 2, 13), entry('old', 50, 17), entry('few-moves', 5, 10, 5), entry('ancient', 500, 20)];
    const points = levelHistory(history, '90d', NOW);
    expect(points.map((point) => point.rank)).toEqual([rankAxisLabel(17), rankAxisLabel(13)]);
    expect(points[0]!.at).toBeLessThan(points[1]!.at);
    expect(levelHistory(history, 'all', NOW)).toHaveLength(3);
  });
});
