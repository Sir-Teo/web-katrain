// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MobileHome } from '../src/components/MobileHome';
import type { RecentGame } from '../src/utils/recentGames';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { resetViewport, setViewport } from './helpers/viewport';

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

const baseProps = {
  open: true,
  blackName: 'Black',
  whiteName: 'White',
  boardSize: 19,
  moveCount: 42,
  totalMoveCount: 42,
  engineMeta: 'KataGo · 20 visits',
  recentItems: [],
  onClose: () => undefined,
  onQuickNewGame: () => undefined,
  onNewGame: () => undefined,
  onOpenSgf: () => undefined,
  onScanBoard: () => undefined,
  onSaveToLibrary: () => undefined,
  onCopySgf: () => undefined,
  onPasteSgf: () => undefined,
  onOpenLibrary: () => undefined,
  onOpenReport: () => undefined,
  onOpenSettings: () => undefined,
  onOpenRecent: () => undefined,
};

describe('MobileHome', () => {
  it('surfaces connected gamepad navigation in the mobile header', () => {
    const html = renderToStaticMarkup(
      <MobileHome
        {...baseProps}
        gamepadName="Xbox Wireless Controller"
        gamepadCount={2}
        onGamepadNavigationDisable={() => undefined}
      />,
    );

    expect(html).toContain('data-mobile-gamepad-status="connected"');
    expect(html).toContain('data-mobile-gamepad-label="Xbox Wireless C..."');
    expect(html).toContain('data-mobile-gamepad-count="2"');
    expect(html).toContain('2 controllers connected; using the most recently active');
    expect(html).toContain('border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]');
  });

  it('keeps the header uncluttered when no gamepad is connected', () => {
    const html = renderToStaticMarkup(<MobileHome {...baseProps} />);

    expect(html).not.toContain('data-mobile-gamepad-status="connected"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="mobile-home-title"');
    expect(html).toContain('data-mobile-home="true"');
    // Matches the tooltip on the same icon-only button.
    expect(html).toContain('aria-label="Return to board"');
  });

  it('keeps saving and SGF copying reachable from the mobile home launcher', () => {
    const html = renderToStaticMarkup(<MobileHome {...baseProps} />);

    expect(html).toContain('Save copy to library');
    expect(html).toContain('Copy SGF');
    expect(html).toContain('aria-label="Manage game and app"');
  });

  it('uses full-width actions and promotes recent games above management utilities', () => {
    const html = renderToStaticMarkup(<MobileHome {...baseProps} recentItems={[recentFile]} />);

    expect(html).toContain('min-h-12 w-full');
    expect(html).toContain('mobile-home-actions--primary');
    expect(html).toContain('mobile-home-actions--secondary');
    expect(html.indexOf('Teaching Game')).toBeLessThan(html.indexOf('Save copy to library'));
  });

  it('draws the landscape action grids\' rules between columns only', () => {
    // Phone landscape lays the start actions out in two columns, and in three
    // from 540px wide. A left border separates a cell from the one before it in
    // its row, so the first column has none -- including the fourth action,
    // which is in the second column of the two-column grid but the first of
    // the three-column one. A lone last action spans its row.
    const grid = (width: number, height: number, props: Partial<ComponentProps<typeof MobileHome>> = {}) => {
      setViewport(width, height);
      const removeStylesheets = applyAppStylesheets();
      try {
        const { container } = render(<MobileHome {...baseProps} {...props} />);
        const actions = container.querySelector('.mobile-home-actions--primary')!;
        const cells = [...actions.children].map((button) => getComputedStyle(button));
        return {
          columns: getComputedStyle(actions).gridTemplateColumns,
          leftRules: cells.map((style) => style.borderLeftWidth || '0px'),
          lastSpansRow: cells.at(-1)!.gridColumn === '1 / -1',
        };
      } finally {
        cleanup();
        removeStylesheets();
        resetViewport();
      }
    };
    const withLessons = { onLessons: () => undefined };
    const withPractice = { ...withLessons, onPractice: () => undefined, practiceCardCount: 2 };

    expect(grid(844, 390)).toEqual({
      columns: 'repeat(3, minmax(0, 1fr))',
      leftRules: ['0px', '1px', '1px', '0px', '1px', '1px'],
      lastSpansRow: false,
    });
    expect(grid(844, 390, withLessons)).toEqual({
      columns: 'repeat(3, minmax(0, 1fr))',
      leftRules: ['0px', '1px', '1px', '0px', '1px', '1px', '0px'],
      lastSpansRow: true,
    });
    expect(grid(844, 390, withPractice).lastSpansRow).toBe(false);

    expect(grid(500, 390)).toEqual({
      columns: 'repeat(2, minmax(0, 1fr))',
      leftRules: ['0px', '1px', '0px', '1px', '0px', '1px'],
      lastSpansRow: false,
    });
    expect(grid(500, 390, withLessons)).toEqual({
      columns: 'repeat(2, minmax(0, 1fr))',
      leftRules: ['0px', '1px', '0px', '1px', '0px', '1px', '0px'],
      lastSpansRow: true,
    });

    // Portrait stacks them, with no side rules at all.
    expect(grid(390, 844, withLessons)).toEqual({
      columns: 'minmax(0, 1fr)',
      leftRules: Array(7).fill('0px'),
      lastSpansRow: false,
    });
  });

  it('makes the scan action discoverable as camera or image import', () => {
    const html = renderToStaticMarkup(<MobileHome {...baseProps} />);

    expect(html).toContain('Board from photo');
    expect(html).toContain('Camera or image');
  });

  it('explains the quick new game replacement risk on mobile home', () => {
    const html = renderToStaticMarkup(<MobileHome {...baseProps} quickNewGameBoardSize={13} />);

    expect(html).toContain('Quick new game (13×13): uses your saved defaults and replaces the current game after the unsaved-changes check.');
    expect(html).toContain('13×13 defaults');
  });

  it('shows move count and size for recent games', () => {
    const html = renderToStaticMarkup(<MobileHome {...baseProps} recentItems={[recentFile]} />);

    expect(html).toContain('Teaching Game');
    expect(html).toContain('42 moves · 1.5 KB');
  });

  it('names a recent game that names nobody in the reader’s language', () => {
    const html = renderToStaticMarkup(<MobileHome {...baseProps} recentItems={[{ ...recentFile, name: '' }]} />);

    expect(html).toContain('Untitled game');
  });

  it('caps recent games so management actions stay near the first screen', () => {
    const recentItems = Array.from({ length: 4 }, (_, index) => ({
      ...recentFile,
      id: `recent-${index + 1}`,
      name: `Teaching Game ${index + 1}`,
    }));
    const html = renderToStaticMarkup(<MobileHome {...baseProps} recentItems={recentItems} />);

    expect(html).toContain('Teaching Game 3');
    expect(html).not.toContain('Teaching Game 4');
    expect(html).toContain('Save copy to library');
  });
});

