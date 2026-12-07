import type { CandidateMove, GameNode, Player } from '../types';
import { classifyMoveQuality, moveQualityBandFloor } from './moveQuality';
import { en } from '../i18n/messages/en';
import { translate } from '../i18n/translate';
import type { AppLocaleId } from '../types';

/**
 * Two labels a move can carry beside its band, for what the band alone does
 * not say:
 *
 * - **Only move**: the player found the one move that held. They played the
 *   engine's choice (or a move in the Best band), and every other move the
 *   search looked at, at least two of them, gave up at least the level's
 *   Mistake floor. One alternative is not enough: a shallow search often
 *   tries a single other move, once. A Best that any move would have earned
 *   and a Best that took finding read the same without the label.
 * - **Miss**: the opponent's move just before was at least a Mistake, and
 *   this reply gave half or more of that back (and at least an Inaccuracy's
 *   worth): the chance to punish it went by. The points count against the
 *   reply as usual; the label says what they were.
 *
 * Both thresholds come from the student-scaled ladder
 * (`getEffectiveEvalThresholds`), so they move with the level the way the
 * bands do: the Mistake floor is 3 points at 1 dan and about 9.6 at 20 kyu.
 */
export type MoveLabel = 'onlyMove' | 'miss';

export const MOVE_LABELS: readonly MoveLabel[] = ['onlyMove', 'miss'];

/**
 * How a label is drawn, in the move-quality icons' terms (MoveQualityIcon):
 * a silhouette of its own and a fill that reads on the board and the panels.
 */
export const MOVE_LABEL_INFO: Record<MoveLabel, { label: string; plural: string; shape: 'square' | 'shield'; color: string }> = {
  onlyMove: { label: en['moveLabel.label.onlyMove'], plural: en['moveLabel.heading.onlyMove'], shape: 'square', color: '#6d28d9' },
  miss: { label: en['moveLabel.label.miss'], plural: en['moveLabel.heading.miss'], shape: 'shield', color: '#be185d' },
};

/** What a label means at this level, for a tooltip or the report's help. */
export function describeMoveLabel(label: MoveLabel, thresholds: readonly number[], locale: AppLocaleId = 'en'): string {
  if (label === 'miss') return translate(locale, 'moveLabel.help.miss');
  const gap = moveLabelGap(thresholds);
  return translate(locale, 'moveLabel.help.onlyMove', { points: Number.isInteger(gap) ? String(gap) : gap.toFixed(1) });
}

/** Other moves the search must have tried before a move can be the only one. */
const MIN_ALTERNATIVES = 2;

/** Used when a ladder is too short to have a Mistake rung: KaTrain's default floor. */
const FALLBACK_GAP = 3;

/** Points every alternative must lose for Only move, and the opponent's loss that makes a Miss possible. */
export function moveLabelGap(thresholds: readonly number[]): number {
  return moveQualityBandFloor('mistake', thresholds) ?? FALLBACK_GAP;
}

interface LabelEntry {
  node: GameNode;
  moveNumber: number;
  player: Player;
  pointsLost: number;
  isTopMove?: boolean;
}

/** How much worse than the engine's first choice a candidate is, in points. */
function lossBehindTop(candidate: CandidateMove, top: CandidateMove): number | null {
  if (typeof candidate.relativePointsLost === 'number' && Number.isFinite(candidate.relativePointsLost)) {
    return candidate.relativePointsLost;
  }
  if (!Number.isFinite(candidate.pointsLost) || !Number.isFinite(top.pointsLost)) return null;
  return candidate.pointsLost - top.pointsLost;
}

/** True when the move played was the one move in its position that did not lose `gap` or more. */
export function isOnlyMove(entry: LabelEntry, thresholds: readonly number[]): boolean {
  const move = entry.node.move;
  const candidates = entry.node.parent?.analysis?.moves;
  if (!move || move.x < 0 || move.y < 0 || !candidates || candidates.length < 2) return false;
  if (classifyMoveQuality(entry.pointsLost, thresholds, { isTopMove: entry.isTopMove }) !== 'best') return false;
  const top = candidates.find((candidate) => candidate.order === 0) ?? candidates[0]!;
  const alternatives = candidates.filter((candidate) =>
    !(candidate.x === move.x && candidate.y === move.y) && candidate.visits > 0);
  if (alternatives.length < MIN_ALTERNATIVES) return false;
  const gap = moveLabelGap(thresholds);
  return alternatives.every((candidate) => {
    const loss = lossBehindTop(candidate, top);
    return loss !== null && loss >= gap;
  });
}

/** True when `entry` let the opponent's mistake in `previous` go unpunished. */
export function isMiss(entry: LabelEntry, previous: LabelEntry | undefined, thresholds: readonly number[]): boolean {
  if (!previous || previous.player === entry.player || previous.moveNumber !== entry.moveNumber - 1) return false;
  if (entry.node.parent !== previous.node) return false;
  const gap = moveLabelGap(thresholds);
  if (previous.pointsLost < gap) return false;
  const inaccuracy = moveQualityBandFloor('inaccuracy', thresholds) ?? gap / 2;
  return entry.pointsLost >= Math.max(inaccuracy, previous.pointsLost / 2);
}

/**
 * The label for each entry that earns one, by node id. `entries` are a line's
 * report entries in move order.
 */
export function labelMoves(entries: readonly LabelEntry[], thresholds: readonly number[]): Map<string, MoveLabel> {
  const labels = new Map<string, MoveLabel>();
  entries.forEach((entry, index) => {
    if (isMiss(entry, entries[index - 1], thresholds)) labels.set(entry.node.id, 'miss');
    else if (isOnlyMove(entry, thresholds)) labels.set(entry.node.id, 'onlyMove');
  });
  return labels;
}
