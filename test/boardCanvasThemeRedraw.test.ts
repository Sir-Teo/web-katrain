import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MODAL_DIALOG_SELECTOR, scheduleThemeRepaint } from '../src/utils/canvasThemeRepaint';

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

  it('is what the board uses, keyed to the resolved theme', () => {
    const boardSource = readFileSync('src/components/GoBoard.tsx', 'utf8');
    expect(boardSource).toContain('useResolvedUiTheme(settings.uiTheme)');
    expect(boardSource).toContain('useEffect(() => scheduleThemeRepaint({');
    expect(boardSource).toContain('}), [resolvedUiTheme]);');
    expect(boardSource).toContain('[boardHeight, boardWidth, canvasThemeVersion]');
  });
});
