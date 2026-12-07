// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

type HappyWindow = Window & { happyDOM: { setViewport: (size: { width: number; height: number }) => void } };
const setViewport = (width: number, height: number) => (window as unknown as HappyWindow).happyDOM.setViewport({ width, height });

beforeAll(async () => {
  setViewport(390, 844);
  await preloadLayout();
}, 60_000);

afterAll(() => {
  setViewport(1024, 768);
});

beforeEach(() => {
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({ regionOfInterest: null, isSelectingRegionOfInterest: false });
  });
});

afterEach(cleanup);

const s = () => useGameStore.getState();

/** Open the phone's Tools sheet and press one of its entries. */
async function pressTool(name: RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
  });
  const entry = screen.getByRole('button', { name });
  await act(async () => {
    fireEvent.click(entry);
  });
  await settle();
  return entry;
}

describe('region select on touch', () => {
  it('lets the same tools entry back out of the mode', async () => {
    // While selecting there is no region yet, so the Clear entry is not
    // rendered, and cancelling had exactly one way in: the Escape key. On
    // touch that made region select enterable but not leavable.
    await renderLayout();

    const start = await pressTool(/^Select region/);
    expect(start.getAttribute('aria-pressed')).toBe('false');
    expect(s().isSelectingRegionOfInterest).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    });
    expect(screen.queryByRole('button', { name: /^Clear region/ })).toBeNull();
    const cancel = screen.getByRole('button', { name: /^Cancel region select/ });
    expect(cancel.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      fireEvent.click(cancel);
    });
    expect(s().isSelectingRegionOfInterest).toBe(false);
  });

  it('still clears a finished region separately', async () => {
    // The two are different actions: cancel abandons the selection, clear
    // drops a region that already exists.
    await renderLayout();
    act(() => {
      s().setRegionOfInterest({ xMin: 2, xMax: 8, yMin: 2, yMax: 8 });
    });

    await pressTool(/^Clear region/);
    expect(s().regionOfInterest).toBeNull();
    expect(s().isSelectingRegionOfInterest).toBe(false);
  });
});
