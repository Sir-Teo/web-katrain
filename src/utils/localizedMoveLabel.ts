import { formatBoardMoveLabel } from '../lib/gtp';
import { translate } from '../i18n/translate';
import type { AppLocaleId, Move } from '../types';

/**
 * A move as the board names it (Q16), with a pass in the reader's language:
 * formatBoardMoveLabel writes the English "Pass" for it.
 */
export function formatLocalizedMoveLabel(
  move: Pick<Move, 'x' | 'y'>,
  boardSize?: number,
  locale: AppLocaleId = 'en'
): string {
  return move.x < 0 || move.y < 0 ? translate(locale, 'nav.pass') : formatBoardMoveLabel(move, boardSize);
}
