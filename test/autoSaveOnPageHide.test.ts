// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { readAutoSavedGame } from '../src/utils/autoSave';
import { parseSgf } from '../src/utils/sgf';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const savedSgf = () => readAutoSavedGame()?.sgf ?? null;

/** Writes of the recovery copy, counted at the storage they go to. */
const countRecoveryWrites = () => {
  const setItem = vi.spyOn(localStorage, 'setItem');
  return () => setItem.mock.calls.filter(([key]) => String(key).includes('auto_saved_game')).length;
};

describe('recovery auto-save', () => {
  beforeEach(async () => {
    await freshTab();
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9])')));
    await renderApp();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('writes a pending save at once when the page is hidden or left', () => {
    // The half-second debounce alone lost an edit made just before a phone
    // or installed app was put away and killed.
    act(() => useGameStore.getState().playMove(2, 2));
    expect(savedSgf()).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(savedSgf()).toContain(';B[cc]');

    act(() => useGameStore.getState().playMove(6, 6));
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    delete (document as { visibilityState?: unknown }).visibilityState;
    expect(savedSgf()).toContain(';W[gg]');
  });

  it('still writes after the debounce when nothing hides the page', async () => {
    act(() => useGameStore.getState().playMove(2, 2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(savedSgf()).toContain(';B[cc]');
  });

  it('writes once per revision, however many lifecycle events arrive', () => {
    act(() => useGameStore.getState().playMove(2, 2));
    const writes = countRecoveryWrites();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(writes()).toBe(1);
  });

  it('writes the latest revision even when it arrives after the debounce already ran', async () => {
    // A note committed by a page-exit capture listener lands after this
    // revision's timer fired; the exit write must not take it as written.
    act(() => useGameStore.getState().playMove(2, 2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    act(() => {
      useGameStore.getState().setCurrentNodeNote('left on the way out');
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(savedSgf()).toContain('left on the way out');
  });

  it('stops listening once the app is gone', () => {
    cleanup();
    act(() => useGameStore.getState().playMove(2, 2));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(savedSgf()).toBeNull();
  });
});
