// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { renderGoBoard } from './helpers/goBoardDom';

beforeEach(() => {
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({ isAnalysisMode: false, isEditMode: false, isSelectingRegionOfInterest: false, regionOfInterest: null });
  });
});
afterEach(cleanup);

const store = () => useGameStore.getState();
const stoneAt = (x: number, y: number) => store().board[y]?.[x] ?? null;

describe('board pointer gestures', () => {
  it('suppresses the click that follows a region-of-interest drag', () => {
    // A drag that starts and ends on the board still produces a click, so
    // finishing a region selection also played a stone at the release point:
    // measured move count 0 -> 1, with the game left unsaved on a new branch.
    const { board, at } = renderGoBoard();
    act(() => store().startSelectRegionOfInterest());

    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, pointerType: 'mouse', ...at(2, 2) });
    fireEvent.pointerMove(board(), { pointerId: 1, pointerType: 'mouse', ...at(5, 6) });
    fireEvent.pointerUp(board(), { pointerId: 1, pointerType: 'mouse', ...at(5, 6) });
    fireEvent.click(board(), at(5, 6));

    expect(store().regionOfInterest).toEqual({ xMin: 2, xMax: 5, yMin: 2, yMax: 6 });
    expect(store().moveHistory).toHaveLength(0);
    expect(stoneAt(5, 6)).toBe(null);

    // The flag is for that one click: the next one plays.
    fireEvent.pointerDown(board(), { button: 0, pointerId: 2, pointerType: 'mouse', ...at(5, 6) });
    fireEvent.click(board(), at(5, 6));
    expect(store().moveHistory).toHaveLength(1);
  });

  it('suppresses it after a setup drag, which already placed the stones', () => {
    const { board, at } = renderGoBoard();
    act(() => {
      store().toggleEditMode();
      store().setEditTool('setup-black');
    });

    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, pointerType: 'mouse', ...at(2, 2) });
    fireEvent.pointerMove(board(), { pointerId: 1, pointerType: 'mouse', ...at(2, 3) });
    fireEvent.pointerMove(board(), { pointerId: 1, pointerType: 'mouse', ...at(2, 4) });
    fireEvent.pointerUp(board(), { pointerId: 1, pointerType: 'mouse', ...at(2, 4) });
    // Applied again, this click would toggle the last stone back off.
    fireEvent.click(board(), at(2, 4));

    expect([stoneAt(2, 2), stoneAt(2, 3), stoneAt(2, 4)]).toEqual(['black', 'black', 'black']);
  });

  it('suppresses it after a region-count drag and a pen stroke', () => {
    const { board, at } = renderGoBoard();
    act(() => {
      store().toggleEditMode();
      store().setEditTool('region-count');
    });
    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, pointerType: 'mouse', ...at(1, 1) });
    fireEvent.pointerMove(board(), { pointerId: 1, pointerType: 'mouse', ...at(4, 4) });
    fireEvent.pointerUp(board(), { pointerId: 1, pointerType: 'mouse', ...at(4, 4) });
    fireEvent.click(board(), at(4, 4));

    act(() => store().setEditTool('draw-pen'));
    fireEvent.pointerDown(board(), { button: 0, pointerId: 2, pointerType: 'pen', ...at(6, 6) });
    fireEvent.pointerMove(board(), { pointerId: 2, pointerType: 'pen', ...at(8, 8) });
    fireEvent.pointerUp(board(), { pointerId: 2, pointerType: 'pen', ...at(8, 8) });
    fireEvent.click(board(), at(8, 8));

    // Leave edit mode: a click that got through would have been a stone.
    act(() => store().toggleEditMode());
    expect(store().board.flat().filter(Boolean)).toHaveLength(0);
    expect(store().moveHistory).toHaveLength(0);
  });

  it('suppresses it after a right-click mark', () => {
    const { board, at } = renderGoBoard();
    fireEvent.contextMenu(board(), at(3, 3));
    fireEvent.click(board(), at(3, 3));
    expect(store().moveHistory).toHaveLength(0);
  });
});

describe('pass marker', () => {
  it('is not drawn over the board while the game is being counted', () => {
    // The marker is 22.7% of the board at 0.7 alpha, so on a 9x9 it covers the
    // middle intersections. Clicks already pass through it; sight does not, and
    // scoring is when the board most needs reading -- a beginner has to decide
    // whether the group under it is dead. Measured live: absent while scoring,
    // back at 156px on a 690px board once Done is pressed.
    act(() => store().passTurn());
    const view = renderGoBoard();
    const marker = () => [...view.board().querySelectorAll('div')].find((el) => el.textContent === 'Pass') ?? null;
    expect(marker()).not.toBe(null);

    view.rerender({ scoringMode: true });
    expect(marker()).toBe(null);

    // It has to follow the mode, not wait for something else to move the board.
    view.rerender({ scoringMode: false });
    expect(marker()).not.toBe(null);
  });
});
