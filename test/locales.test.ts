import { describe, expect, it } from 'vitest';
import {
  APP_LOCALE_OPTIONS,
  getAppLocaleHtmlLang,
  getAppLocaleOption,
  detectBrowserLocale,
  getAppLocaleShortLabel,
  isAppLocaleId,
} from '../src/utils/locales';

describe('app locales', () => {
  it('matches Kaya locale coverage with browser language metadata', () => {
    expect(APP_LOCALE_OPTIONS.map((locale) => locale.value)).toEqual([
      'en', 'zh', 'zh-TW', 'ko', 'ja', 'fr', 'de', 'es', 'it', 'uk', 'ru', 'pt', 'vi',
    ]);
    expect(getAppLocaleHtmlLang('zh')).toBe('zh-Hans');
    expect(getAppLocaleHtmlLang('zh-TW')).toBe('zh-Hant');
    expect(getAppLocaleHtmlLang('ja')).toBe('ja');
    expect(getAppLocaleShortLabel('de')).toBe('DE');
    expect(getAppLocaleOption('it').nativeLabel).toBe('Italiano');
    expect(getAppLocaleOption('pt').nativeLabel).toBe('Português');
    expect(getAppLocaleOption('vi').nativeLabel).toBe('Tiếng Việt');
  });

  it('validates persisted locale ids defensively', () => {
    expect(isAppLocaleId('en')).toBe(true);
    expect(isAppLocaleId('it')).toBe(true);
    expect(isAppLocaleId('pt')).toBe(true);
    expect(isAppLocaleId('nl')).toBe(false); // Dutch is not a supported locale
    expect(isAppLocaleId(null)).toBe(false);
    expect(getAppLocaleOption('en').nativeLabel).toBe('English');
  });

  it('opens a first visit in the browser language when it has a catalog', () => {
    expect(detectBrowserLocale(['zh-CN', 'en'])).toBe('zh');
    expect(detectBrowserLocale(['zh-SG'])).toBe('zh');
    expect(detectBrowserLocale(['zh-Hans-CN'])).toBe('zh');
    expect(detectBrowserLocale(['zh'])).toBe('zh');
    expect(detectBrowserLocale(['zh-TW'])).toBe('zh-TW');
    expect(detectBrowserLocale(['zh-HK'])).toBe('zh-TW');
    expect(detectBrowserLocale(['zh-Hant'])).toBe('zh-TW');
    expect(detectBrowserLocale(['ja-JP', 'en-US'])).toBe('ja');
    expect(detectBrowserLocale(['ko-KR'])).toBe('ko');
    expect(detectBrowserLocale(['ko_KR'])).toBe('ko');
  });

  it('stays in English for English first, for languages without a catalog, and for nothing at all', () => {
    expect(detectBrowserLocale(['en-US', 'ja'])).toBe('en');
    expect(detectBrowserLocale(['fr-FR', 'de-DE'])).toBe('en');
    // A language without a catalog is skipped, not a reason to stop looking.
    expect(detectBrowserLocale(['fr-FR', 'ko'])).toBe('ko');
    expect(detectBrowserLocale([])).toBe('en');
    expect(detectBrowserLocale(undefined)).toBe('en');
  });
});
