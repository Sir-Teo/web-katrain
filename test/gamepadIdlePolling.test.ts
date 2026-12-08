// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGamepadNavigation } from '../src/hooks/useGamepadNavigation';

const pad = {
  id: 'Test pad', index: 0, connected: true, mapping: 'standard', timestamp: 1,
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  axes: [0, 0, 0, 0],
} as unknown as Gamepad;

let pads: (Gamepad | null)[] = [];
const frames = () => {
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
  return vi.spyOn(window, 'requestAnimationFrame');
};
const nextFrames = () =>
  act(async () => {
    for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setTimeout(resolve, 20));
  });
const handlers = {
  previousMove: vi.fn(), nextMove: vi.fn(), previousBranch: vi.fn(), nextBranch: vi.fn(),
  back10: vi.fn(), forward10: vi.fn(), start: vi.fn(), end: vi.fn(),
} as unknown as Parameters<typeof useGamepadNavigation>[0]['handlers'];

afterEach(() => {
  vi.restoreAllMocks();
  pads = [];
});

describe('gamepad idle polling', () => {
  it('only schedules animation frames while a controller is connected', async () => {
    const requested = frames();
    const { result, unmount } = renderHook(() => useGamepadNavigation({ enabled: true, handlers }));

    // No controller: nothing wakes the main thread at the display's rate.
    await nextFrames();
    expect(requested).not.toHaveBeenCalled();
    expect(result.current.connected).toBe(false);

    // One arrives: polling starts and keeps going.
    pads = [pad];
    act(() => {
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    await nextFrames();
    expect(result.current).toMatchObject({ connected: true, name: 'Test pad', count: 1 });
    const whileConnected = requested.mock.calls.length;
    expect(whileConnected).toBeGreaterThan(1);

    // It leaves: polling stops.
    pads = [];
    act(() => {
      window.dispatchEvent(new Event('gamepaddisconnected'));
    });
    await nextFrames();
    const afterLeaving = requested.mock.calls.length;
    await nextFrames();
    expect(requested.mock.calls.length).toBe(afterLeaving);
    expect(result.current.connected).toBe(false);
    unmount();
  });

  it('starts polling at once for a controller already connected', async () => {
    pads = [pad];
    const requested = frames();
    const { result, unmount } = renderHook(() => useGamepadNavigation({ enabled: true, handlers }));

    await nextFrames();
    expect(requested).toHaveBeenCalled();
    expect(result.current.connected).toBe(true);

    // A pad that goes without a disconnect event stops the loop at its next
    // frame rather than leaving it running.
    pads = [];
    await nextFrames();
    const afterVanishing = requested.mock.calls.length;
    await nextFrames();
    expect(requested.mock.calls.length).toBe(afterVanishing);
    expect(result.current.connected).toBe(false);

    pads = [pad];
    act(() => {
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    await nextFrames();
    expect(requested.mock.calls.length).toBeGreaterThan(afterVanishing);
    unmount();
    const afterUnmount = requested.mock.calls.length;
    await nextFrames();
    expect(requested.mock.calls.length).toBe(afterUnmount);
  });
});
