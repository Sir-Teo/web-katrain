/**
 * Repaint the board's canvases for a new theme: now, and again once any
 * modal dialog over it has closed.
 *
 * Theme changes usually happen under a blurred modal or tools sheet, and some
 * accelerated canvas implementations clear their backing stores when that
 * composited surface is removed -- hence the second paint. The first one used
 * to wait for every `role="dialog"` to leave the page, so the board kept the
 * old theme for as long as Settings stayed open, and for good while a
 * non-modal one (an engine popover, a docked panel) was on screen.
 */
type FrameApi = {
  requestAnimationFrame: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame: (handle: number) => void;
};

type ObserverConstructor = new (callback: MutationCallback) => Pick<MutationObserver, 'observe' | 'disconnect'>;

export const MODAL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]';

export function scheduleThemeRepaint(args: {
  doc: Pick<Document, 'querySelector' | 'body'>;
  frames: FrameApi;
  Observer: ObserverConstructor | null;
  repaint: () => void;
}): () => void {
  const { doc, frames, Observer, repaint } = args;
  let frame: number | null = null;
  let observer: Pick<MutationObserver, 'observe' | 'disconnect'> | null = null;

  // Two frames: the first lets the new theme's custom properties land.
  const schedule = () => {
    if (frame !== null) return;
    frame = frames.requestAnimationFrame(() => {
      frame = frames.requestAnimationFrame(() => {
        frame = null;
        repaint();
      });
    });
  };
  const modalOpen = () => !!doc.querySelector(MODAL_DIALOG_SELECTOR);

  schedule();
  if (modalOpen() && Observer && doc.body) {
    observer = new Observer(() => {
      if (modalOpen()) return;
      observer?.disconnect();
      observer = null;
      schedule();
    });
    observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'role'] });
  }

  return () => {
    observer?.disconnect();
    observer = null;
    if (frame !== null) frames.cancelAnimationFrame(frame);
    frame = null;
  };
}
