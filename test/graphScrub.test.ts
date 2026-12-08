// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScoreWinrateGraph } from '../src/components/ScoreWinrateGraph';
import { useGameStore } from '../src/store/gameStore';
import { indexAtGraphX } from '../src/utils/graphScrub';
import { loadReviewedGameIntoStore } from './helpers/storeGame';

const at = (clientX: number, count = 41) => indexAtGraphX({ clientX, left: 100, width: 400, count });

describe('reading a move off a point on the graph', () => {
  it('maps the ends to the ends', () => {
    expect(at(100)).toBe(0);
    expect(at(500)).toBe(40);
  });

  it('maps the middle to the middle', () => {
    expect(at(300)).toBe(20);
  });

  it('rounds to the nearest point rather than the one before', () => {
    // One step is 10px here; 306 is nearer point 21 than 20.
    expect(at(306)).toBe(21);
    expect(at(304)).toBe(20);
  });

  it('clamps to the ends outside the box, rather than stopping', () => {
    // A drag holds the pointer captured, so the finger leaves the box
    // routinely; past the right edge it should sit on the last move.
    expect(at(0)).toBe(0);
    expect(at(99)).toBe(0);
    expect(at(501)).toBe(40);
    expect(at(5000)).toBe(40);
  });

  it('returns nothing when there is nothing to divide by', () => {
    // A box that has not been laid out, and a graph of one point.
    expect(indexAtGraphX({ clientX: 100, left: 100, width: 0, count: 41 })).toBe(null);
    expect(indexAtGraphX({ clientX: 100, left: 100, width: 400, count: 1 })).toBe(null);
    expect(indexAtGraphX({ clientX: NaN, left: 100, width: 400, count: 41 })).toBe(null);
  });
});

/*
 * The graph drawn from the reviewed twelve-move game, at its end. happy-dom
 * lays nothing out, so the plot is given a 150px box: with the graph's minimum
 * span of 15 intervals, every 10px is one move.
 */
const renderGraph = () => {
  const view = render(createElement(ScoreWinrateGraph, { showScore: true, showWinrate: true }));
  const box = view.container.querySelector<HTMLElement>('[data-analysis-score-winrate-graph="true"]')!;
  const svg = box.querySelector('svg')!;
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 150, height: 60, right: 150, bottom: 60, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  box.setPointerCapture = vi.fn();
  box.releasePointerCapture = vi.fn();
  const preview = () => box.getAttribute('aria-valuetext') ?? '';
  return { ...view, box, preview };
};

let line: ReturnType<typeof loadReviewedGameIntoStore>;
const moveNumber = () => useGameStore.getState().currentNode.gameState.moveHistory.length;

beforeEach(() => {
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({ isAnalysisMode: false });
    line = loadReviewedGameIntoStore();
    useGameStore.getState().navigateEnd();
  });
});
afterEach(cleanup);

describe('a finger can scrub the graph, not just a pointer', () => {
  it('runs a touch drag along the graph and lands where the finger lifts', () => {
    // Mouse-only listeners meant a tap worked -- browsers synthesise a
    // mousemove before the click -- but the gesture the graph is shaped for,
    // running along it to scan the game, did nothing on a touch screen.
    const { box, preview } = renderGraph();
    expect(moveNumber()).toBe(12);

    fireEvent.pointerDown(box, { pointerId: 7, pointerType: 'touch', clientX: 20 });
    expect(preview()).toMatch(/^Move 2\b/);
    fireEvent.pointerMove(box, { pointerId: 7, pointerType: 'touch', clientX: 50 });
    expect(preview()).toMatch(/^Move 5\b/);
    // Previewing is not choosing: the board stays put until the finger lifts.
    expect(moveNumber()).toBe(12);

    fireEvent.pointerUp(box, { pointerId: 7, pointerType: 'touch', clientX: 50 });
    expect(moveNumber()).toBe(5);
    expect(useGameStore.getState().currentNode.id).toBe(line[5]!.id);
    // The marker goes back to the current move: nothing rests on a touch screen.
    expect(preview()).toBe('Move 5');
  });

  it('follows the finger outside the box, holding the pointer while it does', () => {
    const { box, preview } = renderGraph();
    fireEvent.pointerDown(box, { pointerId: 3, pointerType: 'touch', clientX: 30 });
    expect(box.setPointerCapture).toHaveBeenCalledWith(3);

    // Past the right edge it sits on the last move rather than stopping.
    fireEvent.pointerMove(box, { pointerId: 3, pointerType: 'touch', clientX: 900 });
    expect(preview()).toMatch(/^Move 12\b/);
    fireEvent.pointerMove(box, { pointerId: 3, pointerType: 'touch', clientX: 10 });
    fireEvent.pointerUp(box, { pointerId: 3, pointerType: 'touch', clientX: 10 });
    expect(box.releasePointerCapture).toHaveBeenCalledWith(3);
    expect(moveNumber()).toBe(1);
  });

  it('does not move when the browser takes the gesture for a scroll', () => {
    // A cancel is the browser claiming the drag, not a choice of move: landing
    // where the finger first touched sent a scroll that began on the graph to
    // move 4 of 16.
    const { box } = renderGraph();
    fireEvent.pointerDown(box, { pointerId: 4, pointerType: 'touch', clientX: 40 });
    fireEvent.pointerCancel(box, { pointerId: 4, pointerType: 'touch', clientX: 40 });
    expect(box.releasePointerCapture).toHaveBeenCalledWith(4);
    fireEvent.pointerUp(box, { pointerId: 4, pointerType: 'touch', clientX: 40 });
    expect(moveNumber()).toBe(12);
  });

  it('previews on movement for a mouse, and only under a finger for touch', () => {
    // There is no hovering on a touch screen, and previewing whatever the page
    // scrolled under would be noise.
    const { box, preview } = renderGraph();
    fireEvent.pointerMove(box, { pointerId: 1, pointerType: 'touch', clientX: 30 });
    expect(preview()).toBe('Move 12');

    fireEvent.pointerMove(box, { pointerId: 2, pointerType: 'mouse', clientX: 30 });
    expect(preview()).toMatch(/^Move 3\b/);
    // A mouse press is a click, not the start of a scrub.
    fireEvent.pointerDown(box, { pointerId: 2, pointerType: 'mouse', clientX: 30 });
    expect(box.setPointerCapture).not.toHaveBeenCalled();
    fireEvent.click(box, { clientX: 30 });
    expect(moveNumber()).toBe(3);
  });

  it('lets the panel keep scrolling vertically while the drag is horizontal', () => {
    // Without a touch-action the browser claims the horizontal gesture and the
    // drag never arrives; `none` would take the panel's scroll away with it.
    const { box } = renderGraph();
    expect(box.style.touchAction).toBe('pan-y');
  });
});
