import { translate, translatePlural } from '../i18n/translate';
import type { AppLocaleId, GameNode } from '../types';

/**
 * How many moves have been inserted since insert mode opened.
 *
 * Walks up from the current node to the anchor rather than tracking a counter,
 * so undoing back past an inserted move is reflected without anything having to
 * remember it happened.
 */
export function countInsertedMoves(current: GameNode | null, anchorId: string | null): number {
  if (!current || !anchorId) return 0;
  let count = 0;
  let node: GameNode | null = current;
  while (node && node.id !== anchorId) {
    if (node.move) count += 1;
    node = node.parent ?? null;
  }
  // The anchor was not on this path -- the reader navigated out of the insert.
  return node ? count : 0;
}

export interface InsertProgress {
  /** Short enough for the chip in the top bar. */
  label: string;
  /** True when exiting now would leave the continuation behind. */
  warn: boolean;
  /** The whole story, for the chip's tooltip and its accessible name. */
  title: string;
}

/**
 * What the Insert chip should say while the reader is part-way through.
 *
 * Exiting insert mode copies the rest of the game onto the new branch, and each
 * copied move keeps its own colour, so an *odd* number of inserted moves puts
 * the continuation on the other side and none of it can follow. The store
 * reports that afterwards; this is the same fact offered while there is still
 * something the reader can do about it, which is one more move.
 */
export function describeInsertProgress(count: number, locale: AppLocaleId = 'en'): InsertProgress {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (safe === 0) {
    return { label: translate(locale, 'insert.chip'), warn: false, title: translate(locale, 'insert.title.none') };
  }
  const label = translate(locale, 'insert.chipCount', { count: safe });
  if (safe % 2 === 1) {
    return { label, warn: true, title: translatePlural(locale, 'insert.title.odd', safe, { count: safe }) };
  }
  return { label, warn: false, title: translate(locale, 'insert.title.even', { count: safe }) };
}
