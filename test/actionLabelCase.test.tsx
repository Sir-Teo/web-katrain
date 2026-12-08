// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/messages/en';
import { SHORTCUT_DEFINITIONS } from '../src/utils/shortcuts';
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT, freshTab, renderApp, runPaletteCommand } from './helpers/renderApp';
// Loaded up front, so the palette's lazy chunk is ready when a test opens it.
import '../src/components/CommandPaletteModal';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

/**
 * The labels the mobile home prints on its action rows, full and compact. They
 * moved from MobileHome.tsx into the English catalog when the home screen was
 * translated; the English text is still the one checked against the rest of
 * the app.
 */
const homeLabels = (): string[] =>
  Object.entries(en)
    .filter(([key]) => key.startsWith('home.action.'))
    .map(([, label]) => label);

/** Every visible text, title and accessible label under an element, one per line. */
const wordsIn = (root: ParentNode): string => {
  const words: string[] = [];
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
    for (const attribute of ['title', 'aria-label', 'placeholder']) {
      const value = element.getAttribute(attribute);
      if (value) words.push(value);
    }
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) words.push(child.textContent.trim());
    }
  }
  return words.join('\n');
};

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

const closeTopDialog = async () => {
  const dialogs = screen.queryAllByRole('dialog');
  const top = dialogs[dialogs.length - 1];
  if (!top) return;
  await act(async () => {
    fireEvent.keyDown(top, { key: 'Escape' });
  });
  await settle();
};

/** Open a dialog with a palette command and read what it says. */
const dialogWords = async (command: string): Promise<string> => {
  await runPaletteCommand(command);
  const dialog = await waitFor(() => {
    const open = screen.queryAllByRole('dialog').find((element) => !element.querySelector('[role="combobox"]'));
    if (!open) throw new Error(`"${command}" opened no dialog`);
    return open;
  }, { timeout: 10_000 });
  const words = wordsIn(dialog);
  await closeTopDialog();
  return words;
};

/** What each surface says, read once from the rendered app. */
const surfaces: Record<string, string> = {};
let paletteLabels: string[] = [];

beforeAll(async () => {
  await freshTab();
  const desktop = await renderApp(DESKTOP_VIEWPORT);
  surfaces.desktop = wordsIn(desktop.container);

  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
  });
  const options = await screen.findAllByRole('option');
  paletteLabels = options.map((option) => option.textContent ?? '');
  surfaces.palette = paletteLabels.join('\n');
  await closeTopDialog();

  surfaces.newGame = await dialogWords('New game setup');
  surfaces.photo = await dialogWords('Board from photo');
  surfaces.paste = await dialogWords('Paste SGF');
  cleanup();

  await freshTab();
  const phone = await renderApp(PHONE_VIEWPORT);
  surfaces.phone = wordsIn(phone.container);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
  });
  await settle();
  surfaces.mobileTools = wordsIn(phone.container);
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  });
  await settle();
  surfaces.menuDrawer = wordsIn(screen.getByRole('dialog', { name: /menu/i }));
  cleanup();

  surfaces.shortcuts = SHORTCUT_DEFINITIONS.map((shortcut) => shortcut.label).join('\n');
  surfaces.home = homeLabels().join('\n');
}, 60_000);

afterAll(async () => {
  cleanup();
  await freshTab();
});

describe('action labels read the same on every surface', () => {
  it('finds the mobile home labels it is checking', () => {
    expect(homeLabels().length).toBeGreaterThanOrEqual(12);
  });

  // The mobile home was the only surface writing its actions in Title Case, so
  // one phone showed "Game Report" on its home screen and "Game report" in its
  // own tools menu, and the desktop said "New game" for the button the phone
  // called "New Game".
  it.each([
    ['New game', 'desktop'],
    ['Game library', 'desktop'],
    ['Game report', 'mobileTools'],
    ['Save copy to library', null],
  ])('writes %s the way the rest of the app does', (label, counterpart) => {
    expect(homeLabels()).toContain(label);
    if (counterpart) expect(surfaces[counterpart]!.split('\n')).toContain(label);
  });

  it('leaves the acronyms and the names used verbatim elsewhere alone', () => {
    // "Copy SGF" and "Paste SGF / OGS" are spelled identically on every
    // surface.
    for (const label of ['Copy SGF', 'Paste SGF / OGS', 'Settings']) {
      expect(homeLabels()).toContain(label);
    }
  });

  // One action, one name. The photo import was "From photo" on the desktop
  // start strip, "Board from photo" in its File menu, "Photo Board" on the
  // phone and "Open photo board" in the palette; the file picker was "Open
  // game", "Open game / model", "Open SGF / Model" and "Load game / photo /
  // model"; New game was also "New Game".
  it.each([
    ['Board from photo', ['Photo Board', 'From photo', 'Open photo board']],
    ['Open game', ['Open SGF / Model', 'Open game / model', 'Load game / photo / model', 'Load game, board photo']],
    ['New game', ['New Game']],
  ])('calls %s the same everywhere', (label, retired) => {
    for (const [surface, words] of Object.entries(surfaces)) {
      for (const old of retired) expect(words, `${surface} still says ${old}`).not.toContain(old);
    }
    expect(homeLabels()).toContain(label);
    expect(surfaces.menuDrawer!.split('\n')).toContain(label);
    expect(paletteLabels.some((option) => option.startsWith(label))).toBe(true);
  });

  it('leaves no Title Case action label on the mobile home', () => {
    // A second capitalised word that is not an acronym or a kept name.
    const kept = new Set(['Copy SGF', 'Paste SGF / OGS', 'Open SGF', 'Learn Go', 'Settings', 'Library', 'Report', 'Board', 'Continue']);
    const offenders = homeLabels()
      .filter((label) => !kept.has(label))
      .filter((label) => label.split(' ').slice(1).some((word) => /^[A-Z][a-z]/.test(word)));

    expect(offenders).toEqual([]);
  });
});