describe('MobileHome first visit', () => {
  it('leads with starting a game when there is nothing to continue', () => {
    const html = renderToStaticMarkup(
      <MobileHome {...baseProps} moveCount={0} totalMoveCount={0} />
    );

    // The board action is a way back to an untouched board, not a resume, and
    // the accent belongs on the action a first visitor actually wants.
    expect(html).toContain('Open board');
    expect(html).not.toContain('Continue board');
    // Anchored to the rendered text node, not the bare phrase: the quick
    // action's aria-label opens with the same words and sits before its class
    // attribute, so a plain indexOf lands ahead of the accent it is looking for.
    const boardIndex = html.indexOf('>Open board<');
    const quickIndex = html.indexOf('>Quick new game<');
    expect(boardIndex).toBeGreaterThan(-1);
    expect(quickIndex).toBeGreaterThan(-1);
    const accentBefore = html.lastIndexOf('ui-accent-soft', quickIndex);
    expect(accentBefore).toBeGreaterThan(boardIndex);
  });

  it('resumes, and counts the line, once a game exists', () => {
    const html = renderToStaticMarkup(
      <MobileHome {...baseProps} moveCount={12} totalMoveCount={42} />
    );

    expect(html).toContain('Continue board');
    expect(html).not.toContain('Open board');
    expect(html).toContain('#12');
    expect(html).toContain('/ 42');
  });

  it('offers Practice once there are cards, with the due count', () => {
    const none = renderToStaticMarkup(<MobileHome {...baseProps} onPractice={() => undefined} practiceCardCount={0} />);
    expect(none).not.toContain('Practice');

    const html = renderToStaticMarkup(
      <MobileHome {...baseProps} onPractice={() => undefined} practiceCardCount={4} practiceDueCount={1} />,
    );
    expect(html).toContain('aria-label="Practice, 1 card due"');
    expect(html).toContain('>1 due</span>');
    expect(html).toContain('Positions you missed, due today');

    const caughtUp = renderToStaticMarkup(
      <MobileHome {...baseProps} onPractice={() => undefined} practiceCardCount={4} practiceDueCount={0} />,
    );
    expect(caughtUp).toContain('Nothing due today');
    expect(caughtUp).not.toContain('practice-due-badge');
  });
});
