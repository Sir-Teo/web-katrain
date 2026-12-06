import type { AppLocaleId, GameSettings } from '../types';
import { translate } from '../i18n/translate';
import { DEFAULT_EVAL_THRESHOLDS } from './nodeAnalysis';

/**
 * How strong the person reviewing is, so the app can judge their moves by a
 * yardstick that fits them.
 *
 * A points-lost ladder is absolute: the same 3 points are a mistake whoever
 * gives them away. That is right for the engine and wrong for a student -- a
 * 15 kyu loses three points on a third of their moves, so an absolute ladder
 * flags a third of the game and the handful of moves that actually decided it
 * drown in the rest. AI Sensei and the chess sites all grade relative to the
 * player for this reason.
 *
 * The level scales the app's existing thresholds rather than replacing them:
 * the trainer ladder in Settings stays the one place the bands are defined,
 * and the level only stretches it.
 */

export const STUDENT_LEVELS = [
  '20k', '19k', '18k', '17k', '16k', '15k', '14k', '13k', '12k', '11k',
  '10k', '9k', '8k', '7k', '6k', '5k', '4k', '3k', '2k', '1k',
  '1d', '2d', '3d', '4d', '5d',
] as const;

export type StudentLevel = (typeof STUDENT_LEVELS)[number];

/**
 * The level whose scale is exactly 1, i.e. the trainer ladder as configured.
 *
 * It is also the default, deliberately: the ladder's defaults are KaTrain's,
 * which suit an amateur dan, and every board dot, tree marker and drill in the
 * app was already judged by them. Defaulting to a kyu level would quietly
 * re-colour every existing user's board on upgrade. A newcomer meets the
 * picker on the guided review's summary card, the first place it matters.
 */
export const REFERENCE_STUDENT_LEVEL: StudentLevel = '1d';
export const DEFAULT_STUDENT_LEVEL: StudentLevel = REFERENCE_STUDENT_LEVEL;

/** How much more forgiving each rank below the reference is: 6% per rank. */
const SCALE_PER_RANK = 1.06;

export function isStudentLevel(value: unknown): value is StudentLevel {
  return typeof value === 'string' && (STUDENT_LEVELS as readonly string[]).includes(value);
}

/**
 * Ranks below the reference level: 20k is 20, 1k is 1, 1d is 0 and 5d is -4.
 * Kyu and dan meet without a gap, as they do on every server's ladder.
 */
export function studentLevelRanksBelowReference(level: StudentLevel): number {
  const amount = Number.parseInt(level, 10);
  return level.endsWith('k') ? amount : 1 - amount;
}

/**
 * The factor the points-lost thresholds are multiplied by for this level.
 *
 * Geometric rather than linear so that one rank means the same proportional
 * step anywhere on the ladder: 20k comes out at about 3.2 (a mistake is about
 * ten points, a blunder about twenty), 10k at 1.8, 1d at exactly 1 and 5d at
 * 0.8. An unknown level is the reference: a corrupt setting must not make the
 * app stricter or laxer than the ladder the user can see in Settings.
 */
export function studentLevelScale(level: unknown): number {
  if (!isStudentLevel(level)) return 1;
  return Math.pow(SCALE_PER_RANK, studentLevelRanksBelowReference(level));
}

/** "5 kyu" / "1 dan" in English; 5级 / 1段, 5급 / 1단 in a translated UI. */
export function formatStudentLevel(level: StudentLevel, locale: AppLocaleId = 'en'): string {
  const count = Number.parseInt(level, 10);
  return translate(locale, level.endsWith('k') ? 'level.kyu' : 'level.dan', { count });
}

export function scaleEvalThresholds(thresholds: readonly number[], level: unknown): number[] {
  const scale = studentLevelScale(level);
  return thresholds.map((value) => value * scale);
}

/**
 * One scaled ladder per (ladder, level) pair, so a component that reads it on
 * every render gets the same array back and its memo dependencies hold. The
 * ladder arrays are the settings' own, replaced (never mutated) on change.
 */
const scaledLadderCache = new WeakMap<readonly number[], Map<string, readonly number[]>>();

/**
 * The trainer ladder as it applies to this student.
 *
 * Every surface that turns points lost into "how bad was it" -- board dots,
 * candidate colours, the graph, the quality icons, the guided review -- reads
 * the ladder through here, so a level change re-grades them together and no
 * two of them can disagree about the same move.
 */
export function getEffectiveEvalThresholds(
  settings: Pick<GameSettings, 'trainerEvalThresholds'> & { studentLevel?: unknown }
): readonly number[] {
  const ladder: readonly number[] = settings.trainerEvalThresholds?.length
    ? settings.trainerEvalThresholds
    : DEFAULT_EVAL_THRESHOLDS;
  const level = isStudentLevel(settings.studentLevel) ? settings.studentLevel : DEFAULT_STUDENT_LEVEL;
  if (studentLevelScale(level) === 1) return ladder;
  let byLevel = scaledLadderCache.get(ladder);
  if (!byLevel) {
    byLevel = new Map();
    scaledLadderCache.set(ladder, byLevel);
  }
  let scaled = byLevel.get(level);
  if (!scaled) {
    scaled = scaleEvalThresholds(ladder, level);
    byLevel.set(level, scaled);
  }
  return scaled;
}

/** The mistake threshold (navigation, tree markers, drills) for this student. */
export function getEffectiveMistakeThreshold(
  settings: Pick<GameSettings, 'mistakeThreshold'> & { studentLevel?: unknown }
): number {
  const base = typeof settings.mistakeThreshold === 'number' && Number.isFinite(settings.mistakeThreshold)
    ? settings.mistakeThreshold
    : 3;
  return base * studentLevelScale(settings.studentLevel);
}

/**
 * A rung of a ladder as people read it. A scaled ladder is fractional (a 15k
 * "mistake" starts at 7.188... points); a legend that printed that would be
 * claiming a precision the engine's estimate does not have.
 */
export function formatEvalThreshold(value: number): string {
  return String(Number(value.toFixed(1)));
}
