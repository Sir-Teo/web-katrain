// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import {
  boardKeyboardCursorHandlesKey,
  getInitialBoardKeyboardCursor,
  moveBoardKeyboardCursor,
} from '../src/utils/boardKeyboardNavigation';
import { appStylesheet, DESKTOP } from './helpers/appStylesheet';
import { recordCanvas, renderBoard, stubLayout } from './helpers/renderBoard';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();
// Built once, outside any test's time limit: it runs Tailwind over src/.
const sheet = await appStylesheet();

describe('board keyboard navigation', () => {
  it('starts at the board center when there is no valid cursor', () => {
    expect(getInitialBoardKeyboardCursor(null, 19)).toEqual({ x: 9, y: 9 });
    expect(getInitialBoardKeyboardCursor({ x: 30, y: 3 }, 19)).toEqual({ x: 9, y: 9 });
    expect(getInitialBoardKeyboardCursor({ x: 2, y: 2 }, 9)).toEqual({ x: 2, y: 2 });
  });

  it('wraps movement across board edges', () => {
    expect(moveBoardKeyboardCursor({ x: 0, y: 0 }, 19, -1, 0)).toEqual({ x: 18, y: 0 });
    expect(moveBoardKeyboardCursor({ x: 18, y: 18 }, 19, 1, 1)).toEqual({ x: 0, y: 0 });
    expect(moveBoardKeyboardCursor(null, 9, 0, -1)).toEqual({ x: 4, y: 3 });
  });

  it('leaves the arrow keys to the app when the board was only clicked', () => {
    /**
     * The board is focusable, so a click focuses it -- and it was claiming
     * every arrow from that moment on, which is the app's move navigation.
     * Verified in a browser: after clicking an occupied point, ArrowRight never
     * reached `window` while `x`, the same command's other binding, still
     * stepped forward.
     */
    const clicked = { active: false, pointerFocused: true };
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ']) {
      expect(boardKeyboardCursorHandlesKey(key, clicked), key).toBe(false);
    }
  });

  it('raises the cursor on the first arrow when the board was tabbed to', () => {
    // Focus alone does not draw the cursor -- the first arrow is the only way
    // it ever appears -- so a keyboard user must keep these keys.
    const tabbed = { active: false, pointerFocused: false };
    expect(boardKeyboardCursorHandlesKey('ArrowRight', tabbed)).toBe(true);
    expect(boardKeyboardCursorHandlesKey('Enter', tabbed)).toBe(true);
  });

  it('keeps the keys once the cursor is up, however the board was focused', () => {
    for (const pointerFocused of [true, false]) {
      expect(boardKeyboardCursorHandlesKey('ArrowUp', { active: true, pointerFocused })).toBe(true);
      expect(boardKeyboardCursorHandlesKey(' ', { active: true, pointerFocused })).toBe(true);
    }
  });

  it('never claims a key the cursor does not drive', () => {
    for (const key of ['x', 'z', 'Escape', 'Tab', 'a', 'PageDown']) {
      expect(boardKeyboardCursorHandlesKey(key, { active: true, pointerFocused: false }), key).toBe(false);
    }
  });
});

