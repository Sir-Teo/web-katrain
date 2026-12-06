import type { GameNode, Player } from '../types';
import { DEFAULT_EVAL_THRESHOLDS, computeNodePointsLost, getEvaluationClass } from './nodeAnalysis';
import { en } from '../i18n/messages/en';

/**
 * Words for "how good was that move", in the vocabulary every chess and go
 * review site has taught people: Best, Good, Inaccuracy, Mistake, Blunder.
 *
 * Not a second grading system. The bands are read straight off the trainer
 * ladder (`trainerEvalThresholds`) the board dots and candidate colours
 * already use, counted from its forgiving end: the last rung is Best, the one
 * above it Good, then Inaccuracy, then Mistake, and everything beyond is a
 * Blunder. With KaTrain's default ladder (`DEFAULT_EVAL_THRESHOLDS`) that is
 * under half a point, under 1.5, under 3, under 6 and 6 or more -- the same
 * 3 and 6 the move tree already marks as mistake and blunder. Pass the
 * student-scaled ladder (`getEffectiveEvalThresholds`) and the words scale
 * with the player.
 */
export type MoveQualityBand = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

/** Mildest first, which is the order the summary counts read in. */
export const MOVE_QUALITY_BANDS: readonly MoveQualityBand[] = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];

export interface MoveQualityBandInfo {
  label: string;
  /** Plural, for counts: "3 mistakes". */
  plural: string;
  /**
   * The icon's silhouette. Every band has its own, so the icons stay apart for
   * anyone who cannot tell the colours apart -- red/green colour blindness
   * would otherwise fold Best and Blunder into one dot.
   */
  shape: 'star' | 'circle' | 'diamond' | 'triangle' | 'octagon';
  /** Fill, chosen for contrast against both the wood board and the panels. */
  color: string;
}

// The English words come from the catalog the guided review translates, so
// the two cannot drift apart.
export const MOVE_QUALITY_BAND_INFO: Record<MoveQualityBand, MoveQualityBandInfo> = {
  best: { label: en['moveQuality.label.best'], plural: en['moveQuality.heading.best'], shape: 'star', color: '#15803d' },
  good: { label: en['moveQuality.label.good'], plural: en['moveQuality.heading.good'], shape: 'circle', color: '#0e7490' },
  inaccuracy: { label: en['moveQuality.label.inaccuracy'], plural: en['moveQuality.heading.inaccuracy'], shape: 'diamond', color: '#a16207' },
  mistake: { label: en['moveQuality.label.mistake'], plural: en['moveQuality.heading.mistake'], shape: 'triangle', color: '#c2410c' },
  blunder: { label: en['moveQuality.label.blunder'], plural: en['moveQuality.heading.blunder'], shape: 'octagon', color: '#b91c1c' },
};

/** How far a band sits from Best: 0 for Best, 4 for Blunder. */
export function moveQualitySeverity(band: MoveQualityBand): number {
  return MOVE_QUALITY_BANDS.indexOf(band);
}

function safeLadder(thresholds: readonly number[] | null | undefined): readonly number[] {
  return thresholds && thresholds.length ? thresholds : DEFAULT_EVAL_THRESHOLDS;
}

/**
 * The lower bound of a band on this ladder, in points lost, or null for Best
 * (which starts at nothing) and for a ladder too short to have the band.
 */
export function moveQualityBandFloor(band: MoveQualityBand, thresholds: readonly number[]): number | null {
  const ladder = safeLadder(thresholds);
  const severity = moveQualitySeverity(band);
  if (severity === 0) return null;
  const index = ladder.length - 1 - severity;
  return index >= 0 ? ladder[index]! : null;
}

/**
 * The band for a move that gave up `pointsLost`.
 *
 * `isTopMove` wins outright: playing the engine's own first choice is the best
 * move by definition, and the score can still dip across it because the child
 * position was searched separately -- grading the engine's own move an
 * Inaccuracy for that noise would teach the wrong lesson.
 */
export function classifyMoveQuality(
  pointsLost: number | null | undefined,
  thresholds: readonly number[],
  options: { isTopMove?: boolean } = {}
): MoveQualityBand | null {
  if (options.isTopMove) return 'best';
  if (typeof pointsLost !== 'number' || !Number.isFinite(pointsLost)) return null;
  const ladder = safeLadder(thresholds);
  const cls = getEvaluationClass(Math.max(0, pointsLost), ladder, ladder.length);
  const severity = Math.min(MOVE_QUALITY_BANDS.length - 1, ladder.length - 1 - cls);
  return MOVE_QUALITY_BANDS[Math.max(0, severity)] ?? null;
}

function playedEngineTopMove(node: GameNode): boolean {
  const move = node.move;
  const candidates = node.parent?.analysis?.moves;
  if (!move || !candidates || candidates.length === 0) return false;
  const best = candidates.find((candidate) => candidate.order === 0) ?? candidates[0];
  return !!best && best.x === move.x && best.y === move.y;
}

/** The band of the move that reached `node`, or null when it was not analysed. */
export function classifyNodeMoveQuality(node: GameNode | null | undefined, thresholds: readonly number[]): MoveQualityBand | null {
  if (!node?.move || !node.parent) return null;
  return classifyMoveQuality(computeNodePointsLost(node), thresholds, { isTopMove: playedEngineTopMove(node) });
}

export type MoveQualityCounts = Record<MoveQualityBand, number> & { total: number };

export function emptyMoveQualityCounts(): MoveQualityCounts {
  return { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, total: 0 };
}

/**
 * Per-player band counts for the summary card.
 *
 * Takes report entries (anything with a player, points lost and top-move
 * flag) so it counts exactly the moves the report's accuracy figure was
 * computed from -- a count and a percentage side by side must not be about two
 * different sets of moves.
 */
export function countMoveQualityBands(
  entries: ReadonlyArray<{ player: Player; pointsLost: number; isTopMove?: boolean }>,
  thresholds: readonly number[]
): Record<Player, MoveQualityCounts> {
  const counts: Record<Player, MoveQualityCounts> = { black: emptyMoveQualityCounts(), white: emptyMoveQualityCounts() };
  for (const entry of entries) {
    const band = classifyMoveQuality(entry.pointsLost, thresholds, { isTopMove: entry.isTopMove });
    if (!band) continue;
    counts[entry.player][band] += 1;
    counts[entry.player].total += 1;
  }
  return counts;
}

/** "Mistake · lost 4.2 points", the accessible name of an icon in context. */
export function describeMoveQuality(band: MoveQualityBand, pointsLost?: number | null): string {
  const label = MOVE_QUALITY_BAND_INFO[band].label;
  if (typeof pointsLost !== 'number' || !Number.isFinite(pointsLost) || pointsLost < 0.05) return label;
  return `${label} · lost ${pointsLost.toFixed(1)} points`;
}
