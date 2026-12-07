import { act, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react';
import { Layout } from '../../src/components/Layout';
import { useGameStore } from '../../src/store/gameStore';
import { clearRecentGames } from '../../src/utils/recentGames';
import { answerWith } from './idleEngine';

/*
 * The whole app shell, rendered into happy-dom at a chosen viewport, for
 * tests that need what Layout wires together: the props it hands a panel,
 * the effects it runs, the handlers its buttons call.
 *
 * The engine must be replaced before Layout loads, so a test file using this
 * mocks the client at its top:
 *
 *   vi.mock('../src/engine/katago/client', async (importOriginal) =>
 *     (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal()));
 */

export interface Viewport {
  width: number;
  height: number;
}

export const DESKTOP_VIEWPORT: Viewport = { width: 1440, height: 900 };
export const PHONE_VIEWPORT: Viewport = { width: 390, height: 844 };

const FIRST_RUN_KEY = 'web-katrain:first-run:v1';

export const setViewport = (viewport: Viewport) => {
  (window as unknown as { happyDOM: { setViewport: (size: Viewport) => void } }).happyDOM.setViewport(viewport);
};

/**
 * Forget what an earlier render left behind -- the recovery copy, Recent
 * games, stored panel choices -- so the next one starts as a new tab would.
 */
export async function freshTab(): Promise<void> {
  localStorage.clear();
  sessionStorage.clear();
  await clearRecentGames();
}

/**
 * Render the app and wait for the shell the viewport selects: the desktop
 * dashboard, which loads as its own chunk, or the phone shell.
 */
export async function renderApp(viewport: Viewport = DESKTOP_VIEWPORT): Promise<RenderResult> {
  if (localStorage.getItem(FIRST_RUN_KEY) === null) localStorage.setItem(FIRST_RUN_KEY, 'skipped');
  setViewport(viewport);
  const result = render(<Layout />);
  const desktop = window.matchMedia('(min-width: 1024px) and (min-height: 500px)').matches;
  await waitFor(
    () => {
      const ready = desktop
        ? result.container.querySelector('.wk-dashboard')
        : !result.container.textContent?.includes('Loading workspace');
      if (!ready) throw new Error('the shell has not loaded');
    },
    { timeout: 10_000 },
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return result;
}

/**
 * Turn analysis mode on and give the current position a settled analysis the
 * way a search would: the engine answers (`settledAnalysis`) and the store
 * writes it onto the node.
 */
export async function analyzeCurrentPosition(): Promise<void> {
  const size = useGameStore.getState().board.length;
  const idle = answerWith(size);
  try {
    await act(async () => {
      // Analysis is only kept while analysis mode is on, as in the app.
      if (!useGameStore.getState().isAnalysisMode) useGameStore.getState().toggleAnalysisMode();
      await useGameStore.getState().runAnalysis({ force: true });
    });
  } finally {
    idle();
  }
}

/** Open the command palette with its shortcut and run the command with this label. */
export async function runPaletteCommand(label: string): Promise<void> {
  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
  });
  const option = await waitFor(() => {
    const match = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
      .find((element) => element.textContent?.includes(label));
    if (!match) throw new Error(`no palette command "${label}"`);
    return match;
  });
  await act(async () => {
    fireEvent.click(option);
  });
}