describe('the rendered board and its keyboard cursor', () => {
  beforeEach(() => {
    stubLayout();
    recordCanvas();
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 9, handicap: 0 });
    if (s().isEditMode) s().toggleEditMode();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  type Board = ReturnType<typeof renderBoard>;
  const cursorMarker = (board: Board) => board.container.querySelector('[data-board-keyboard-cursor]');
  const inputMode = (board: Board) => board.surface.getAttribute('data-board-input-mode');

  /** A press of the mouse on a point, which focuses the board as a browser does. */
  const click = (board: Board) => {
    fireEvent.pointerDown(board.surface, { ...board.at(4, 4), button: 0, pointerType: 'mouse' });
    act(() => board.surface.focus());
  };
  const tabTo = (board: Board) => {
    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => board.surface.focus());
  };

  /**
   * A key pressed on the board, and who got it: `app` when it went on to
   * `window` uncancelled -- where the app's own shortcuts listen -- and
   * `board` when the board cancelled it and kept it to itself.
   */
  const press = (board: Board, key: string): 'app' | 'board' | 'neither' => {
    let reachedWindow = false;
    const listen = () => {
      reachedWindow = true;
    };
    window.addEventListener('keydown', listen);
    try {
      const notCancelled = fireEvent.keyDown(board.surface, { key });
      if (notCancelled && reachedWindow) return 'app';
      if (!notCancelled && !reachedWindow) return 'board';
      return 'neither';
    } finally {
      window.removeEventListener('keydown', listen);
    }
  };

  it('draws the keyboard cursor and ring for a keyboard user, and neither for a click', () => {
    const board = renderBoard();

    tabTo(board);
    expect(inputMode(board)).toBe('keyboard');
    expect(cursorMarker(board)).not.toBeNull();
    // happy-dom cannot split `2px solid var(--ui-accent)` into its parts;
    // the colour and the offset it can.
    expect(board.surface.style.outlineColor).toBe('var(--ui-accent)');
    expect(board.surface.style.outlineOffset).toBe('2px');

    act(() => board.surface.blur());
    click(board);
    expect(inputMode(board)).toBe('pointer');
    expect(cursorMarker(board)).toBeNull();
    expect(board.surface.style.outlineStyle).toBe('none');
    expect(board.surface.style.outlineOffset).toBe('');

    // The ring is the board's own, drawn for the keyboard cursor: nothing in
    // the stylesheet outlines the board for being focused, which would ring
    // it after a click as well.
    const focused = { ...DESKTOP, states: [':focus-visible', ':focus'] };
    for (const property of ['outline', 'outline-style', 'outline-width']) {
      expect(sheet.explain(board.surface, property, focused), property).toEqual([]);
    }
  });

  it('takes the arrows and Enter from the first press when the board was tabbed to', () => {
    const board = renderBoard();
    tabTo(board);

    expect(press(board, 'ArrowRight')).toBe('board');
    expect(cursorMarker(board)).not.toBeNull();
    expect(press(board, 'Enter')).toBe('board');
    expect(s().currentNode.gameState.moveHistory).toHaveLength(1);
  });

  it('leaves the arrows and Enter to the app after a click, press after press', () => {
    // The board kept no record of how it was focused once a key had cleared
    // it: the handler reset that record on its first line, so by the time the
    // arrow was weighed a clicked board looked like a tabbed one, and the
    // first arrow after a click moved a cursor instead of the game.
    const board = renderBoard();
    click(board);

    expect(press(board, 'ArrowRight')).toBe('app');
    // Only a key the board takes may forget the click: the second arrow, and
    // the arrows after keys the board ignores, are the app's too.
    expect(press(board, 'ArrowRight')).toBe('app');
    expect(press(board, 'x')).toBe('app');
    expect(press(board, 'ArrowDown')).toBe('app');
    expect(press(board, 'Escape')).toBe('app');
    expect(press(board, 'ArrowLeft')).toBe('app');
    expect(press(board, 'Enter')).toBe('app');
    expect(press(board, 'ArrowUp')).toBe('app');

    expect(inputMode(board)).toBe('pointer');
    expect(cursorMarker(board)).toBeNull();
    expect(s().currentNode.gameState.moveHistory).toHaveLength(0);
  });
});

describe('arrow keys on a rotated board', () => {
  const size = 19;
  const transforms = (rotation: number) => ({
    toDisplay: (x: number, y: number) =>
      rotation === 1 ? { x: size - 1 - y, y: x } : rotation === 2 ? { x: size - 1 - x, y: size - 1 - y } : rotation === 3 ? { x: y, y: size - 1 - x } : { x, y },
    toInternal: (x: number, y: number) =>
      rotation === 1 ? { x: y, y: size - 1 - x } : rotation === 2 ? { x: size - 1 - x, y: size - 1 - y } : rotation === 3 ? { x: size - 1 - y, y: x } : { x, y },
  });

  it('moves the cursor the way the key points on screen, at every rotation', async () => {
    const { stepBoardKeyboardCursorOnScreen } = await import('../src/utils/boardKeyboardNavigation');
    for (const rotation of [0, 1, 2, 3]) {
      const { toDisplay, toInternal } = transforms(rotation);
      const start = { x: 9, y: 5 };
      const before = toDisplay(start.x, start.y);
      const right = toDisplay(...Object.values(stepBoardKeyboardCursorOnScreen(start, size, 1, 0, toDisplay, toInternal)) as [number, number]);
      const down = toDisplay(...Object.values(stepBoardKeyboardCursorOnScreen(start, size, 0, 1, toDisplay, toInternal)) as [number, number]);
      expect({ rotation, dx: right.x - before.x, dy: right.y - before.y }).toEqual({ rotation, dx: 1, dy: 0 });
      expect({ rotation, dx: down.x - before.x, dy: down.y - before.y }).toEqual({ rotation, dx: 0, dy: 1 });
    }
  });
});
