import type { AppLocaleId } from '../types';
import { en, type Catalog, type MessageKey } from './messages/en';

export type { Catalog, MessageKey };

/** The locales that have a catalog. Every other stored locale renders in English. */
export type TranslatedLocaleId = Extract<AppLocaleId, 'en' | 'zh' | 'zh-TW' | 'ja' | 'ko'>;

type CatalogModule = { default: Catalog };

/**
 * One dynamic import per language, so a reader of one does not download the
 * other three. English is the source text and ships in the main chunk; until
 * a catalog arrives the UI stays in English, and `resolveRenderedLocale` says
 * so, so `<html lang>` never claims a language that is not on screen.
 */
const CATALOG_LOADERS: Record<Exclude<TranslatedLocaleId, 'en'>, () => Promise<CatalogModule>> = {
  zh: () => import('./messages/zh'),
  'zh-TW': () => import('./messages/zh-TW'),
  ja: () => import('./messages/ja'),
  ko: () => import('./messages/ko'),
};

export const TRANSLATED_LOCALE_IDS: readonly TranslatedLocaleId[] = [
  'en',
  ...(Object.keys(CATALOG_LOADERS) as Array<Exclude<TranslatedLocaleId, 'en'>>),
];

export function isTranslatedLocale(value: unknown): value is TranslatedLocaleId {
  return typeof value === 'string' && (TRANSLATED_LOCALE_IDS as readonly string[]).includes(value);
}

const loadedCatalogs = new Map<TranslatedLocaleId, Catalog>([['en', en]]);
const pendingCatalogs = new Map<TranslatedLocaleId, Promise<boolean>>();
const catalogListeners = new Set<() => void>();
let catalogVersion = 0;

/** Bumped whenever a catalog arrives; a React subscription re-renders on it. */
export function getCatalogVersion(): number {
  return catalogVersion;
}

