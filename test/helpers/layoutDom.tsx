import { act, render, waitFor } from '@testing-library/react';
import { Layout } from '../../src/components/Layout';
import { FIRST_RUN_STORAGE_KEY } from '../../src/utils/firstRun';

/*
 * The whole app shell, rendered into happy-dom against the real stores. For
 * tests that need the shell's own wiring -- what a key, a gamepad or a menu
 * does with the panels and dialogs around the board -- rather than one
 * component's. happy-dom lays nothing out; its default window (1024x768) is
 * the desktop shell, and `setViewport` to a phone's size before rendering
 * gives the phone one.
 */

type HappyDomWindow = { happyDOM: { setViewport(viewport: { width: number; height: number }): void } };

/** Resize happy-dom's window; the shell picks phone or desktop from it when it mounts. */
export const setViewport = (width: number, height: number) => {
  (window as unknown as HappyDomWindow).happyDOM.setViewport({ width, height });
};

/** happy-dom's own default, the desktop shell. */
export const resetViewport = () => setViewport(1024, 768);

/** Render the shell as a returning visitor sees it: no first-run question. */
export const renderLayout = async () => {
  window.localStorage.setItem(FIRST_RUN_STORAGE_KEY, 'skipped');
  const view = render(<Layout />);
  // The desktop dashboard and the board come in a lazy chunk.
  await waitFor(() => {
    if (!view.container.querySelector('[data-board-snapshot="true"]')) throw new Error('the board has not mounted');
  }, { timeout: 15_000 });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return view;
};

/** Let animation frames and timers queued by the shell run. */
export const flushFrames = async (ms = 50) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};
