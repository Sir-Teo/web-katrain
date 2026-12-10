// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadLocaleCatalog } from '../src/i18n/translate';
import { useGameStore } from '../src/store/gameStore';
import type { AppLocaleId } from '../src/types';
import { analyzeCurrentPosition, DESKTOP_VIEWPORT, freshTab, PHONE_VIEWPORT, renderApp, type Viewport } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

/**
 * The board screen in another language, as a user meets it: the desktop
 * dashboard and the phone shell, with a position analyzed so the analysis
 * bar, the candidates and the graph are filled in. Every word a user can
 * read or hear on it (text, tooltips, accessible names, placeholders) should
 * be in that language, apart from what is English on purpose.
 */

/**
 * Words that stay English in every language: names (of the app, the engine,
 * the backends, the server, the Hikaru board theme), the language codes on
 * the language switcher, and key names, which are what is printed on the
 * keyboard. Coordinates and SGF results are single letters with digits, and
 * single letters are let through.
 */
const KEPT_ENGLISH = new Set([
  'web', 'katrain', 'katago', 'ogs', 'sgf', 'ai', 'gpu', 'cpu', 'wasm', 'webgpu', 'webgl', 'tfjs', 'onnx', 'hikaru',
  'en', 'zh', 'tw', 'ja', 'ko',
  'esc', 'enter', 'ctrl', 'control', 'shift', 'alt', 'option', 'cmd', 'command', 'tab', 'space', 'del',
  'home', 'end', 'pgup', 'pgdn',
]);

/** The engine's model is named by the file it came from; the test engine calls its model this. */
const MODEL_NAME = 'test-model';

/** What a user can read or hear in an element's subtree, outside anything marked English. */
const readableStrings = (root: Element): string[] => {
  const strings: string[] = [];
  const englishOnPurpose = (element: Element | null) => Boolean(element?.closest('[lang="en"], [lang^="en-"]'));
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || englishOnPurpose(parent) || parent.closest('script, style, [hidden], [aria-hidden="true"]')) continue;
    const text = node.textContent?.trim();
    if (text) strings.push(text);
  }
  for (const element of root.querySelectorAll('[title], [aria-label], [placeholder], [alt], [aria-description]')) {
    if (englishOnPurpose(element)) continue;
    for (const attribute of ['title', 'aria-label', 'placeholder', 'alt', 'aria-description']) {
      const value = element.getAttribute(attribute)?.trim();
      if (value) strings.push(value);
    }
  }
  return strings;
};

const englishWords = (value: string): string[] =>
  (value.replaceAll(MODEL_NAME, '').match(/[A-Za-z]{2,}/g) ?? [])
    .filter((word) => !KEPT_ENGLISH.has(word.toLowerCase()));

const englishOnScreen = (): string[] =>
  [...new Set(readableStrings(document.body).filter((value) => englishWords(value).length > 0))].sort();

/** A tablet held upright: the phone shell's panel beside a larger board. */
const TABLET_VIEWPORT: Viewport = { width: 820, height: 1180 };

const setLocale = (appLocale: AppLocaleId) =>
  useGameStore.setState((state) => ({ settings: { ...state.settings, appLocale } }));

beforeAll(async () => {
  await Promise.all((['ja', 'ko'] as const).map((locale) => loadLocaleCatalog(locale)));
});

afterEach(() => {
  cleanup();
  setLocale('en');
});

afterAll(async () => {
  useGameStore.getState().resetGame();
  await freshTab();
});

describe('the board screen in another language', () => {
  it.each([
    ['desktop', 'ja', DESKTOP_VIEWPORT],
    ['tablet', 'ja', TABLET_VIEWPORT],
    ['phone', 'ja', PHONE_VIEWPORT],
    ['desktop', 'ko', DESKTOP_VIEWPORT],
    ['tablet', 'ko', TABLET_VIEWPORT],
    ['phone', 'ko', PHONE_VIEWPORT],
  ] as const)('shows no English on the %s shell in %s, with a position analyzed', async (_, locale, viewport: Viewport) => {
    await freshTab();
    useGameStore.getState().resetGame();
    setLocale(locale);
    await renderApp(viewport);
    await analyzeCurrentPosition();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(englishOnScreen()).toEqual([]);
  }, 60_000);
});
