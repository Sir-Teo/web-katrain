// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { renderGoBoard, touchList } from './helpers/goBoardDom';
import { loadReviewedGameIntoStore } from './helpers/storeGame';

beforeEach(() => {
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({
      isAnalysisMode: false,
      isContinuousAnalysis: false,
      isEditMode: false,
      isSelectingRegionOfInterest: false,
      regionOfInterest: null,
    });
  });
});
afterEach(cleanup);

const store = () => useGameStore.getState();

describe('GoBoard touch safety', () => {
  it('cancels a second finger before it can become a board click', () => {
    const { board, at } = renderGoBoard();

    // A pinch that starts with two fingers down.
    fireEvent.touchStart(board(), { touches: touchList(at(3, 3), at(6, 6)), changedTouches: touchList(at(6, 6)) });
    fireEvent.click(board(), at(3, 3));
    expect(store().moveHistory).toHaveLength(0);

    // One finger, then a second joins mid-gesture.
    fireEvent.touchStart(board(), { touches: touchList(at(4, 4)), changedTouches: touchList(at(4, 4)) });
    fireEvent.touchMove(board(), { touches: touchList(at(4, 4), at(8, 8)), changedTouches: touchList(at(8, 8)) });
    fireEvent.click(board(), at(4, 4));
    expect(store().moveHistory).toHaveLength(0);

    // A finger lifts while another is still down.
    fireEvent.touchStart(board(), { touches: touchList(at(5, 5)), changedTouches: touchList(at(5, 5)) });
    fireEvent.touchEnd(board(), { touches: touchList(at(9, 9)), changedTouches: touchList(at(5, 5)) });
    fireEvent.click(board(), at(5, 5));
    expect(store().moveHistory).toHaveLength(0);
  });

  it('allows browser pinch zoom in play mode but locks touch behaviour while editing', () => {
    const view = renderGoBoard();
    const touchAction = () => view.board().style.touchAction;

    expect(touchAction()).toBe('pan-x pan-y pinch-zoom');
    expect(view.board().className).not.toContain('touch-none');

    act(() => store().toggleEditMode());
    expect(touchAction()).toBe('none');
    act(() => store().toggleEditMode());
    expect(touchAction()).toBe('pan-x pan-y pinch-zoom');

    act(() => store().startSelectRegionOfInterest());
    expect(touchAction()).toBe('none');
    act(() => store().cancelSelectRegionOfInterest());

    view.rerender({ scoringMode: true });
    expect(touchAction()).toBe('none');
  });

  it('ties analysis overlays to analysis mode and yields the board to temporary tools', () => {
    act(() => {
      loadReviewedGameIntoStore();
      store().navigateStart();
    });
    const view = renderGoBoard({ uiMode: 'analyze' });
    const hints = () => Number(view.board().dataset.analysisHintCount);

    // Cached analysis on the node is not enough: analysis mode owns the overlays.
    expect(store().currentNode.analysis).toBeTruthy();
    expect(hints()).toBe(0);

    // And it needs no live search to draw them.
    act(() => useGameStore.setState({ isAnalysisMode: true }));
    expect(store().isContinuousAnalysis).toBe(false);
    expect(hints()).toBeGreaterThan(0);

    // Each temporary tool clears them without touching the analysis-mode choice.
    act(() => store().toggleEditMode());
    expect(hints()).toBe(0);
    act(() => store().toggleEditMode());
    expect(hints()).toBeGreaterThan(0);

    act(() => store().startSelectRegionOfInterest());
    expect(hints()).toBe(0);
    act(() => store().cancelSelectRegionOfInterest());
    expect(hints()).toBeGreaterThan(0);

    view.rerender({ uiMode: 'analyze', scoringMode: true });
    expect(hints()).toBe(0);
    view.rerender({ uiMode: 'analyze', scoringMode: false });
    expect(hints()).toBeGreaterThan(0);
    expect(store().isAnalysisMode).toBe(true);
  });
});
