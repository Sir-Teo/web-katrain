/**
 * The questions asked before something in the Library is destroyed.
 *
 * These live outside the panel for the reason `libraryImportSummary` does:
 * the wording is the only warning, and a missing or vague one is invisible
 * until someone loses their games. Restore had no question at all -- choosing
 * a one-game backup turned eight items into one with no dialog and nothing to
 * undo it with -- while Clear, which destroys exactly as much, asked properly.
 * Both now read the same way, from here.
 */

import { translate, translatePlural } from '../i18n/translate';
import type { AppLocaleId } from '../types';

/** "1 library item" / "8 library items". */
export const libraryItemCountLabel = (count: number, locale: AppLocaleId = 'en'): string =>
  translatePlural(locale, 'library.itemCount', count, { count });

/** Clearing the Library: everything goes, and nothing arrives. */
export const describeLibraryClear = (count: number, locale: AppLocaleId = 'en'): string =>
  translate(locale, 'library.confirm.clear', { items: libraryItemCountLabel(count, locale) });

/**
 * Restoring a backup: it replaces the Library rather than merging into it,
 * which the name does not suggest, so the question names both numbers.
 */
export const describeLibraryReplacement = (current: number, incoming: number, locale: AppLocaleId = 'en'): string => {
  const items = libraryItemCountLabel(current, locale);
  return incoming === 0
    ? translate(locale, 'library.confirm.replaceWithEmpty', { items })
    : translatePlural(locale, 'library.confirm.replace', incoming, { items, count: incoming });
};
