import type { AppLocaleId, BoardSize } from '../types';
import { translate, translatePlural } from '../i18n/translate';

/**
 * What the control is about to do, in the words of what it will produce.
 *
 * It named the board size and stopped there, so a saved handicap default put
 * stones on the board that nothing had mentioned -- "uses your saved defaults"
 * is true and tells the reader nothing about what those are.
 */
export function getQuickNewGameWarning(boardSize: BoardSize, handicap = 0, locale: AppLocaleId = 'en'): string {
  const stones = Number.isFinite(handicap) ? Math.max(0, Math.floor(handicap)) : 0;
  const setup = stones > 0
    ? translatePlural(locale, 'quickNewGame.handicap', stones, { size: boardSize, count: stones })
    : `${boardSize}×${boardSize}`;
  return translate(locale, 'quickNewGame.warning', { setup });
}
