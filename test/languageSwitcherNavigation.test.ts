// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LanguageSwitcher } from '../src/components/layout/LanguageSwitcher';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import { getAppLocaleHtmlLang, SWITCHER_LOCALE_OPTIONS } from '../src/utils/locales';
import {
  getNextLanguageOptionIndex,
  isLanguageSwitcherNavigationKey,
} from '../src/utils/languageSwitcherNavigation';

afterEach(cleanup);

describe('language switcher keyboard navigation', () => {
  it('cycles through language options with arrow keys', () => {
    expect(getNextLanguageOptionIndex('ArrowDown', 0, 8)).toBe(1);
    expect(getNextLanguageOptionIndex('ArrowDown', 7, 8)).toBe(0);
    expect(getNextLanguageOptionIndex('ArrowUp', 0, 8)).toBe(7);
    expect(getNextLanguageOptionIndex('ArrowUp', 4, 8)).toBe(3);
  });

  it('jumps to list ends and handles invalid indexes defensively', () => {
    expect(getNextLanguageOptionIndex('Home', 5, 8)).toBe(0);
    expect(getNextLanguageOptionIndex('End', 0, 8)).toBe(7);
    expect(getNextLanguageOptionIndex('ArrowDown', -1, 8)).toBe(1);
    expect(getNextLanguageOptionIndex('ArrowUp', 99, 8)).toBe(7);
    expect(getNextLanguageOptionIndex('ArrowDown', 0, 0)).toBe(-1);
  });

  it('recognizes only supported listbox navigation keys', () => {
    expect(isLanguageSwitcherNavigationKey('ArrowDown')).toBe(true);
    expect(isLanguageSwitcherNavigationKey('Home')).toBe(true);
    expect(isLanguageSwitcherNavigationKey('Enter')).toBe(false);
    expect(isLanguageSwitcherNavigationKey('Escape')).toBe(false);
  });

  it('announces each language name in its own language', async () => {
    // These options carry no aria-label, so their accessible name is the
    // visible text. Without a lang, a screen reader reads the native names
    // with the page language's phonetics.
    await loadLocaleCatalog('ja');
    useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale: 'ja' } }));
    const { container } = render(createElement(LanguageSwitcher, { appLocale: 'ja', onLocaleChange: () => undefined }));
    fireEvent.click(container.querySelector('[data-language-switcher-button="true"]')!);

    const options = [...container.querySelectorAll('[role="option"]')];
    expect(options.length).toBe(SWITCHER_LOCALE_OPTIONS.length);
    for (const locale of SWITCHER_LOCALE_OPTIONS) {
      const option = container.querySelector(`[data-language-option="${locale.value}"]`)!;
      expect(option.hasAttribute('aria-label')).toBe(false);
      const [code, native, uiName] = [...option.querySelectorAll('span[lang]')];
      // The short code and the native name are both in the target language...
      expect(code!.getAttribute('lang'), locale.value).toBe(locale.htmlLang);
      expect(native!.textContent).toBe(locale.nativeLabel);
      expect(native!.getAttribute('lang'), locale.value).toBe(locale.htmlLang);
      // ...and the second line names it in the interface's own language
      // (Japanese in a Japanese UI), so it carries that language, not "en".
      // For the language on screen the two names are the same and it is left out.
      if (locale.value === 'ja') expect(uiName).toBeUndefined();
      else expect(uiName!.getAttribute('lang'), locale.value).toBe(getAppLocaleHtmlLang('ja'));
    }
    useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale: 'en' } }));
  });
});
