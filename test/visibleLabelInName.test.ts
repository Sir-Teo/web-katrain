// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/messages/en';
import { useGameStore } from '../src/store/gameStore';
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

/**
 * Index of the `>` closing the opening tag that starts at `start`.
 *
 * Quote- and brace-aware, because stopping at the first `>` cuts every tag at
 * its first arrow function or `size={12}` -- which turned attribute source into
 * "visible text" and buried the two real findings in 44 false ones.
 */
const openingTagEnd = (source: string, start: number): number => {
  let depth = 0;
  let quote: string | null = null;

  for (let i = start; i < source.length; i += 1) {
    const char = source[i]!;
    if (quote) {
      if (char === quote && source[i - 1] !== '\\') quote = null;
    } else if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '{') depth += 1;
    else if (char === '}') depth -= 1;
    else if (char === '>' && depth === 0) return i;
  }

  return -1;
};

/**
 * Static text runs inside the element: child tags and {expressions} removed.
 *
 * Each removal leaves a sentinel and the runs are split on it, so a label keeps
 * its words together. Replacing them with a space instead would split "Board
 * from photo" into three one-word segments, and the check below passes when any
 * segment matches -- so "Board" alone would satisfy the name "Photo Board" and
 * the mismatch would go unreported.
 */
const SEGMENT_BREAK = '\u0000'; // Written as an escape: a raw NUL byte in the
                                // file makes it read as binary to grep.

const textSegments = (content: string): string[] =>
  content
    .replace(/<[^>]*>/g, SEGMENT_BREAK)
    .replace(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, SEGMENT_BREAK)
    .split(SEGMENT_BREAK)
    .map((segment) => segment.split(/\s+/).filter(Boolean).join(' '))
    .filter((segment) => segment.length >= 3);

const words = (value: string): string[] =>
  value.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean);

/**
 * Does the accessible name carry the visible label, in order?
 *
 * A visible word matches a name word it is a prefix of, which is what lets a
 * button read "Rotate L" and be named "Rotate traced board left": the name is
 * expanding an abbreviation the button had no room to print, not renaming it.
 */
const carriesLabel = (name: string[], label: string[]): boolean => {
  const rest = name[Symbol.iterator]();
  return label.every((word) => {
    for (const candidate of rest) if (candidate.startsWith(word)) return true;
    return false;
  });
};

type Finding = { path: string; line: number; shows: string[]; named: string };

/**
 * A translated label is checked in its English source: `t('key')`, as an
 * aria-label or as text inside the button, reads as `en[key]`. Without this a
 * button left the check the moment its strings moved into the catalog.
 */
const catalogText = (key: string): string | null => (key in en ? en[key as keyof typeof en] : null);

const resolveTranslatedText = (content: string): string =>
  content.replace(/\{t\('([\w.-]+)'\)\}/g, (whole, key: string) => {
    const text = catalogText(key);
    return text === null ? whole : `${SEGMENT_BREAK}${text}${SEGMENT_BREAK}`;
  });

const ariaLabelOf = (openingTag: string): string | null => {
  const literal = /\baria-label="([^"]*)"/.exec(openingTag);
  if (literal) return literal[1]!;
  const translated = /\baria-label=\{t\('([\w.-]+)'\)\}/.exec(openingTag);
  return translated ? catalogText(translated[1]!) : null;
};

const buttonsWithVisibleText = (): Finding[] =>
  collectTsxFiles('src').flatMap((path) => {
    const source = readFileSync(path, 'utf8');
    const findings: Finding[] = [];

    for (const match of source.matchAll(/<button\b/g)) {
      const start = match.index!;
      const tagEnd = openingTagEnd(source, start);
      if (tagEnd < 0) continue;
      const close = source.indexOf('</button>', tagEnd);
      if (close < 0) continue;

      const named = ariaLabelOf(source.slice(start, tagEnd + 1));
      if (named === null) continue;

      const shows = textSegments(resolveTranslatedText(source.slice(tagEnd + 1, close)));
      if (shows.length === 0) continue;

      findings.push({ path, line: source.slice(0, start).split('\n').length, shows, named });
    }

    return findings;
  });

/** Is the node hidden from a sighted user and a screen reader alike? */
const hiddenFromView = (node: Node, root: Element): boolean => {
  for (let element = node.parentElement; element && element !== root.parentElement; element = element.parentElement) {
    if (element.getAttribute('aria-hidden') === 'true' || element.classList.contains('sr-only') || element.tagName === 'svg') {
      return true;
    }
  }
  return false;
};

/**
 * The runs of text printed on an element, one per text node, as the source
 * check splits them: a responsive button prints a full and a compact label
 * and the stylesheet shows one, which happy-dom cannot tell apart.
 */
const printedSegments = (element: Element): string[] => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const segments: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (hiddenFromView(node, element)) continue;
    const text = (node.textContent ?? '').split(/\s+/).filter(Boolean).join(' ');
    if (text.length >= 3) segments.push(text);
  }
  return segments;
};

