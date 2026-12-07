import type { GameNode } from '../types';

export const DEFAULT_EVAL_THRESHOLDS = [12, 6, 3, 1.5, 0.5, 0] as const;

/** Whether the move into `node` was the engine's first choice in the position before it. */
export function playedEngineTopMove(node: GameNode): boolean {
  const move = node.move;
  const candidates = node.parent?.analysis?.moves;
  if (!move || !candidates || candidates.length === 0) return false;
  const best = candidates.find((candidate) => candidate.order === 0) ?? candidates[0];
  return !!best && best.x === move.x && best.y === move.y;
}

/**
 * What the move into `node` cost its player, from the score before and after
 * it (KaTrain's measure); positive is a loss, negative a gain. Null unless
 * both positions were analysed.
 *
 * The engine's own first choice loses nothing. The two positions are searched
 * apart, so the score can still dip across that move -- by several points when
 * a shallow search of the position before it was optimistic -- and the loss
 * then belongs to an earlier move or to the search, not to this one. A gain
 * across it is kept.
 */
export function computeNodeScoreLoss(node: GameNode): number | null {
  const move = node.move;
  const parent = node.parent;
  if (!move || !parent) return null;
  const parentScore = parent.analysis?.rootScoreLead;
  const childScore = node.analysis?.rootScoreLead;
  if (typeof parentScore !== 'number' || !Number.isFinite(parentScore) || typeof childScore !== 'number' || !Number.isFinite(childScore)) {
    return null;
  }
  const sign = move.player === 'black' ? 1 : -1;
  const loss = sign * (parentScore - childScore);
  return loss > 0 && playedEngineTopMove(node) ? 0 : loss;
}

/**
 * What the move into `node` cost its player: the score change across it
 * (`computeNodeScoreLoss`), else the parent search's own estimate for that
 * candidate when the position after it has not been analysed.
 */
export function computeNodePointsLost(node: GameNode): number | null {
  const move = node.move;
  const parent = node.parent;
  if (!move || !parent) return null;

  const scoreLoss = computeNodeScoreLoss(node);
  if (scoreLoss !== null) return scoreLoss;

  const candidate = parent.analysis?.moves.find((m) => m.x === move.x && m.y === move.y);
  return typeof candidate?.pointsLost === 'number' && Number.isFinite(candidate.pointsLost) ? candidate.pointsLost : null;
}

export function getEvaluationClass(
  pointsLost: number,
  thresholds: readonly number[] = DEFAULT_EVAL_THRESHOLDS,
  colorsLen: number = DEFAULT_EVAL_THRESHOLDS.length
): number {
  const safeThresholds = thresholds.length ? thresholds : DEFAULT_EVAL_THRESHOLDS;
  const loss = Number.isFinite(pointsLost) ? pointsLost : 0;
  let i = 0;
  while (i < safeThresholds.length - 1 && loss < safeThresholds[i]!) i++;
  return Math.max(0, Math.min(i, colorsLen - 1));
}