export function subscribeToCatalogs(listener: () => void): () => void {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

export function isLocaleCatalogLoaded(locale: AppLocaleId): boolean {
  return isTranslatedLocale(locale) && loadedCatalogs.has(locale);
}

/**
 * Fetches a locale's catalog once. Resolves true when it is ready to render,
 * false for a locale without one or a fetch that failed. A failure is not
 * remembered: offline without the chunk cached, the next attempt (the next
 * pick in the switcher, the next load) tries again rather than leaving the
 * reader in English for the rest of the session.
 */
export function loadLocaleCatalog(locale: AppLocaleId): Promise<boolean> {
  if (!isTranslatedLocale(locale)) return Promise.resolve(false);
  if (loadedCatalogs.has(locale)) return Promise.resolve(true);
  const pending = pendingCatalogs.get(locale);
  if (pending) return pending;
  const loader = CATALOG_LOADERS[locale as Exclude<TranslatedLocaleId, 'en'>];
  const request = loader()
    .then((module) => {
      loadedCatalogs.set(locale, module.default);
      catalogVersion += 1;
      for (const listener of [...catalogListeners]) listener();
      return true;
    })
    .catch((error: unknown) => {
      console.warn(`Could not load the ${locale} translation; showing English.`, error);
      return false;
    })
    .finally(() => {
      pendingCatalogs.delete(locale);
    });
  pendingCatalogs.set(locale, request);
  return request;
}

/**
 * The language the UI is actually in for a stored choice: the choice itself
 * once its catalog is loaded, English otherwise -- for a locale with no
 * catalog at all (fr, de, ...) and for one still on its way.
 */
export function resolveRenderedLocale(stored: AppLocaleId): TranslatedLocaleId {
  return isTranslatedLocale(stored) && loadedCatalogs.has(stored) ? stored : 'en';
}

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Placeholders<Rest>
  : never;

/** The values a message needs, named by the placeholders in its English text. */
export type MessageParams<K extends MessageKey> = Record<Placeholders<(typeof en)[K]>, string | number>;

/** No argument for a message without placeholders; exactly its params for one with them. */
export type MessageArgs<K extends MessageKey> = [Placeholders<(typeof en)[K]>] extends [never]
  ? []
  : [params: MessageParams<K>];

/** Keys whose text has no placeholders: what a table of labels can hold. */
export type PlainMessageKey = {
  [K in MessageKey]: [Placeholders<(typeof en)[K]>] extends [never] ? K : never;
}[MessageKey];

/** `review.momentCount` for the pair `review.momentCount.one` / `.other`. */
export type PluralBase = { [K in MessageKey]: K extends `${infer Base}.other` ? Base : never }[MessageKey];
type PluralOtherKey<B extends PluralBase> = Extract<`${B}.other`, MessageKey>;

const PLACEHOLDER = /\{(\w+)\}/g;

/** Every `{name}` in a message, in order of first appearance. */
export function messagePlaceholders(message: string): string[] {
  return [...new Set([...message.matchAll(PLACEHOLDER)].map((match) => match[1]!))];
}

function interpolate(message: string, params: Record<string, string | number> | undefined): string {
  if (!params) return message;
  // An unfilled placeholder is left showing rather than blanked: a missing
  // value should be visible in review, not silently become an empty gap.
  return message.replace(PLACEHOLDER, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

function catalogFor(locale: AppLocaleId): Catalog | undefined {
  const rendered = resolveRenderedLocale(locale);
  return rendered === 'en' ? undefined : loadedCatalogs.get(rendered);
}

/**
 * A message in `locale`, falling back to English one key at a time: a
 * catalog missing a key, or a locale with no catalog loaded, shows that key's
 * English text and nothing else changes.
 */
export function translate<K extends MessageKey>(locale: AppLocaleId, key: K, ...args: MessageArgs<K>): string {
  const params = (args as unknown[])[0] as Record<string, string | number> | undefined;
  return interpolate(catalogFor(locale)?.[key] ?? en[key], params);
}

const pluralRulesCache = new Map<string, Intl.PluralRules | null>();

function pluralCategory(locale: TranslatedLocaleId, count: number): Intl.LDMLPluralRule {
  let rules = pluralRulesCache.get(locale);
  if (rules === undefined) {
    rules = typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function' ? new Intl.PluralRules(locale) : null;
    pluralRulesCache.set(locale, rules);
  }
  if (rules) return rules.select(count);
  return count === 1 ? 'one' : 'other';
}

/**
 * The form of `base` that `count` takes. When the locale's catalog has no
 * form for it, the English pair is used with English rules -- falling back to
 * an English `.other` under Chinese rules would print "1 key moments".
 */
export function translatePlural<B extends PluralBase>(
  locale: AppLocaleId,
  base: B,
  count: number,
  ...args: MessageArgs<PluralOtherKey<B>>
): string {
  const params = (args as unknown[])[0] as Record<string, string | number> | undefined;
  const rendered = resolveRenderedLocale(locale);
  const catalog = catalogFor(locale) as Record<string, string | undefined> | undefined;
  if (catalog) {
    const message = catalog[`${base}.${pluralCategory(rendered, count)}`] ?? catalog[`${base}.other`];
    if (message !== undefined) return interpolate(message, params);
  }
  const english = en as Record<string, string | undefined>;
  return interpolate(english[`${base}.${pluralCategory('en', count)}`] ?? english[`${base}.other`]!, params);
}

/** Languages written without spaces between sentences. */
const UNSPACED_LOCALES: ReadonlySet<TranslatedLocaleId> = new Set(['zh', 'zh-TW', 'ja']);

/**
 * What goes between two sentences: a space in English and Korean, nothing in
 * Chinese and Japanese, whose full stop already carries the gap.
 */
export function sentenceGap(locale: AppLocaleId): string {
  return UNSPACED_LOCALES.has(resolveRenderedLocale(locale)) ? '' : ' ';
}

/** Sentences as one paragraph. Empty parts are dropped, so optional sentences can be passed as null. */
export function joinSentences(locale: AppLocaleId, parts: ReadonlyArray<string | null | undefined | false>): string {
  return parts.filter((part): part is string => !!part).join(sentenceGap(locale));
}

/**
 * "41, 43 and 45" in English as the app has always written it (no serial
 * comma), and the locale's own conjunction list elsewhere.
 */
export function formatList(locale: AppLocaleId, items: readonly string[]): string {
  const rendered = resolveRenderedLocale(locale);
  if (rendered === 'en' || typeof Intl === 'undefined' || typeof Intl.ListFormat !== 'function') {
    if (items.length <= 1) return items[0] ?? '';
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  }
  return new Intl.ListFormat(rendered, { style: 'long', type: 'conjunction' }).format(items);
}

/** A translator bound to one locale, as `useT` hands it to components. */
export interface Translator {
  <K extends MessageKey>(key: K, ...args: MessageArgs<K>): string;
  plural<B extends PluralBase>(base: B, count: number, ...args: MessageArgs<PluralOtherKey<B>>): string;
  sentences(...parts: Array<string | null | undefined | false>): string;
  list(items: readonly string[]): string;
  /** For sentences that are separate elements rather than one string. */
  readonly sentenceGap: string;
  /** The language actually rendered: English until the catalog is loaded. */
  readonly locale: TranslatedLocaleId;
}

export function createTranslator(locale: TranslatedLocaleId): Translator {
  const t = <K extends MessageKey>(key: K, ...args: MessageArgs<K>) => translate(locale, key, ...args);
  return Object.assign(t, {
    plural: <B extends PluralBase>(base: B, count: number, ...args: MessageArgs<PluralOtherKey<B>>) =>
      translatePlural(locale, base, count, ...args),
    sentences: (...parts: Array<string | null | undefined | false>) => joinSentences(locale, parts),
    list: (items: readonly string[]) => formatList(locale, items),
    sentenceGap: sentenceGap(locale),
    locale,
  });
}
