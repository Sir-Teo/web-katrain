import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MenuDrawer } from '../src/components/layout/MenuDrawer';
import type { RecentGame } from '../src/utils/recentGames';

const recentFile: RecentGame = {
  id: 'recent-1',
  name: 'Teaching Game',
  createdAt: Date.UTC(2026, 0, 1),
  updatedAt: Date.UTC(2026, 0, 2, 12, 30),
  sgf: '(;GM[1]SZ[19])',
  moveCount: 42,
  size: 1536,
  metadata: {},
  contentHash: 'teaching-game',
  libraryFileId: null,
};

/**
 * Every required handler in one place. Adding a prop to MenuDrawer used to
 * break each of the eight literals below in turn; now it breaks this.
 */
const baseProps = {
  open: true as const,
  onClose: () => undefined,
  onQuickNewGame: () => undefined,
  onNewGame: () => undefined,
  onSave: () => undefined,
  onSaveToLibrary: () => undefined,
  onLoad: () => undefined,
  onScanBoard: () => undefined,
  onCopy: () => undefined,
  onCopyText: () => undefined,
  onCopyShareLink: () => undefined,
  onCopyBoardImage: () => undefined,
  onPaste: () => undefined,
  onSettings: () => undefined,
  onCommandPalette: () => undefined,
  onKeyboardHelp: () => undefined,
  onAbout: () => undefined,
};

