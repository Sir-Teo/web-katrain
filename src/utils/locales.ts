import type { AppLocaleId } from '../types';
import { isTranslatedLocale, type TranslatedLocaleId } from '../i18n/translate';

type AppLocaleOption = {
  value: AppLocaleId;
  label: string;
  nativeLabel: string;
  htmlLang: string;
  shortLabel?: string; // Compact code shown in the switcher chip; defaults to value.toUpperCase().
};

export const APP_LOCALE_OPTIONS: AppLocaleOption[] = [
  { value: 'en', label: 'English', nativeLabel: 'English', htmlLang: 'en' },
  { value: 'zh', label: 'Chinese (Simplified)', nativeLabel: '简体中文', htmlLang: 'zh-Hans', shortLabel: '简' },
  { value: 'zh-TW', label: 'Chinese (Traditional)', nativeLabel: '繁體中文', htmlLang: 'zh-Hant', shortLabel: '繁' },
  { value: 'ko', label: 'Korean', nativeLabel: '한국어', htmlLang: 'ko' },
  { value: 'ja', label: 'Japanese', nativeLabel: '日本語', htmlLang: 'ja' },
  { value: 'fr', label: 'French', nativeLabel: 'Français', htmlLang: 'fr' },
  { value: 'de', label: 'German', nativeLabel: 'Deutsch', htmlLang: 'de' },
  { value: 'es', label: 'Spanish', nativeLabel: 'Español', htmlLang: 'es' },
  { value: 'it', label: 'Italian', nativeLabel: 'Italiano', htmlLang: 'it' },
  { value: 'uk', label: 'Ukrainian', nativeLabel: 'Українська', htmlLang: 'uk' },
  { value: 'ru', label: 'Russian', nativeLabel: 'Русский', htmlLang: 'ru' },
  { value: 'pt', label: 'Portuguese', nativeLabel: 'Português', htmlLang: 'pt' },
  { value: 'vi', label: 'Vietnamese', nativeLabel: 'Tiếng Việt', htmlLang: 'vi' },
];

const APP_LOCALE_IDS = new Set<AppLocaleId>(APP_LOCALE_OPTIONS.map((locale) => locale.value));

/**
 * What the language switchers offer: only languages the app can actually be
 * read in. The full list above stays the set a stored setting may hold, so a
 * choice made when the switcher offered thirteen languages (fr, de, ...)
 * still loads and is kept -- it renders in English, and comes back on its own
 * once that language has a catalog.
 */
export const SWITCHER_LOCALE_OPTIONS = APP_LOCALE_OPTIONS.filter(
  (locale): locale is AppLocaleOption & { value: TranslatedLocaleId } => isTranslatedLocale(locale.value)
);

export function isAppLocaleId(value: unknown): value is AppLocaleId {
  return typeof value === 'string' && APP_LOCALE_IDS.has(value as AppLocaleId);
}

export function getAppLocaleOption(value: AppLocaleId): AppLocaleOption {
  return APP_LOCALE_OPTIONS.find((locale) => locale.value === value) ?? APP_LOCALE_OPTIONS[0]!;
}

/**
 * The stored locale's option when it is one the app cannot render (no
 * catalog), so a switcher can say why the UI is in English; null otherwise,
 * including for a translated locale whose catalog is still on its way.
 */
export function getUntranslatedStoredLocale(value: AppLocaleId): AppLocaleOption | null {
  return isTranslatedLocale(value) ? null : getAppLocaleOption(value);
}

export function getAppLocaleHtmlLang(value: AppLocaleId): string {
  return getAppLocaleOption(value).htmlLang;
}

export function getAppLocaleShortLabel(value: AppLocaleId): string {
  const option = getAppLocaleOption(value);
  return option.shortLabel ?? option.value.toUpperCase();
}


/**
 * The language a first visit opens in: the first of the browser's preferred
 * languages that has a catalog, by its own tag -- Simplified Chinese for zh,
 * zh-CN, zh-SG and zh-Hans; Traditional for zh-TW, zh-HK, zh-MO and zh-Hant;
 * ja; ko -- and English otherwise. English listed ahead of the others wins,
 * and a browser asking only for a language with no catalog (fr, de, ...) gets
 * English, so the document is never marked as a language it is not written
 * in (WCAG 3.1.1).
 *
 * Only a first visit asks: a stored choice, even English, is the reader's.
 */
export function detectBrowserLocale(languages: readonly string[] | null | undefined): TranslatedLocaleId {
  for (const raw of languages ?? []) {
    if (typeof raw !== 'string') continue;
    const parts = raw.trim().toLowerCase().replace(/_/g, '-').split('-');
    const language = parts[0];
    if (language === 'en') return 'en';
    if (language === 'ja') return 'ja';
    if (language === 'ko') return 'ko';
    if (language === 'zh') {
      const rest = parts.slice(1);
      if (rest.includes('hant') || rest.some((part) => part === 'tw' || part === 'hk' || part === 'mo')) return 'zh-TW';
      return 'zh';
    }
  }
  return 'en';
}

/** `navigator.languages`, or `navigator.language`, or nothing outside a browser. */
export function readBrowserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) return navigator.languages;
  return navigator.language ? [navigator.language] : [];
}
