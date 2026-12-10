// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GameReportModal } from '../src/components/GameReportModal';
import { MobileHome } from '../src/components/MobileHome';
import { SettingsModal } from '../src/components/SettingsModal';
import { en } from '../src/i18n/messages/en';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';
import { preloadLayout, renderLayout } from './helpers/renderLayout';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

let removeSheets: () => void = () => undefined;
afterEach(() => {
  cleanup();
  removeSheets();
  act(() => {
    useGameStore.getState().resetGame();
  });
});
// Back to a desktop window with no touch screen.
afterAll(() => installAppStylesheets()());

const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/** The reviewed game, with a clock on every move, open in the store. */
function openTimedReviewedGame() {
  const fixture = reviewedTwelveMoveGame();
  const moves = fixture.nodes
    .map((node, index) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]${node.move!.player === 'black' ? 'BL' : 'WL'}[${1800 - index * 7}]`)
    .join('');
  act(() => {
    useGameStore.getState().loadGame(parseSgf(`(;GM[1]SZ[19]PB[Student]PW[Rival]${moves})`));
  });
  let node = useGameStore.getState().rootNode;
  node.analysis = fixture.root.analysis;
  for (const step of fixture.nodes) {
    node = node.children[0]!;
    node.analysis = step.analysis;
  }
  act(() => {
    useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
  });
}

describe('small text keeps its contrast', () => {
  it('draws active panel toggles in the theme text colour, not white on a tint', () => {
    // White on the report graph's 30% tints measured 1.5:1 in the light theme.
    openTimedReviewedGame();
    render(<GameReportModal onClose={() => undefined} setReportHoverMove={() => undefined} />);
    for (const name of [/ Score$/, / Win%$/, / Time$/]) {
      const toggle = screen.getByRole('button', { name: new RegExp(`^(Show|Hide)${name.source}`) });
      if (toggle.getAttribute('aria-pressed') !== 'true') act(() => toggle.click());
    }
    const active = screen.getAllByRole('button', { pressed: true }).filter((button) => /\bbg-\w+-600\/30\b/.test(button.className));
    expect(active.length).toBeGreaterThanOrEqual(3);
    for (const toggle of active) {
      const classes = toggle.className.split(/\s+/);
      expect(classes, toggle.getAttribute('aria-label')!).toContain('text-[var(--ui-text)]');
      expect(classes).not.toContain('text-white');
    }
  });

  it('does not fade 11px labels with opacity', () => {
    // 3.6:1 (report filter count) and 3.3:1 (phone home hint) with the fade.
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    openTimedReviewedGame();
    render(<GameReportModal onClose={() => undefined} setReportHoverMove={() => undefined} />);
    const counts = [...document.querySelectorAll<HTMLElement>('span.font-mono')].filter((span) => /^\d+\/\d+$/.test(span.textContent ?? ''));
    expect(counts.length).toBeGreaterThan(0);
    for (const count of counts) {
      expect(count.className).not.toMatch(/\bopacity-/);
      expect(computed(count, 'opacity')).toMatch(/^(1)?$/);
    }
    cleanup();

    const noop = () => undefined;
    const home = renderToStaticMarkup(
      <MobileHome
        open
        blackName="Black"
        whiteName="White"
        boardSize={19}
        moveCount={0}
        totalMoveCount={0}
        engineMeta=""
        recentItems={[]}
        onClose={noop}
        onQuickNewGame={noop}
        onNewGame={noop}
        onLessons={noop}
        onOpenSgf={noop}
        onScanBoard={noop}
        onSaveToLibrary={noop}
        onCopySgf={noop}
        onPasteSgf={noop}
        onOpenLibrary={noop}
        onOpenReport={noop}
        onOpenSettings={noop}
        onOpenRecent={noop}
      />
    );
    const hints = [...home.matchAll(/<span class="(mobile-home-action-hint[^"]*)"/g)].map((match) => match[1]!);
    expect(hints.length).toBeGreaterThan(0);
    for (const hint of hints) expect(hint).not.toMatch(/\bopacity-/);
    document.body.innerHTML = home;
    for (const hint of document.querySelectorAll('.mobile-home-action-hint')) expect(computed(hint, 'opacity')).toMatch(/^(1)?$/);
    document.body.innerHTML = '';
  });
});

describe('Settings on a short landscape phone', () => {
  it('drops the footer that only repeats the header close button', () => {
    // 101px of settings on a 320px-tall screen with both bars shown.
    removeSheets = installAppStylesheets({ viewport: { width: 640, height: 320 }, touch: true });
    render(<SettingsModal onClose={() => undefined} />);
    const footer = document.querySelector('.settings-modal-footer')!;
    expect(computed(footer, 'display')).toBe('none');
    // The header close button stays, named for what it closes.
    expect(en['settings.close']).toBe('Close settings');
    expect(screen.getByRole('button', { name: 'Close settings' })).toBeTruthy();
    cleanup();
    removeSheets();

    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    render(<SettingsModal onClose={() => undefined} />);
    expect(computed(document.querySelector('.settings-modal-footer')!, 'display')).not.toBe('none');
  });
});

describe('board coordinates', () => {
  beforeAll(preloadLayout, 60_000);

  it('sit just outside the edge stones rather than centred in the margin', async () => {
    // Centred, "13" ran 0.2 of a cell under the stone on A13.
    removeSheets = installAppStylesheets({ viewport: { width: 1280, height: 800 } });
    act(() => {
      useGameStore.getState().updateSettings({ showCoordinates: true });
    });
    await renderLayout();
    const board = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-board-snapshot="true"]');
      expect(found).not.toBeNull();
      return found!;
    }, { timeout: 10_000 });
    const cell = Number(board.dataset.boardCellSize);
    const originX = Number(board.dataset.boardOriginX);
    const originY = Number(board.dataset.boardOriginY);
    const size = Number(board.dataset.boardSize);
    expect(cell).toBeGreaterThan(0);
    const label = (text: string, transform: string) =>
      [...board.querySelectorAll<HTMLElement>('div')].find((div) => div.textContent === text && div.style.transform === transform)!;

    // The row number's right edge, a little more than a stone's radius left
    // of the first line.
    const row = label(String(size), 'translate(-100%, -50%)');
    const rightEdge = Number.parseFloat(row.style.left);
    expect((originX - rightEdge) / cell).toBeGreaterThan(0.5);
    expect((originX - rightEdge) / cell).toBeLessThan(0.65);
    expect(Number.parseFloat(row.style.top)).toBe(originY);

    // The column letter's top edge, the same distance below the last line.
    const column = label('A', 'translate(-50%, 0)');
    const topEdge = Number.parseFloat(column.style.top);
    const lastLine = originY + (size - 1) * cell;
    expect((topEdge - lastLine) / cell).toBeGreaterThan(0.5);
    expect((topEdge - lastLine) / cell).toBeLessThan(0.65);
    expect(Number.parseFloat(column.style.left)).toBe(originX);
  }, 30_000);
});
