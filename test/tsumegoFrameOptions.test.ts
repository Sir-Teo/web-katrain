// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { TsumegoFrameModal } from '../src/components/TsumegoFrameModal';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import {
  TSUMEGO_FRAME_DEFAULT_MARGIN,
  TSUMEGO_FRAME_MAX_MARGIN,
  TSUMEGO_FRAME_MIN_MARGIN,
  clampTsumegoFrameMargin,
} from '../src/utils/tsumegoFrameOptions';

describe('clampTsumegoFrameMargin', () => {
  it('keeps a margin the frame can use', () => {
    expect(clampTsumegoFrameMargin(TSUMEGO_FRAME_MIN_MARGIN)).toBe(TSUMEGO_FRAME_MIN_MARGIN);
    expect(clampTsumegoFrameMargin(TSUMEGO_FRAME_MAX_MARGIN)).toBe(TSUMEGO_FRAME_MAX_MARGIN);
    expect(clampTsumegoFrameMargin(4)).toBe(4);
  });

  it('pulls anything outside the bounds back in', () => {
    expect(clampTsumegoFrameMargin(-5)).toBe(TSUMEGO_FRAME_MIN_MARGIN);
    expect(clampTsumegoFrameMargin(99)).toBe(TSUMEGO_FRAME_MAX_MARGIN);
  });

  it('rounds a slider value that arrives fractional', () => {
    expect(clampTsumegoFrameMargin(3.4)).toBe(3);
    expect(clampTsumegoFrameMargin(3.6)).toBe(4);
  });

  it('falls back rather than passing a non-number through', () => {
    // The frame does `iMin - margin` with no range of its own, so NaN here
    // would produce a frame at NaN and a board of nothing.
    expect(clampTsumegoFrameMargin(Number.NaN)).toBe(TSUMEGO_FRAME_DEFAULT_MARGIN);
    expect(clampTsumegoFrameMargin(Number.POSITIVE_INFINITY)).toBe(TSUMEGO_FRAME_DEFAULT_MARGIN);
  });
});

describe('the bounds are held where the module says they are', () => {
  // A black group in the top-left corner, walled by white: a problem to frame.
  const problem = '(;GM[1]FF[4]SZ[19]AB[aa][ba][ca][cb][bc]AW[da][db][dc][cc][cd][bd][ad])';

  const frameWith = (margin: number) => {
    act(() => {
      useGameStore.getState().resetGame();
      useGameStore.getState().loadGame(parseSgf(problem));
      useGameStore.getState().frameAsTsumego({ margin, koAllowed: false });
    });
    const { currentNode, regionOfInterest } = useGameStore.getState();
    return { setup: currentNode.properties, region: regionOfInterest };
  };

  afterAll(() => {
    act(() => {
      useGameStore.getState().resetGame();
    });
  });

  it('is applied by the store', () => {
    // The module's own comment calls itself shared by UI and store. It was not:
    // the dialog clamped and the store took whatever it was handed.
    const widest = frameWith(TSUMEGO_FRAME_MAX_MARGIN);
    expect(widest.setup?.AB?.length).toBeGreaterThan(0);
    expect(frameWith(99)).toEqual(widest);
    expect(frameWith(-5)).toEqual(frameWith(TSUMEGO_FRAME_MIN_MARGIN));
    expect(frameWith(Number.NaN)).toEqual(frameWith(TSUMEGO_FRAME_DEFAULT_MARGIN));
  });

  it('is applied by the dialog, when the field is left and when it applies', () => {
    const onApply = vi.fn();
    render(createElement(TsumegoFrameModal, { defaultMargin: 99, defaultKoAllowed: false, onClose: () => undefined, onApply }));
    const field = screen.getByLabelText<HTMLInputElement>('Distance of wall');
    expect(field.value).toBe(String(TSUMEGO_FRAME_MAX_MARGIN));

    fireEvent.change(field, { target: { value: '-3' } });
    fireEvent.blur(field);
    expect(field.value).toBe(String(TSUMEGO_FRAME_MIN_MARGIN));

    fireEvent.change(field, { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Frame position' }));
    expect(onApply).toHaveBeenCalledWith({ margin: TSUMEGO_FRAME_MAX_MARGIN, koAllowed: false });
    cleanup();
  });
});
