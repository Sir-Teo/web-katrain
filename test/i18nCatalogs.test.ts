import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en, type Catalog } from '../src/i18n/messages/en';
import zh from '../src/i18n/messages/zh';
import zhTW from '../src/i18n/messages/zh-TW';
import ja from '../src/i18n/messages/ja';
import ko from '../src/i18n/messages/ko';
import { messagePlaceholders, TRANSLATED_LOCALE_IDS } from '../src/i18n/translate';

const CATALOGS: Record<string, Catalog> = { zh, 'zh-TW': zhTW, ja, ko };
const english = en as Record<string, string>;

/**
 * Keys a translation may leave to English: the singular of a plural pair
 * (Chinese, Japanese and Korean only ever ask for `.other`), and the notes
 * about a stored language with no catalog, which only ever render while the
 * app is falling back to English.
 */
const MAY_STAY_ENGLISH = (key: string) =>
  key.endsWith('.one') || key === 'language.untranslated' || key === 'language.untranslatedShort';

const sorted = (values: string[]) => [...values].sort();

describe('translation catalogs', () => {
  it('has a catalog file for every translated locale, and no stray ones', () => {
    const files = readdirSync('src/i18n/messages').map((file) => file.replace(/\.ts$/, ''));
    expect(sorted(files)).toEqual(sorted(['en', ...Object.keys(CATALOGS)]));
    expect(sorted([...TRANSLATED_LOCALE_IDS])).toEqual(sorted(['en', ...Object.keys(CATALOGS)]));
  });

  it.each(Object.entries(CATALOGS))('%s uses only keys that exist in English', (_, catalog) => {
    const unknown = Object.keys(catalog).filter((key) => !(key in english));
    expect(unknown).toEqual([]);
  });

  it.each(Object.entries(CATALOGS))('%s uses exactly the placeholders of each English string', (_, catalog) => {
    const mismatches = Object.entries(catalog).flatMap(([key, message]) => {
      const expected = sorted(messagePlaceholders(english[key] ?? ''));
      const actual = sorted(messagePlaceholders(message ?? ''));
      return JSON.stringify(expected) === JSON.stringify(actual) ? [] : [`${key}: ${actual.join(',')} vs ${expected.join(',')}`];
    });
    expect(mismatches).toEqual([]);
  });

  it.each(Object.entries(CATALOGS))('%s translates every string on the covered surfaces', (_, catalog) => {
    // Partial catalogs are allowed by design, but these four are meant to
    // cover their surfaces whole: a key forgotten here would show one English
    // phrase in the middle of a translated screen.
    const missing = Object.keys(english).filter((key) => !MAY_STAY_ENGLISH(key) && !(key in catalog));
    expect(missing).toEqual([]);
  });

  it.each(Object.entries(CATALOGS))('%s has no empty or untrimmed strings', (_, catalog) => {
    const bad = Object.entries(catalog).filter(([, message]) => !message || message !== message.trim());
    expect(bad).toEqual([]);
  });

  it('pairs every plural: each `.one` has its `.other`, and a translation never has only `.one`', () => {
    for (const key of Object.keys(english).filter((candidate) => candidate.endsWith('.one'))) {
      expect(english, key).toHaveProperty(key.replace(/\.one$/, '.other'));
    }
    for (const [locale, catalog] of Object.entries(CATALOGS)) {
      for (const key of Object.keys(catalog).filter((candidate) => candidate.endsWith('.one'))) {
        expect(catalog, `${locale} ${key}`).toHaveProperty(key.replace(/\.one$/, '.other'));
      }
    }
  });

  it('keeps the visible code first in the switcher’s accessible name in every language', () => {
    // WCAG 2.5.3: a voice command naming the chip's visible "EN" / "简" must
    // match the start of its name.
    for (const catalog of [en as Catalog, ...Object.values(CATALOGS)]) {
      expect(catalog['language.triggerLabel']?.startsWith('{code}')).toBe(true);
    }
  });
});
