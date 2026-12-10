// @vitest-environment happy-dom
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/messages/en';
import { useGameStore } from '../src/store/gameStore';
import { readEnglishSource } from './helpers/englishSource';
import { DESKTOP_VIEWPORT, freshTab, PHONE_VIEWPORT, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const collectTsxFiles = (dir: string): string[] => {
  const files: string[] = [];

  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...collectTsxFiles(path));
    else if (path.endsWith('.tsx')) files.push(path);
  }

  return files;
};

const BUTTON = /<button\b[\s\S]*?(?:\/>|>[\s\S]*?<\/button>)/g;
// A literal, or a catalog key read through `t` -- checked in its English text.
const TITLE = /\btitle=(?:"([^"]*)"|\{t\('([\w.]+)'\)\})/;
const ARIA_LABEL = /\baria-label=(?:"([^"]*)"|\{t\('([\w.]+)'\)\})/;
const text = (match: RegExpExecArray): string =>
  match[1] ?? (en as Record<string, string>)[match[2]!] ?? match[2]!;

const words = (value: string): string[] =>
  value.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean);

/** Does `name` contain every word of `label`, in order? */
const contains = (name: string[], label: string[]): boolean => {
  const rest = name[Symbol.iterator]();
  return label.every((word) => {
    for (const candidate of rest) if (candidate === word) return true;
    return false;
  });
};

type Button = { path: string; line: number; title: string; label: string };

/**
 * Where a JSX opening tag ends: the first `>` outside braces and quotes, so an
 * arrow function (`onClick={() => ...}`) or a `>=` in an attribute does not
 * end it early.
 */
const openingTagEnd = (element: string): number => {
  let depth = 0;
  let quote: string | null = null;
  for (let index = 0; index < element.length; index += 1) {
    const char = element[index]!;
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || (depth > 0 && (char === "'" || char === '`'))) {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (char === '>' && depth === 0) {
      return index;
    }
  }
  return -1;
};

const iconOnlyButtons = (): Button[] =>
  collectTsxFiles('src').flatMap((path) => {
    // Translated names read as their English, so the words still compare.
    const source = readEnglishSource(path);
    return [...source.matchAll(BUTTON)].flatMap((match) => {
      const element = match[0];
      const end = openingTagEnd(element);
      if (end < 0) return [];
      // The button's own attributes, not a child's.
      const openingTag = element.slice(0, end);
      const title = TITLE.exec(openingTag);
      const label = ARIA_LABEL.exec(openingTag);
      if (!title || !label) return [];
      // Icon-only: nothing but elements and expressions between the tags, so
      // the tooltip is the only name a sighted user is given.
      const inner = element.slice(end + 1);
      const visible = inner.replace(/\{[^{}]*\}/g, '').replace(/<[^>]*>/g, '').replace('</button>', '').trim();
      if (visible) return [];
      return [{
        path,
        line: source.slice(0, match.index).split('\n').length,
        title: text(title),
        label: text(label),
      }];
    });
  });

/** What a sighted user reads on the element: its text, less anything hidden from view. */
const visibleText = (element: Element): string => {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"], .sr-only, svg')) hidden.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
};

const isDisabled = (button: HTMLElement): boolean =>
  (button as HTMLButtonElement).disabled === true || button.getAttribute('aria-disabled') === 'true';

/** Does the button carry its state, as a disclosure or a toggle does? */
const carriesState = (button: HTMLElement): boolean =>
  button.hasAttribute('aria-expanded') || button.hasAttribute('aria-pressed');

/**
 * Icon-only buttons on screen whose tooltip and accessible name disagree.
 *
 * A disclosure or toggle keeps one name while its tooltip says what pressing
 * it will do next ("Hide game info" on "Game info", expanded): a name that
 * changed with the state would be announced twice over, so for those it is
 * enough that the tooltip names the same thing. A disabled button cannot be
 * pressed, by voice or otherwise, and its tooltip says why it is off ("No
 * previous analyzed mistake"), so it is left out.
 */
const disagreeingOnScreen = () => {
  const buttons = [...document.querySelectorAll<HTMLElement>('button[title][aria-label], [role="button"][title][aria-label]')]
    .filter((button) => visibleText(button) === '' && !isDisabled(button));
  const offenders = buttons
    .filter((button) => {
      const name = words(button.getAttribute('aria-label')!);
      const tooltip = words(button.getAttribute('title')!);
      if (contains(name, tooltip)) return false;
      return !(carriesState(button) && contains(tooltip, name));
    })
    .map((button) => `title="${button.getAttribute('title')}" label="${button.getAttribute('aria-label')}"`);
  return {
    checked: buttons.length,
    toggles: buttons.filter(carriesState).length,
    offenders,
  };
};

describe('icon-only buttons on screen', () => {
  afterEach(() => {
    cleanup();
  });
  afterAll(async () => {
    useGameStore.getState().resetGame();
    await freshTab();
  });

  // The tooltip is the only label a sighted user can read on an icon-only
  // button, and it is what a voice-control user will say. When the
  // accessible name says something else the command matches nothing.
  it.each([
    ['desktop', DESKTOP_VIEWPORT],
    ['phone', PHONE_VIEWPORT],
  ] as const)('are named with the tooltip they show, in the %s shell', async (_, viewport) => {
    await freshTab();
    useGameStore.getState().resetGame();
    await renderApp(viewport);
    const { checked, toggles, offenders } = disagreeingOnScreen();
    // Both kinds of button are on each shell: the edge toggles and the
    // sound toggle carry a state, the rest do not.
    expect(toggles).toBeGreaterThan(0);
    expect(checked - toggles).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  }, 30_000);
});

/*
 * The rendered check above sees the buttons one screen shows. These read
 * every icon-only button in the code, including those in dialogs, menus and
 * states no unit test opens, which only the code can show.
 */
describe('icon-only button names', () => {
  it('code rule: every icon-only button is named with the tooltip it shows', () => {
    // "Re-analyze…" was named "Open analysis options", and an X captioned
    // "Return to board" was named "Open board": the two descriptions of one
    // button disagreed.
    const offenders = iconOnlyButtons()
      .filter(({ title, label }) => !contains(words(label), words(title)))
      .map(({ path, line, title, label }) => `${path}:${line} title="${title}" label="${label}"`);

    expect(offenders).toEqual([]);
  });

  it('code rule: the sweep finds the buttons it is meant to be checking', () => {
    // A guard on the guard: if the button regex stops matching, the assertion
    // above passes by checking nothing.
    expect(iconOnlyButtons().length).toBeGreaterThanOrEqual(20);
  });
});
