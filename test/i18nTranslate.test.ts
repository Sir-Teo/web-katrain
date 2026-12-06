import { describe, expect, it } from 'vitest';
import {
  createTranslator,
  formatList,
  isLocaleCatalogLoaded,
  joinSentences,
  loadLocaleCatalog,
  resolveRenderedLocale,
  TRANSLATED_LOCALE_IDS,
  translate,
  translatePlural,
} from '../src/i18n/translate';
import zh from '../src/i18n/messages/zh';
import { formatStudentLevel } from '../src/utils/studentLevel';

/**
 * Catalogs load once per module, so the order here matters: the first test
 * sees Chinese before its catalog has arrived, the rest after.
 */
describe('translate', () => {
  it('shows English for a locale whose catalog has not arrived, and says so', () => {
    expect(isLocaleCatalogLoaded('zh')).toBe(false);
    expect(resolveRenderedLocale('zh')).toBe('en');
    expect(translate('zh', 'review.title')).toBe('Game review');
  });

  it('switches to the catalog once it has loaded', async () => {
    await expect(loadLocaleCatalog('zh')).resolves.toBe(true);
    expect(resolveRenderedLocale('zh')).toBe('zh');
    expect(translate('zh', 'review.title')).toBe(zh['review.title']);
  });

  it('fills placeholders, and leaves an unfilled one showing', () => {
    expect(translate('en', 'review.moveNumber', { number: 12 })).toBe('Move 12');
    expect(translate('zh', 'review.moveNumber', { number: 12 })).toBe('第 12 手');
    expect(translate('en', 'home.hint.quickNewGame', { size: 13 })).toBe('13×13 defaults');
    // A missing value is a bug to see, not a gap to hide.
    expect(translate('en', 'review.moveNumber', {} as { number: number })).toBe('Move {number}');
  });

  it('falls back to English one key at a time', () => {
    // The untranslated-language note is never rendered in Chinese (Chinese
    // has a catalog, so it is never the language that fell back), and the
    // Chinese catalog leaves it out.
    expect(zh['language.untranslated']).toBeUndefined();
    expect(translate('zh', 'language.untranslated', { name: 'French' })).toBe(
      'French has no translation yet, so the app is shown in English.'
    );
    // Its neighbours are still Chinese.
    expect(translate('zh', 'language.heading')).toBe('语言');
  });

  it('renders a locale with no catalog in English, without trying to fetch one', async () => {
    expect(TRANSLATED_LOCALE_IDS).not.toContain('fr');
    await expect(loadLocaleCatalog('fr')).resolves.toBe(false);
    expect(resolveRenderedLocale('fr')).toBe('en');
    expect(translate('fr', 'firstRun.skip')).toBe('Skip');
    expect(formatStudentLevel('5k', 'fr')).toBe('5 kyu');
  });

  it('picks plural forms by the language’s own rules', () => {
    expect(translatePlural('en', 'review.momentCount', 1, { count: 1 })).toBe('1 key moment');
    expect(translatePlural('en', 'review.momentCount', 3, { count: 3 })).toBe('3 key moments');
    // Chinese has one form, and never falls through to the English singular.
    expect(translatePlural('zh', 'review.momentCount', 1, { count: 1 })).toBe('1 个关键时刻');
    // Not loaded yet: English text with English rules, not "1 key moments".
    expect(translatePlural('ko', 'review.momentCount', 1, { count: 1 })).toBe('1 key moment');
  });

  it('writes ranks in each language’s own words', async () => {
    await Promise.all([loadLocaleCatalog('zh-TW'), loadLocaleCatalog('ja'), loadLocaleCatalog('ko')]);
    expect(formatStudentLevel('5k')).toBe('5 kyu');
    expect(formatStudentLevel('5k', 'zh')).toBe('5级');
    expect(formatStudentLevel('1d', 'zh')).toBe('1段');
    expect(formatStudentLevel('5k', 'zh-TW')).toBe('5級');
    expect(formatStudentLevel('5k', 'ja')).toBe('5級');
    expect(formatStudentLevel('1d', 'ja')).toBe('1段');
    expect(formatStudentLevel('5k', 'ko')).toBe('5급');
    expect(formatStudentLevel('1d', 'ko')).toBe('1단');
  });

  it('joins sentences and lists the way each language writes them', () => {
    expect(joinSentences('en', ['One.', null, 'Two.'])).toBe('One. Two.');
    expect(joinSentences('ko', ['하나.', '둘.'])).toBe('하나. 둘.');
    expect(joinSentences('ja', ['一。', '二。'])).toBe('一。二。');
    // English keeps the app's own list style, without a serial comma.
    expect(formatList('en', ['41', '43', '45'])).toBe('41, 43 and 45');
    expect(formatList('en', ['41'])).toBe('41');
    expect(formatList('ja', ['41', '43', '45'])).toBe('41、43、45');
  });

  it('binds a translator to one locale for components', () => {
    const t = createTranslator('ja');
    expect(t.locale).toBe('ja');
    expect(t('firstRun.skip')).toBe('スキップ');
    expect(t.plural('library.moveCount', 1, { count: 1 })).toBe('1 手');
    expect(t.sentenceGap).toBe('');
    expect(createTranslator('en').sentenceGap).toBe(' ');
  });
});