describe('MenuDrawer', () => {
  it('shows move count and size for recent games', () => {
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
        recentItems={[recentFile]}
        onOpenRecent={() => undefined}
      />,
    );

    expect(html).toContain('Teaching Game');
    expect(html).toContain('42 moves · 1.5 KB');
  });

  it('keeps the mobile recent list to the same three-game budget as Home', () => {
    const recentItems = Array.from({ length: 4 }, (_, index) => ({
      ...recentFile,
      id: `recent-${index + 1}`,
      name: `Recent Game ${index + 1}`,
      updatedAt: recentFile.updatedAt - index,
    }));
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
        recentItems={recentItems}
        onOpenRecent={() => undefined}
      />,
    );

    expect(html).toContain('Recent Game 1');
    expect(html).toContain('Recent Game 3');
    expect(html).not.toContain('Recent Game 4');
  });

  it('shows the save-copy shortcut beside the library save action', () => {
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
      />,
    );

    expect(html).toContain('Save copy to library');
    expect(html).toContain('Ctrl+Shift+S');
  });

  it('explains that quick new game uses defaults and checks unsaved changes', () => {
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
        quickNewGameBoardSize={13}
      />,
    );

    expect(html).toContain('Quick new game (13×13): uses your saved defaults and replaces the current game after the unsaved-changes check.');
    expect(html).toContain('Defaults');
  });

  it('offers the app locale in the mobile menu settings section', () => {
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
        appLocale="ja"
        onLocaleChange={() => undefined}
      />,
    );

    expect(html).toContain('for="menu-app-locale"');
    expect(html).toContain('id="menu-app-locale"');
    expect(html).toContain('data-menu-locale="true"');
    expect(html).toContain('>Language<');
    // Native names, and only the languages the app is translated into.
    expect(html).toContain('>日本語</option>');
    expect(html).toContain('value="zh-TW"');
    expect(html).not.toContain('value="fr"');
  });

  it('keeps the drawer title and close action available while scrolling', () => {
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
      />,
    );

    expect(html).toContain('data-menu-header="true"');
    expect(html).toContain('sticky top-0');
    expect(html).toMatch(/class="[^"]*ui-control[^"]*" aria-label="Close menu"/);
  });

  it('offers every way to send a position, not only the SGF', () => {
    // A phone had the share link and the board image in the command palette and
    // nowhere else, while the desktop File menu carried both.
    const html = renderToStaticMarkup(<MenuDrawer {...baseProps} />);
    const editGrid = html.slice(html.indexOf('data-menu-action-grid="edit"'));
    const section = editGrid.slice(0, editGrid.indexOf('</div></div>'));

    for (const label of ['Copy SGF', 'Copy share link', 'Copy board image', 'Copy position as text']) {
      expect(section, `${label} is missing from the drawer`).toContain(label);
    }
  });

  it('offers the text diagram beside the other copies', () => {
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
      />,
    );

    // Same wording as the command palette and the desktop File menu; a third
    // item in a two-column grid spans the row rather than sitting beside a gap.
    const editGrid = html.slice(html.indexOf('data-menu-action-grid="edit"'));
    const spanning = editGrid.slice(editGrid.indexOf('col-span-2'));

    expect(spanning.slice(0, spanning.indexOf('</button>'))).toContain('Copy position as text');
  });

  it('groups common mobile actions into compact responsive grids', () => {
    const html = renderToStaticMarkup(
      <MenuDrawer
        {...baseProps}
        onLessons={() => undefined}
        onCopy={() => undefined}
        onCopyText={() => undefined}
        onPaste={() => undefined}
        onSettings={() => undefined}
        onCommandPalette={() => undefined}
        onKeyboardHelp={() => undefined}
        onAbout={() => undefined}
      />,
    );

    expect(html).toContain('data-menu-drawer-panel="true"');
    expect(html).toContain('data-menu-action-grid="game"');
    expect(html).toContain('data-menu-action-grid="edit"');
    expect(html).toContain('data-menu-action-grid="study"');
    expect(html).toContain('data-menu-action-grid="settings"');
    expect(html).toContain('grid-cols-2');
  });

  it('keeps every drawer action on one line at phone width', () => {
    const css = readFileSync('src/index.css', 'utf8');

    // Seven of the nineteen two-per-row actions wrapped at 390px, and a
    // wrapped cell stretches its whole grid row, so the drawer came out ragged
    // and tall enough to push About below the fold.
    expect(css).toMatch(
      /\[data-menu-action-grid\] > button \{[^}]*padding-inline: 0\.5rem !important;[\s\S]*?font-size: 0\.8125rem;/
    );
    expect(css).toMatch(/\[data-menu-action-grid\] > button > span \{[^}]*gap: 0\.375rem !important;/);
  });

  it('balances incomplete action rows instead of rendering ghost cells', () => {
    const css = readFileSync('src/index.css', 'utf8');

    // Lines are gaps over a border-coloured backdrop, so no count of children
    // decides where a border goes, and a lone last action spans its row.
    expect(css).toMatch(/\[data-menu-action-grid\] \{\s*gap: 1px;\s*background: var\(--ui-border\) !important;/);
    expect(css).toMatch(/\[data-menu-action-grid\] > button:last-child:nth-child\(odd\) \{\s*grid-column: 1 \/ -1;/);
    expect(css).toContain("> button:last-child:nth-child(3n + 2) {\n      grid-column: span 2;");
    expect(css).not.toMatch(/\[data-menu-action-grid\] > button:nth-child\(odd\) \{\s*border-right/);
    expect(css).toMatch(/\[data-menu-action-grid='edit'\],[\s\S]{0,120}\[data-menu-action-grid='settings'\] \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\) !important;/);
  });

  it('shows how many practice cards are due on the Practice action', () => {
    const html = renderToStaticMarkup(<MenuDrawer {...baseProps} onPractice={() => undefined} practiceDueCount={3} />);

    expect(html).toContain('data-menu-practice="true"');
    // The visible pill is decorative; the count is in the name a reader hears.
    expect(html).toContain('aria-label="Practice, 3 cards due"');
    expect(html).toMatch(/class="practice-due-badge[^"]*" aria-hidden="true">3 due</);

    const nothingDue = renderToStaticMarkup(<MenuDrawer {...baseProps} onPractice={() => undefined} practiceDueCount={0} />);
    expect(nothingDue).toContain('aria-label="Practice"');
    expect(nothingDue).not.toContain('practice-due-badge');
  });
});
