// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { MODAL_DIALOG_SELECTOR, scheduleThemeRepaint } from '../src/utils/canvasThemeRepaint';
import { recordCanvas, renderBoard, stubLayout } from './helpers/renderBoard';

/** Let the page run a few animation frames. */
const nextFrames = () =>
  act(async () => {
    for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });

/** A page with frames that run on demand and a body whose dialogs can change. */
function harness() {
  let nextFrame = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const observers: Array<{ callback: MutationCallback; disconnected: boolean }> = [];
  const page = { modal: false };
  const doc = {
    body: {} as HTMLElement,
    querySelector: (selector: string) => (selector === MODAL_DIALOG_SELECTOR && page.modal ? ({} as Element) : null),
  } as unknown as Pick<Document, 'querySelector' | 'body'>;
  class Observer {
    entry: { callback: MutationCallback; disconnected: boolean };
    constructor(callback: MutationCallback) {
      this.entry = { callback, disconnected: false };
      observers.push(this.entry);
    }
    observe() {}
    disconnect() { this.entry.disconnected = true; }
  }
  let repaints = 0;
  const flushFrames = () => {
    for (let i = 0; i < 4 && frames.size; i++) {
      const pending = [...frames.entries()];
      frames.clear();
      for (const [, callback] of pending) callback(0);
    }
  };
  const mutate = () => {
    for (const entry of observers) if (!entry.disconnected) entry.callback([], {} as MutationObserver);
  };
  const start = () => scheduleThemeRepaint({
    doc,
    frames: {
      requestAnimationFrame: (callback) => { frames.set(nextFrame, callback); return nextFrame++; },
      cancelAnimationFrame: (handle) => { frames.delete(handle); },
    },
    Observer,
    repaint: () => { repaints += 1; },
  });
  return { page, start, flushFrames, mutate, observers, repaints: () => repaints };
}

describe('board canvas theme redraw', () => {
  it('repaints for a new theme after the custom properties land', () => {
    const h = harness();
    h.start();
    expect(h.repaints()).toBe(0);
    h.flushFrames();
    expect(h.repaints()).toBe(1);
  });

  it('repaints under an open dialog, and again once it closes', () => {
    const h = harness();
    h.page.modal = true;
    h.start();
    h.flushFrames();
    // Settings is still open: the board already shows the new theme.
    expect(h.repaints()).toBe(1);
    h.mutate();
    h.flushFrames();
    expect(h.repaints()).toBe(1);
    // Closing it can clear an accelerated canvas: paint again.
    h.page.modal = false;
    h.mutate();
    h.flushFrames();
    expect(h.repaints()).toBe(2);
    expect(h.observers.every((entry) => entry.disconnected)).toBe(true);
  });

  it('is not held up by non-modal dialogs such as popovers', () => {
    expect(MODAL_DIALOG_SELECTOR).toBe('[role="dialog"][aria-modal="true"]');
    const h = harness();
    h.start();
    expect(h.observers).toHaveLength(0);
  });

  it('cancels pending work when the theme changes again', () => {
    const h = harness();
    h.page.modal = true;
    const stop = h.start();
    stop();
    h.flushFrames();
    expect(h.repaints()).toBe(0);
    expect(h.observers.every((entry) => entry.disconnected)).toBe(true);
  });

  it('is what the board uses, keyed to the resolved theme', async () => {
    stubLayout();
    const canvas = recordCanvas();
    useGameStore.getState().updateSettings({ uiTheme: 'noir' });
    const board = renderBoard();
    await nextFrames();
    const grid = Array.from(board.container.querySelectorAll('canvas')).find((element) => element.style.zIndex === '2')!;
    const gridPainted = () => canvas.calls.filter((call) => call.canvas === grid && call.method === 'stroke').length;
    const before = gridPainted();
    expect(before).toBeGreaterThan(0);

    act(() => useGameStore.getState().updateSettings({ uiTheme: 'light' }));
    // Not yet: the new theme's custom properties land with the next frame.
    expect(gridPainted()).toBe(before);
    await nextFrames();
    expect(gridPainted()).toBeGreaterThan(before);

    // Setting the theme it already has does not repaint the grid.
    const settled = gridPainted();
    act(() => useGameStore.getState().updateSettings({ uiTheme: 'light' }));
    await nextFrames();
    expect(gridPainted()).toBe(settled);
    cleanup();
    vi.restoreAllMocks();
  });
});
