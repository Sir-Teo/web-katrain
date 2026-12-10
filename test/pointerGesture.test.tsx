// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { gestureForPointer } from '../src/utils/pointerGesture';
import { findBoardSurface, preloadLayout, renderLayout } from './helpers/renderLayout';

beforeAll(preloadLayout, 60_000);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('gestureForPointer', () => {
  it('returns the gesture whose pointer matches', () => {
    const stroke = { pointerId: 7, kind: 'line' };

    expect(gestureForPointer(stroke, 7)).toBe(stroke);
    expect(gestureForPointer(stroke, 8)).toBeNull();
  });

  // `ref.current?.pointerId === e.pointerId` compares undefined to undefined
  // when nothing is in flight and the event carries no pointerId — the guard
  // passed and the branch dereferenced null, so a stray `pointerup` on the
  // board threw the whole canvas into the error boundary.
  it('does not treat a missing pointer id as a match for no gesture', () => {
    expect(gestureForPointer(null, undefined as unknown as number)).toBeNull();
    expect(gestureForPointer(undefined, undefined as unknown as number)).toBeNull();
  });

  it('lets the board shrug off pointer events that carry no pointer id', async () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message);
    window.addEventListener('error', onError);
    vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
    try {
      const app = await renderLayout();
      const { surface } = await findBoardSurface(app.container);
      // Every gesture the board tracks, with nothing in flight: a pen stroke,
      // a region drag and an edit drag, in and out of edit mode.
      for (const editMode of [false, true]) {
        act(() => useGameStore.setState({ isEditMode: editMode }));
        for (const type of ['pointermove', 'pointerup', 'pointercancel', 'pointerleave']) {
          act(() => {
            // A plain Event: no pointerId at all, as some synthetic and
            // compatibility events arrive.
            surface.dispatchEvent(new Event(type, { bubbles: true }));
          });
        }
      }
      act(() => useGameStore.setState({ isEditMode: false }));

      expect(errors).toEqual([]);
      expect(app.container.querySelector('[data-board-stones]')).toBe(surface);
    } finally {
      window.removeEventListener('error', onError);
    }
  });
});
