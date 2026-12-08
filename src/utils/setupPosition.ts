import { translate, translatePlural } from '../i18n/translate';
import type { AppLocaleId } from '../types';

/**
 * KaTrain's "Set up Position": the engine plays both sides to a chosen move
 * number, steering toward a chosen score, so study can start from a realistic
 * middlegame. These helpers keep the wording and the bounds in one place.
 */

type SetupPositionRequest = {
  untilMove: number;
  targetAdvantage: number;
};

const SETUP_POSITION_MIN_MOVE = 2;
const SETUP_POSITION_MAX_MOVE = 400;
const SETUP_POSITION_MAX_ADVANTAGE = 100;

export const clampSetupPositionMove = (value: number): number => {
  if (!Number.isFinite(value)) return SETUP_POSITION_MIN_MOVE;
  return Math.max(SETUP_POSITION_MIN_MOVE, Math.min(SETUP_POSITION_MAX_MOVE, Math.round(value)));
};

export const clampSetupPositionAdvantage = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-SETUP_POSITION_MAX_ADVANTAGE, Math.min(SETUP_POSITION_MAX_ADVANTAGE, value));
};

/** Plain-language echo of what the generator is about to make. */
export const setupPositionSummary = (values: SetupPositionRequest, locale: AppLocaleId = 'en'): string => {
  const points = Math.abs(values.targetAdvantage);
  const move = values.untilMove;
  if (points < 0.5) return translate(locale, 'setup.summary.even', { move });
  const rounded = Number.isInteger(points) ? points.toFixed(0) : points.toFixed(1);
  const base = values.targetAdvantage > 0 ? 'setup.summary.black' : 'setup.summary.white';
  return translatePlural(locale, base, Number(rounded), { points: rounded, move });
};