/**
 * Known on screen, and left for the branch translating the Notes panel: the
 * empty-note placeholder (a div with role="button") prints "Add a note" and
 * is named "Add note (C)". The source sweep below reads <button> elements
 * only, so it never saw this one.
 */
const KNOWN_ON_SCREEN = ['shows=["Add a note","Select this area or press C"] named="Add note (C)"'];

/** Labelled controls on screen whose name leaves out the words printed on them. */
const mislabelledOnScreen = () => {
  const controls = [...document.querySelectorAll<HTMLElement>(
    'button[aria-label], [role="button"][aria-label], [role^="menuitem"][aria-label], [role="tab"][aria-label]',
  )]
    .map((control) => ({ shows: printedSegments(control), named: control.getAttribute('aria-label')! }))
    .filter(({ shows }) => shows.length > 0);
  const offenders = controls
    // As in the source check: any one segment carrying the name is enough.
    .filter(({ shows, named }) => !shows.some((segment) => carriesLabel(words(named), words(segment))))
    .map(({ shows, named }) => `shows=${JSON.stringify(shows)} named="${named}"`)
    .filter((finding) => !KNOWN_ON_SCREEN.includes(finding));
  return { checked: controls.length, offenders };
};

describe('labelled controls on screen', () => {
  afterEach(() => {
    cleanup();
  });
  afterAll(async () => {
    useGameStore.getState().resetGame();
    await freshTab();
  });

  const open = async (viewport: typeof DESKTOP_VIEWPORT) => {
    await freshTab();
    useGameStore.getState().resetGame();
    await renderApp(viewport);
  };

  // aria-label replaces a control's text outright, so a name that says
  // something else leaves the words on screen matching nothing: a voice
  // command reading them finds no control, and a screen reader announces
  // a different label from the one in view.
  it.each([
    ['desktop', DESKTOP_VIEWPORT],
    ['phone', PHONE_VIEWPORT],
  ] as const)('are named with the text printed on them, in the %s shell', async (_, viewport) => {
    await open(viewport);
    const { checked, offenders } = mislabelledOnScreen();
    expect(checked).toBeGreaterThanOrEqual(4);
    expect(offenders).toEqual([]);
  }, 30_000);

  it('are named with the text printed on them, in the phone menu', async () => {
    await open(PHONE_VIEWPORT);
    const before = mislabelledOnScreen().checked;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    });
    const { checked, offenders } = mislabelledOnScreen();
    // "Open home" and "Open about dialog" are among them.
    expect(checked).toBeGreaterThan(before);
    expect(offenders).toEqual([]);
  }, 30_000);
});

/*
 * The rendered checks above see the controls three screens show. Of the 30-odd
 * buttons that print their own label, most live in dialogs (photo board, game
 * report, score quiz) and states (a running analysis, an open note editor) no
 * test here opens; only the code reaches all of them.
 */
describe('buttons that show their own label', () => {
  it('code rule: every button that prints its label is named with it', () => {
    // A menu item reading "Board from photo" answered to "Photo Board", and
    // one reading "Analyze" answered to "Open analysis options".
    const offenders = buttonsWithVisibleText()
      // A responsive button prints a full and a compact label and shows one of
      // them, so any single segment carrying the name is enough.
      .filter(({ shows, named }) => !shows.some((segment) => carriesLabel(words(named), words(segment))))
      .map(({ path, line, shows, named }) => `${path}:${line} shows=${JSON.stringify(shows)} named="${named}"`);

    expect(offenders).toEqual([]);
  });

  it('code rule: the sweep finds the buttons it is meant to be checking', () => {
    // The scanner above is the part most likely to break silently; without
    // this, a regression in it reads as a clean run.
    // (29 since the drawer's photo item dropped an aria-label that only
    // repeated its text under an older name.)
    expect(buttonsWithVisibleText().length).toBeGreaterThanOrEqual(29);
  });

  it('keeps a multi-word label in one piece', () => {
    // The subtle half. Split on a space rather than a sentinel and this returns
    // ["Board", "from", "photo"]; "Board" alone then satisfies the name "Photo
    // Board" and the check reports nothing.
    expect(textSegments('<Icon size={14} /><span className="mi-label">Board from photo</span>'))
      .toEqual(['Board from photo']);

    // Two alternative labels stay two segments, which is what lets the check
    // accept whichever one is on screen.
    expect(textSegments('<span>Show answer</span><span>Answer</span>'))
      .toEqual(['Show answer', 'Answer']);
  });

  it('still allows a name that expands an abbreviation', () => {
    // "Rotate L" named "Rotate traced board left" is the intended shape: six
    // photo-board controls print an abbreviation and spell it out for a reader.
    expect(carriesLabel(words('Rotate traced board left'), words('Rotate L'))).toBe(true);
    expect(carriesLabel(words('Flip traced board horizontally'), words('Flip H'))).toBe(true);
    // But not one that simply says something else.
    expect(carriesLabel(words('Photo Board'), words('Board from photo'))).toBe(false);
    expect(carriesLabel(words('Open analysis options'), words('Analyze'))).toBe(false);
  });
});
