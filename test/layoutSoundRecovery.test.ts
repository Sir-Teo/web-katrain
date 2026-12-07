// @vitest-environment happy-dom
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { resetAudioContextForTests, resetSoundFailureReport, warmAudioContext } from '../src/utils/sound';
import { renderLayout } from './helpers/layoutDom';

vi.setConfig({ testTimeout: 30_000 });

const store = () => useGameStore.getState();
const NOTICE = 'Sound disabled because browser audio is unavailable.';

/** A browser whose audio device will not start. */
class BrokenAudioContext {
  constructor() {
    throw new Error('The audio device is busy');
  }
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', BrokenAudioContext);
  resetAudioContextForTests();
  act(() => {
    store().resetGame();
    store().updateSettings({ soundEnabled: true });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const playAMove = (x: number) => act(() => store().playMove(x, 3));

describe('layout sound recovery', () => {
  it('turns sound off and says why when the browser cannot play it', async () => {
    await renderLayout();
    playAMove(3);

    await waitFor(() => expect(store().settings.soundEnabled).toBe(false));
    await waitFor(() => expect(document.body.textContent).toContain(NOTICE));
  });

  it('reports again after the user turns sound back on', async () => {
    await renderLayout();
    playAMove(3);
    await waitFor(() => expect(store().settings.soundEnabled).toBe(false));

    act(() => store().updateSettings({ soundEnabled: true }));
    playAMove(5);
    await waitFor(() => expect(store().settings.soundEnabled).toBe(false));
  });

  it('stops listening when the shell goes away', async () => {
    const view = await renderLayout();
    view.unmount();
    // Whatever the shell's own mount reported is past; a new failure now has
    // no shell to turn sound off for.
    resetSoundFailureReport();
    act(() => store().updateSettings({ soundEnabled: true }));
    warmAudioContext();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(store().settings.soundEnabled).toBe(true);
  });
});
