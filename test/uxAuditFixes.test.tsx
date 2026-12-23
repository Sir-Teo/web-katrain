// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewGraph } from '../src/components/layout/ReviewGraph';
import { useGameStore } from '../src/store/gameStore';
import { getShortcutBindings, SHORTCUT_DEFINITIONS } from '../src/utils/shortcuts';
import { getScoreWinrateGraphTheme } from '../src/utils/scoreWinrateGraphTheme';
import { parseSgf } from '../src/utils/sgf';
import { recordCanvas, renderBoard, stubLayout, type RenderedBoard } from './helpers/renderBoard';

const s = () => useGameStore.getState();
const moves = () => s().currentNode.gameState.moveHistory.length;

beforeEach(() => {
  stubLayout();
  recordCanvas();
  act(() => s().resetGame());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  act(() => { useGameStore.setState({ reviewOffer: null }); });
});

const tap = (board: RenderedBoard, x: number, y: number) => {
  const touch = { identifier: 1, ...board.at(x, y), target: board.surface };
  const list = (...items: (typeof touch)[]) => Object.assign(items, { item: (i: number) => items[i] ?? null });
  act(() => {
    fireEvent.pointerDown(board.surface, { ...board.at(x, y), pointerType: 'touch', button: 0 });
    fireEvent.touchStart(board.surface, { touches: list(touch), changedTouches: list(touch) });
    fireEvent.touchEnd(board.surface, { touches: list(), changedTouches: list(touch) });
  });
};

describe('keyboard focus', () => {
  it('leaves Tab to the browser: no command takes it by default', () => {
    expect(SHORTCUT_DEFINITIONS.filter((d) => d.defaultBindings.some((b) => b.key === 'Tab'))).toEqual([]);
    expect(getShortcutBindings('toggle-analysis', {})).toMatchObject([{ key: 'a', shift: true }]);
  });

  it('shows no keyboard cursor when code focuses the board after a touch', () => {
    const board = renderBoard({ uiMode: 'play' });
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    act(() => board.surface.focus());
    expect(board.surface.dataset.boardInputMode).toBe('pointer');

    act(() => board.surface.blur());
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => board.surface.focus());
    expect(board.surface.dataset.boardInputMode).toBe('keyboard');
  });
});

describe('tap to place', () => {
  it('places the stone however long the second tap takes', () => {
    vi.useFakeTimers();
    const board = renderBoard({ uiMode: 'play' });
    tap(board, 3, 3);
    expect(moves()).toBe(0);
    act(() => { vi.advanceTimersByTime(60_000); });
    tap(board, 3, 3);
    expect(moves()).toBe(1);
  });

  it('forgets the ghost stone when the position changes', () => {
    const board = renderBoard({ uiMode: 'play' });
    tap(board, 3, 3);
    act(() => { s().playMove(10, 10); s().playMove(11, 11); });
    tap(board, 3, 3);
    expect(moves()).toBe(2);
  });
});

describe('the offer to review', () => {
  it('stays out of the way while another tab or focus mode is in front', () => {
    act(() => { useGameStore.setState({ reviewOffer: s().rootNode.id }); });
    expect(renderBoard().container.querySelector('[data-review-offer]')).not.toBeNull();
    cleanup();
    expect(renderBoard({ hideReviewOffer: true }).container.querySelector('[data-review-offer]')).toBeNull();
  });
});

describe('the graph on the phone Review tab', () => {
  it('appears once a move has been analysed, with swatches in the line colours', () => {
    act(() => { s().updateSettings({ uiTheme: 'kaya' }); });
    act(() => { s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg];B[cg])')); });
    const { container, rerender } = render(<ReviewGraph />);
    expect(container.innerHTML).toBe('');

    act(() => {
      const node = s().rootNode.children[0]!;
      node.analysis = { rootWinRate: 0.6, rootScoreLead: 2, moves: [], territory: [], rootVisits: 8 } as unknown as typeof node.analysis;
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
    });
    rerender(<ReviewGraph />);
    expect(container.querySelector('[data-analysis-score-winrate-graph="true"]')).not.toBeNull();
    const theme = getScoreWinrateGraphTheme('kaya');
    const swatch = (key: string) => container.querySelector<HTMLElement>(`[data-graph-swatch="${key}"]`)!.style.background;
    expect(swatch('score')).toBe(theme.scoreColor);
    expect(swatch('winrate')).toBe(theme.winrateColor);

    const score = container.querySelector('[data-graph-swatch="score"]')!.closest('button')!;
    fireEvent.click(score);
    expect(score.getAttribute('aria-pressed')).toBe('false');
  });
});
