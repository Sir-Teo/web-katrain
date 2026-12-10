// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Timer } from '../src/components/Timer';
import { useGameStore } from '../src/store/gameStore';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

// Regression guard: the clock's only mount used to sit behind a condition that
// could never be true — `mode === 'play' && !isMobile` inside RightPanel, which
// only ever renders on the non-desktop layout where `isMobile` is always true.
// A byo-yomi clock configured in New Game therefore never appeared anywhere,
// and because <Timer> owns the tick loop, the clock never ran at all.

const untimed = (() => {
  const { timerMainTimeMinutes, timerByoLengthSeconds, timerByoPeriods } = useGameStore.getState().settings;
  return { timerMainTimeMinutes, timerByoLengthSeconds, timerByoPeriods };
})();
/** One minute of main time, then five 30-second periods. */
const TIMED = { timerMainTimeMinutes: 1, timerByoLengthSeconds: 30, timerByoPeriods: 5 };

let removeSheets: () => void = () => undefined;
beforeAll(preloadLayout, 60_000);
beforeEach(() => {
  vi.stubGlobal('indexedDB', createFakeIdb().factory);
  localStorage.clear();
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.getState().updateSettings({ ...TIMED, soundEnabled: false });
    useGameStore.setState({ timerPaused: true });
  });
});
afterEach(() => {
  cleanup();
  removeSheets();
  removeSheets = () => undefined;
  vi.unstubAllGlobals();
  act(() => {
    useGameStore.getState().updateSettings(untimed);
    useGameStore.setState({ timerPaused: true });
    useGameStore.getState().resetGame();
    for (let i = 0; i < 10 && useGameStore.getState().notification; i += 1) useGameStore.getState().clearNotification();
  });
});
// Back to a desktop window with a mouse.
afterAll(() => installAppStylesheets()());

/** Window size and pointer, applied to what is already on screen. */
const resize = (width: number, height: number) => {
  removeSheets = installAppStylesheets({ viewport: { width, height }, touch: true });
  // happy-dom keeps computed styles until the document changes.
  document.body.appendChild(document.createElement('div')).remove();
};
const shown = (element: Element) => computed(element, 'display') !== 'none';

const clockIn = async (scope: () => Element | null): Promise<HTMLElement> =>
  waitFor(() => {
    const clock = scope()?.querySelector<HTMLElement>('.status-bar-timer');
    expect(clock).toBeTruthy();
    return clock!;
  }, { timeout: 10_000 });

describe('game clock is mounted', () => {
  it('renders in the desktop dashboard, and runs', async () => {
    const app = await renderLayout();
    await settle(5);
    // Past the start strip an empty board shows, to the game facts.
    act(() => useGameStore.getState().playMove(3, 3));
    const clock = await clockIn(() => app.container.querySelector('.wk-dashboard .gamestrip'));
    const reading = () => clock.querySelector('.status-bar-item')!.textContent;
    expect(reading()).toBe('1:00');
    act(() => within(clock).getByRole('button', { name: 'Resume timer' }).click());
    // The clock owns its tick loop: a mounted clock spends the player's time.
    await waitFor(() => expect(reading()).toBe('0:59'), { timeout: 3_000 });
    expect(within(clock).getByRole('button', { name: 'Pause timer' })).toBeTruthy();
  }, 30_000);

  it('renders in the narrow-layout right panel, ungated by an impossible check', async () => {
    resize(390, 844);
    await renderLayout();
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Tree' }, { timeout: 10_000 }));
    });
    const header = () => document.querySelector(".mobile-panel-header[data-mobile-panel-tab='tree']");
    const clock = await clockIn(header);
    expect(clock.textContent).toContain('1:00');
  }, 30_000);

  it('renders on the phone board tab, not only behind a panel that is closed there', async () => {
    // The right panel's header was the clock's only mobile home, and that
    // header is closed while you are on the board playing — so a timed game
    // showed no clock at all until you navigated away from the board.
    resize(390, 844);
    await renderLayout();
    await settle(5);
    const slot = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-mobile-top-timer="true"]');
      expect(found).toBeTruthy();
      return found!;
    }, { timeout: 10_000 });
    const clock = await clockIn(() => slot);
    const pause = clock.querySelector('.status-bar-button')!;
    expect(pause.getAttribute('aria-label')).toBe('Resume timer');

    // Progressive shedding: the pause target goes first, the reading last.
    // The threshold covers every phone width rather than a measured limit,
    // because the reading is elastic — "1:00 x25" at the large density
    // overran a 390px bar that the default "0:30 x5" cleared by 2px.
    resize(480, 900);
    expect(shown(slot)).toBe(true);
    expect(shown(pause)).toBe(true);
    resize(430, 900);
    expect(shown(slot)).toBe(true);
    expect(shown(pause)).toBe(false);
    resize(340, 700);
    expect(shown(slot)).toBe(false);
  }, 30_000);

  it('sheds the pause target from the tree tab header on a phone', async () => {
    // The tree tab's panel header carries first/last navigation and the view
    // toggle beside the clock, and the pause target pushed the reading past
    // the right edge at 320px and 340px.
    resize(390, 844);
    await renderLayout();
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Tree' }, { timeout: 10_000 }));
    });
    const clock = await clockIn(() => document.querySelector(".mobile-panel-header[data-mobile-panel-tab='tree']"));
    const pause = clock.querySelector('.status-bar-button')!;
    expect(shown(clock)).toBe(true);
    expect(shown(pause)).toBe(false);
    resize(480, 900);
    expect(shown(pause)).toBe(true);
  }, 30_000);

  it('hides the status chip entirely when no time control is set', () => {
    act(() => useGameStore.getState().updateSettings(untimed));
    const { container, rerender } = render(<Timer variant="status" />);
    expect(container.innerHTML).toBe('');
    act(() => useGameStore.getState().updateSettings(TIMED));
    rerender(<Timer variant="status" />);
    expect(container.querySelector('.status-bar-timer')).toBeTruthy();
  });
});
