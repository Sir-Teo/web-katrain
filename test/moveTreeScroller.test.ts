// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { flushFrames } from './helpers/layoutDom';
import { holdLayoutWorker, longGameSgf, type HeldLayoutWorker } from './helpers/moveTreeDom';

let worker: HeldLayoutWorker | null = null;
afterEach(() => {
  cleanup();
  worker?.restore();
  worker = null;
  vi.restoreAllMocks();
  act(() => useGameStore.getState().resetGame());
});

const load = (sgf: string) => act(() => {
  useGameStore.getState().loadGame(parseSgf(sgf));
  useGameStore.getState().jumpToNode(useGameStore.getState().rootNode);
});

const drawnLabels = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-move-tree-node="true"]')].map((node) => node.getAttribute('data-move-tree-node-label'));

/** The scroller, scrolled to `left` as far as the tree can tell. */
const scrollTo = async (scroller: HTMLElement, left: number) => {
  Object.defineProperty(scroller, 'scrollLeft', { configurable: true, value: left });
  await act(async () => {
    scroller.dispatchEvent(new Event('scroll'));
  });
  await flushFrames();
};

/**
 * The move tree's scroller is a different element before and after the
 * layout worker replies: the placeholder's shell, then a child of the real
 * shell. A mount-only effect bound its scroll listener to the placeholder and
 * never saw a scroll, so trees past the worker threshold (240 nodes) rendered
 * the first columns only, wherever the user scrolled.
 */
describe('MoveTree scroller', () => {
  it('draws what a scroll brings into view once the worker layout replaces the placeholder', async () => {
    worker = holdLayoutWorker();
    load(longGameSgf(250));
    const { container } = render(createElement(MoveTree));
    expect(container.textContent).toContain('Laying out move tree');

    worker.reply();
    await flushFrames();
    const scroller = container.querySelector<HTMLElement>('.move-tree-shell .overflow-auto')!;
    const before = drawnLabels(container);
    expect(before).toContain('Root');

    // Around move 200, at 22px a column: only what is in view is drawn.
    await scrollTo(scroller, 200 * 22 - 100);
    const after = drawnLabels(container);
    expect(after).not.toContain('Root');
    expect(after.length).toBeGreaterThan(0);
    expect(after.filter((label) => before.includes(label))).toEqual([]);
  });

  it('keeps the previous worker layout on screen while a new one is computed', async () => {
    worker = holdLayoutWorker();
    load(longGameSgf(250));
    const { container } = render(createElement(MoveTree));
    worker.reply();
    await flushFrames();
    const shell = container.querySelector('.move-tree-shell')!;

    // A new branch changes the tree's shape, so the worker is asked again.
    const asked = worker.requests.length;
    act(() => useGameStore.getState().playMove(15, 15));
    expect(worker.requests.length).toBe(asked + 1);
    // The tree stays drawn -- dropping to the placeholder would reset the
    // scroll and lose keyboard focus -- and says a layout is on its way.
    expect(container.textContent).not.toContain('Laying out move tree');
    expect(container.querySelector('.move-tree-shell')).toBe(shell);
    expect(shell.getAttribute('data-tree-layout')).toBe('working');
    expect(container.querySelector('.move-tree-layout-notice')?.textContent).toMatch(/^Laying out \d+ nodes$/);

    worker.reply();
    expect(shell.getAttribute('data-tree-layout')).toBe('worker');
  });

  it('centres on the current move, not on every layout recompute', async () => {
    worker = holdLayoutWorker();
    load(longGameSgf(250));
    const scroll = vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(() => undefined);
    render(createElement(MoveTree));
    worker.reply();
    expect(scroll).toHaveBeenCalled();
    scroll.mockClear();

    // Analysis bumps the tree version up to four times a second, and a new
    // branch elsewhere relays it out; neither moves the current move, and
    // neither may drag the tree back from wherever the user scrolled it.
    act(() => useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 })));
    act(() => {
      const { rootNode, jumpToNode, playMove } = useGameStore.getState();
      playMove(15, 15);
      jumpToNode(rootNode);
    });
    worker.reply();
    expect(scroll).not.toHaveBeenCalled();

    act(() => useGameStore.getState().navigateForward());
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});

describe('centring while scrubbing', () => {
  const behaviours = (scroll: { mock: { calls: unknown[][] } }) =>
    scroll.mock.calls.map((call) => (call[0] as ScrollToOptions).behavior);

  it('jumps instead of gliding when moves arrive faster than the animation', () => {
    // A smooth scroll is worth it for a deliberate step. Held down, each step
    // starts an animation the next interrupts, and every frame of every one of
    // them fires a scroll event that re-renders the tree.
    let clock = 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    load(longGameSgf(40));
    const scroll = vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(() => undefined);
    render(createElement(MoveTree));
    expect(scroll).toHaveBeenCalled();
    scroll.mockClear();
    const step = (ms: number) => {
      clock += ms;
      act(() => useGameStore.getState().navigateForward());
    };
    step(1000);
    step(100);
    step(249);
    step(250);
    expect(behaviours(scroll)).toEqual(['smooth', 'auto', 'auto', 'smooth']);
  });

  it('still asks for the reader’s preference when the step is deliberate', () => {
    let clock = 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const matchMedia = window.matchMedia.bind(window);
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
      query.includes('prefers-reduced-motion') ? ({ ...matchMedia(query), matches: true, media: query }) : matchMedia(query));
    load(longGameSgf(40));
    const scroll = vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(() => undefined);
    render(createElement(MoveTree));
    scroll.mockClear();
    clock += 1000;
    act(() => useGameStore.getState().navigateForward());
    expect(behaviours(scroll)).toEqual(['auto']);
  });
});
