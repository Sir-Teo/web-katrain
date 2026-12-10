/**
 * A playing-level estimate read off KataGo's human SL net.
 *
 * The human net predicts the move a player of a given rank would choose: it
 * takes the rank as an input and returns a probability for every move. So for
 * the moves someone actually played, each candidate rank gives a likelihood --
 * how probable those moves are under "a 5k playing", "a 1d playing", and so
 * on -- and the rank that makes the moves most probable is the estimate. This
 * is a maximum-likelihood fit to the net, not a rating: no game results go
 * in, and nothing here is calibrated against real players' ranks. The net was
 * trained on KGS games, so "5k" means "plays like the KGS 5k games the net
 * learned from".
 *
 * The range reported alongside is where the fit stays close to its best (the
 * summed log-likelihood within RANGE_LOG_LIKELIHOOD of the peak). Moves in one
 * game are not independent draws, so treat the range as a sense of how flat
 * the fit is, not as a confidence interval: one game is a rough reading and
 * several games together say more, which is why curves are kept per game and
 * can be summed.
 */

import { translate } from '../i18n/translate';
import type { AppLocaleId } from '../types';

const RANKS = [
  '9d', '8d', '7d', '6d', '5d', '4d', '3d', '2d', '1d',
  '1k', '2k', '3k', '4k', '5k', '6k', '7k', '8k', '9k', '10k',
  '11k', '12k', '13k', '14k', '15k', '16k', '17k', '18k', '19k', '20k',
] as const;

type RankLabel = (typeof RANKS)[number];

/** 9d = 1 ... 20k = 29, as KataGo's metadata counts. */
const STRONGEST_INVERSE_RANK = 1;
const WEAKEST_INVERSE_RANK = RANKS.length;

/**
 * Ranks the net is asked about, strongest first. Ten profiles spread across
 * 9d..20k keeps one move's batch small; the curve between them is smooth
 * enough that a parabola through the best three finds the peak.
 */
export const RANK_ESTIMATE_GRID: readonly number[] = [1, 4, 7, 10, 13, 17, 20, 23, 26, 29];

export const rankProfileFor = (inverseRank: number): string => `rank_${rankLabelOf(inverseRank)}`;

/** The nearest rank to a (possibly fractional) inverse rank. */
export function rankLabelOf(inverseRank: number): RankLabel {
  const clamped = Math.min(WEAKEST_INVERSE_RANK, Math.max(STRONGEST_INVERSE_RANK, Math.round(inverseRank)));
  return RANKS[clamped - 1]!;
}

/** Fewer scored moves than this and the estimate is mostly noise. */
export const MIN_MOVES_FOR_ESTIMATE = 20;

/** How far below the peak, in summed log-likelihood, the reported range reaches. */
const RANGE_LOG_LIKELIHOOD = 2;

/** Per-move log-likelihoods summed over a set of moves: one entry per grid rank. */
export interface RankCurve {
  grid: readonly number[];
  logLikelihood: readonly number[];
  moves: number;
}

export interface RankEstimate {
  /** Fractional inverse rank of the peak. */
  inverseRank: number;
  rank: RankLabel;
  /** Strongest end of the range, or null when it runs off the strong end of the grid. */
  strongest: RankLabel | null;
  /** Weakest end of the range, or null when it runs off the weak end. */
  weakest: RankLabel | null;
  /** True when the peak is the grid's strongest (or weakest) rank: the player may be stronger (or weaker). */
  atStrongEdge: boolean;
  atWeakEdge: boolean;
  moves: number;
}

/** Sums per-move rows (one log-likelihood per grid rank) into a curve. */
export function curveFromMoves(grid: readonly number[], rows: readonly (readonly number[])[]): RankCurve {
  const logLikelihood = grid.map(() => 0);
  let moves = 0;
  for (const row of rows) {
    if (row.length !== grid.length || row.some((v) => !Number.isFinite(v))) continue;
    for (let j = 0; j < grid.length; j++) logLikelihood[j]! += row[j]!;
    moves++;
  }
  return { grid, logLikelihood, moves };
}

/** Adds curves over the same grid: the moves of several games, judged together. */
export function combineCurves(curves: readonly RankCurve[]): RankCurve | null {
  const first = curves[0];
  if (!first) return null;
  const sameGrid = (c: RankCurve) => c.grid.length === first.grid.length && c.grid.every((g, i) => g === first.grid[i]);
  const usable = curves.filter(sameGrid);
  const logLikelihood = first.grid.map((_, j) => usable.reduce((sum, c) => sum + (c.logLikelihood[j] ?? 0), 0));
  return { grid: first.grid, logLikelihood, moves: usable.reduce((sum, c) => sum + c.moves, 0) };
}

/** Vertex of the parabola through three points, or null when they are collinear. */
function parabolaPeak(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): number | null {
  const denom = (x0 - x1) * (x0 - x2) * (x1 - x2);
  if (denom === 0) return null;
  const a = (x2 * (y1 - y0) + x1 * (y0 - y2) + x0 * (y2 - y1)) / denom;
  const b = (x2 * x2 * (y0 - y1) + x1 * x1 * (y2 - y0) + x0 * x0 * (y1 - y2)) / denom;
  if (a >= 0) return null;
  return -b / (2 * a);
}

