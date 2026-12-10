// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { closeDialog, openDialog, type DialogId } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { DESKTOP_VIEWPORT, freshTab, renderApp } from './helpers/renderApp';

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

// `<input ... />` up to the self-closing slash. Stopping at the first `>`
// instead would cut every tag at its first arrow function, which is most of
// them -- `onChange={(e) => ...}` is a `>` inside the tag.
const INPUT_TAG = /<input\b[\s\S]*?\/>/g;

const searchInputs = (): { path: string; tag: string }[] =>
  collectTsxFiles('src/components').flatMap((path) => {
    const source = readFileSync(path, 'utf8');
    return (source.match(INPUT_TAG) ?? [])
      .filter((tag) => tag.includes('type="search"') || tag.includes('inputMode="search"'))
      .map((tag) => ({ path, tag }));
  });

// A phone capitalises the first letter of a field and autocorrects the rest
// unless told not to. In a search box that turns a correctly typed query into
// one that matches nothing, and the user cannot see why.
const TYPING_OFF = {
  autocapitalize: 'none',
  autocorrect: 'off',
  spellcheck: 'false',
  autocomplete: 'off',
} as const;

/** A search field, whether typed as one or only keyboarded as one (Find notes). */
const SEARCH_FIELD = '[role="dialog"] input[type="search"], [role="dialog"] input[inputmode="search"]';

/** The dialogs that carry a search field, opened the way the app opens them. */
const SEARCHING_DIALOGS: DialogId[] = ['commandPalette', 'settings', 'keyboardHelp', 'gameNotesSearch', 'proGames'];

describe('search fields on screen', () => {
  afterAll(async () => {
    cleanup();
    useGameStore.getState().resetGame();
    await freshTab();
  });

  it('turn off phone capitalisation, autocorrection and autofill in every dialog that has one', async () => {
    await freshTab();
    useGameStore.getState().resetGame();
    await renderApp(DESKTOP_VIEWPORT);

    const seen: string[] = [];
    const offenders: string[] = [];
    for (const id of SEARCHING_DIALOGS) {
      act(() => openDialog(id));
      const field = await waitFor(() => {
        const found = document.querySelector<HTMLInputElement>(SEARCH_FIELD);
        if (!found) throw new Error(`no search field in ${id}`);
        return found;
      }, { timeout: 10_000 });
      seen.push(id);
      for (const [attribute, expected] of Object.entries(TYPING_OFF)) {
        const actual = field.getAttribute(attribute);
        if (actual !== expected) offenders.push(`${id}: ${attribute}=${actual}`);
      }
      act(() => closeDialog(id));
      await waitFor(() => {
        if (document.querySelector(SEARCH_FIELD)) throw new Error(`${id} is still open`);
      });
    }

    expect(seen).toEqual(SEARCHING_DIALOGS);
    expect(offenders).toEqual([]);
  }, 60_000);
});

/*
 * The library's search and the shortcut editor's sit in panels, not dialogs,
 * and any search field added later sits wherever it is put; the code is the
 * one place every one of them can be read.
 */
describe('search inputs in the code', () => {
  it('code rule: the sweep finds the app\'s search inputs', () => {
    // A guard on the guard: if the tag shape drifts and the match set empties,
    // every assertion below would pass by matching nothing.
    expect(searchInputs().length).toBeGreaterThanOrEqual(6);
  });

  it.each([
    ['autoCapitalize="none"', 'autoCapitalize'],
    ['autoCorrect="off"', 'autoCorrect'],
    ['spellCheck={false}', 'spellCheck'],
    ['autoComplete="off"', 'autoComplete'],
  ])('code rule: every search input in src/components sets %s', (attribute) => {
    const offenders = searchInputs()
      .filter(({ tag }) => !tag.includes(attribute))
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });
});
