import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/messages/en';

const read = (path: string) => readFileSync(path, 'utf8');

const desktop = read('src/components/dashboard/DesktopDashboard.tsx');
const mobileTools = read('src/components/layout/TopControlBar.tsx');
const menuDrawer = read('src/components/layout/MenuDrawer.tsx');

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

/** The palette's command labels, in the English catalog since the palette was translated. */
const paletteLabels = (): string[] =>
  Object.entries(en)
    .filter(([key]) => key.startsWith('palette.cmd.'))
    .map(([, label]) => label);

describe('action labels read the same on every surface', () => {
  it('finds the mobile home labels it is checking', () => {
    expect(homeLabels().length).toBeGreaterThanOrEqual(12);
  });

  // The mobile home was the only surface writing its actions in Title Case, so
  // one phone showed "Game Report" on its home screen and "Game report" in its
  // own tools menu, and the desktop said "New game" for the button the phone
  // called "New Game".
  it.each([
    ['New game', desktop],
    ['Game library', desktop],
    ['Game report', mobileTools],
    ['Save copy to library', null],
  ])('writes %s the way the rest of the app does', (label, counterpart) => {
    expect(homeLabels()).toContain(label);
    if (counterpart) expect(counterpart).toContain(label);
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
    ['Board from photo', ['Photo Board', 'From photo<', 'Open photo board']],
    ['Open game', ['Open SGF / Model', 'Open game / model', 'Load game / photo / model', 'Load game, board photo']],
    ['New game', ['>New Game<', 'New Game\n', 'Quick New Game']],
  ])('calls %s the same everywhere', (label, retired) => {
    const surfaces = {
      desktop,
      mobileTools,
      menuDrawer,
      palette: `${read('src/components/layout/commandPaletteCommands.ts')}\n${paletteLabels().join('\n')}`,
      newGame: read('src/components/NewGameModal.tsx'),
      photo: read('src/components/PhotoBoardModal.tsx'),
      paste: read('src/components/PasteSgfModal.tsx'),
      shortcuts: read('src/utils/shortcuts.ts'),
      home: homeLabels().join('\n'),
    };
    for (const [surface, source] of Object.entries(surfaces)) {
      for (const old of retired) expect(source, `${surface} still says ${old}`).not.toContain(old);
    }
    expect(homeLabels()).toContain(label);
    expect(menuDrawer).toContain(label);
    expect(paletteLabels().some((paletteLabel) => paletteLabel.startsWith(label))).toBe(true);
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