/** Where the curve, walking away from the peak, first drops below `threshold`; null if it never does. */
function crossing(curve: RankCurve, from: number, step: 1 | -1, threshold: number): number | null {
  const { grid, logLikelihood: y } = curve;
  for (let j = from; j + step >= 0 && j + step < grid.length; j += step) {
    const next = j + step;
    if (y[next]! < threshold) {
      const t = (y[j]! - threshold) / (y[j]! - y[next]!);
      return grid[j]! + t * (grid[next]! - grid[j]!);
    }
  }
  return null;
}

export function estimateRank(curve: RankCurve, minMoves = MIN_MOVES_FOR_ESTIMATE): RankEstimate | null {
  const { grid, logLikelihood: y } = curve;
  if (curve.moves < minMoves || grid.length < 3 || y.length !== grid.length) return null;
  let best = 0;
  for (let j = 1; j < y.length; j++) if (y[j]! > y[best]!) best = j;

  let peak = grid[best]!;
  if (best > 0 && best < grid.length - 1) {
    const vertex = parabolaPeak(grid[best - 1]!, y[best - 1]!, grid[best]!, y[best]!, grid[best + 1]!, y[best + 1]!);
    if (vertex !== null) peak = Math.min(grid[best + 1]!, Math.max(grid[best - 1]!, vertex));
  }

  const threshold = y[best]! - RANGE_LOG_LIKELIHOOD;
  // The grid runs strongest (low inverse rank) to weakest.
  const strongEnd = crossing(curve, best, -1, threshold);
  const weakEnd = crossing(curve, best, 1, threshold);
  return {
    inverseRank: peak,
    rank: rankLabelOf(peak),
    strongest: strongEnd === null ? null : rankLabelOf(Math.min(strongEnd, peak)),
    weakest: weakEnd === null ? null : rankLabelOf(Math.max(weakEnd, peak)),
    atStrongEdge: best === 0,
    atWeakEdge: best === grid.length - 1,
    moves: curve.moves,
  };
}

/** The human-style bot's profile for a reading: the nearest rank the net knows. */
export const botProfileFor = (estimate: RankEstimate): string => rankProfileFor(estimate.inverseRank);

/**
 * A short phrase for the estimate, e.g. "about 5k (8k to 3k)". When the best
 * fit is the grid's strongest or weakest rank, the range's other end still
 * says something -- an 8k whose few moves fit 20k best may well fit 4k nearly
 * as well -- so it is kept: "at most 4k, best fit 20k or weaker".
 */
export function describeRankEstimate(estimate: RankEstimate, locale: AppLocaleId = 'en'): string {
  // "5k" and "1d" as the reader writes them (level.kyuShort, level.danShort).
  const label = (rank: string): string => {
    const match = /^(\d+)([kd])$/.exec(rank);
    return match ? translate(locale, match[2] === 'k' ? 'level.kyuShort' : 'level.danShort', { count: Number(match[1]) }) : rank;
  };
  const orStronger = (rank: string) => translate(locale, 'playingLevel.rank.orStronger', { rank: label(rank) });
  const orWeaker = (rank: string) => translate(locale, 'playingLevel.rank.orWeaker', { rank: label(rank) });
  if (estimate.atStrongEdge || estimate.atWeakEdge) {
    const edge = estimate.atStrongEdge ? orStronger(estimate.rank) : orWeaker(estimate.rank);
    const otherEnd = estimate.atStrongEdge ? estimate.weakest : estimate.strongest;
    if (otherEnd === null) {
      return translate(locale, 'playingLevel.rank.noClearLevel', {
        weakest: label(rankLabelOf(WEAKEST_INVERSE_RANK)),
        strongest: label(rankLabelOf(STRONGEST_INVERSE_RANK)),
      });
    }
    if (otherEnd === estimate.rank) return edge;
    return translate(locale, estimate.atStrongEdge ? 'playingLevel.rank.atLeast' : 'playingLevel.rank.atMost', {
      other: label(otherEnd),
      edge,
    });
  }
  const weak = estimate.weakest === null ? orWeaker(rankLabelOf(WEAKEST_INVERSE_RANK)) : label(estimate.weakest);
  const strong = estimate.strongest === null ? orStronger(rankLabelOf(STRONGEST_INVERSE_RANK)) : label(estimate.strongest);
  if (estimate.weakest === estimate.rank && estimate.strongest === estimate.rank) {
    return translate(locale, 'playingLevel.rank.about', { rank: label(estimate.rank) });
  }
  return translate(locale, 'playingLevel.rank.aboutRange', { rank: label(estimate.rank), weak, strong });
}

/**
 * Which moves to score: a player's own placements (passes say nothing about
 * level), spread evenly across the game when there are more than `max`, so a
 * long game costs no more than a short one.
 */
export function pickMovesForEstimate<T extends { isPass: boolean }>(moves: readonly T[], max: number): T[] {
  const placements = moves.filter((m) => !m.isPass);
  if (placements.length <= max) return placements;
  const picked: T[] = [];
  for (let i = 0; i < max; i++) picked.push(placements[Math.floor((i * placements.length) / max)]!);
  return picked;
}
