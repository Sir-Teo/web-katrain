/**
 * Which mistakes suit the student's level.
 *
 * Points lost say how much a move cost, not whether the student is ready to
 * learn from it: a loss only a professional would see teaches a 10 kyu little,
 * while one a slightly stronger player avoids is the next thing to learn.
 * KataGo's human network can tell the two apart. It predicts how often a
 * player of a given rank picks a move, so asking it about the student's rank
 * and a clearly stronger one shows whether the mistake is one that
 * improving gets rid of. KataGo's own notes suggest weighting a review this
 * way (docs/Analysis_Engine.md, "human SL analysis").
 *
 * The network was trained on real players' games, so its figures are how often
 * such players play a move, not a judgement of the move.
 */
import type { StudentLevel } from './studentLevel';
import { rankLabelOf, rankProfileFor } from './rankEstimate';

/**
 * How much stronger the player the student is compared with is. KataGo's notes
 * float four ranks, but the network tells ranks that close apart too little to
 * reorder anything: over 40 mistakes of 3 points or more from amateur games,
 * the weight below passed 1.25 for 15% of them at four ranks, 38% at eight and
 * 55% at twelve.
 */
const RANKS_STRONGER = 8;

/** How often a player plays a move, 0..1, at the student's level and at the stronger one. */
export interface LevelChance {
  own: number;
  stronger: number;
}

/** Chances for the moves played, by node id, and the level they were asked for. */
export interface LevelChances {
  level: StudentLevel;
  byNode: Readonly<Record<string, LevelChance>>;
}

/** 9d = 1 ... 1d = 9, 1k = 10 ... 20k = 29, as rankEstimate counts. */
function inverseRankOf(level: StudentLevel): number {
  const amount = Number.parseInt(level, 10);
  return level.endsWith('k') ? 9 + amount : 10 - amount;
}

/** The two human profiles to ask: the student's own rank, then the stronger one. */
export function levelProfiles(level: StudentLevel): [own: string, stronger: string] {
  const own = inverseRankOf(level);
  return [rankProfileFor(own), rankProfileFor(own - RANKS_STRONGER)];
}

/** The stronger rank as the catalogs take it, e.g. `{ count: 2, unit: 'kyu' }` for a 10 kyu. */
export function strongerRank(level: StudentLevel): { count: number; unit: 'kyu' | 'dan' } {
  const label = rankLabelOf(inverseRankOf(level) - RANKS_STRONGER);
  return { count: Number.parseInt(label, 10), unit: label.endsWith('k') ? 'kyu' : 'dan' };
}

/**
 * Added to both chances before they are compared. Two moves nobody plays
 * (0.01% against 0.001%) would otherwise look like the clearest lesson of the
 * game, when the difference is only the network's noise.
 */
const CHANCE_FLOOR = 0.02;
const MAX_WEIGHT = 2;

/**
 * What a mistake's importance is multiplied by: above 1 when the stronger
 * player makes it less often, below 1 when they make it as readily or more.
 * Bounded so the level can reorder moments of similar cost but never put a
 * slip above the move that lost the game.
 */
export function levelWeight(chance: LevelChance): number {
  const ratio = (chance.own + CHANCE_FLOOR) / (chance.stronger + CHANCE_FLOOR);
  if (!Number.isFinite(ratio)) return 1;
  return Math.max(1 / MAX_WEIGHT, Math.min(MAX_WEIGHT, ratio));
}
