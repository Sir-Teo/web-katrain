import { readFileSync } from 'node:fs';
import { en } from '../../src/i18n/messages/en';

const english = (key: string): string | undefined => (en as Record<string, string>)[key];

/**
 * A component's source with its catalog lookups read back as the English they
 * show, for the tests that check wiring and wording by reading code.
 * Translating a surface moves its text into the catalog; those tests go on
 * checking the same English in the same place.
 *
 *   attr={t('key')}  becomes  attr="English"
 *   {t('key')}       becomes  English          (JSX text)
 *   t('key')         becomes  'English'        (a string in code)
 *
 * A lookup with parameters, or with a key the catalog does not have, is left
 * as it is.
 */
export const readEnglishSource = (path: string): string =>
  readFileSync(path, 'utf8')
    .replace(/=\{t\('([^']+)'\)\}/g, (call, key: string) => {
      const text = english(key);
      return text === undefined ? call : `="${text}"`;
    })
    .replace(/\{t\('([^']+)'\)\}/g, (call, key: string) => english(key) ?? call)
    .replace(/\bt\('([^']+)'\)/g, (call, key: string) => {
      const text = english(key);
      return text === undefined ? call : `'${text.replace(/'/g, "\\'")}'`;
    });
