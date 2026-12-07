// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { recordCanvas, renderBoard, stubLayout } from './helpers/renderBoard';

const s = () => useGameStore.getState();

beforeEach(() => {
  stubLayout();
  recordCanvas();
  s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 9, handicap: 0 });
  if (s().isEditMode) s().toggleEditMode();
  s().playMove(2, 2);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Hover the stone at C7 with a pointer of this kind; the readout it shows, if any. */
const hoverStone = (pointerType: string) => {
  const board = renderBoard();
  act(() => {
    fireEvent.pointerMove(board.surface, { ...board.at(2, 2), pointerType });
  });
  return board.container.querySelector('[data-stone-move-tooltip]')?.textContent ?? null;
};

describe('board hover feedback by pointer type', () => {
  // The hovered stone's move number was gated on `pointerType === 'mouse'`,
  // which also excluded a pen — an Apple Pencil or a Surface pen reports a
  // position without contact, so hovering a stone on a tablet gave nothing.
  // Pixel-diffed on an 80x80 clip around a played stone at 1440x900: a mouse
  // hover changed 759 pixels, a pen 0. Both change 759 now, and touch still
  // changes none, because there a "hover" is a press and the readout would
  // sit under the finger making it.
  it('shows the move number under a mouse', () => {
    expect(hoverStone('mouse')).toContain('Move 1');
  });

  it('treats a pen as a hovering pointer', () => {
    expect(hoverStone('pen')).toContain('Move 1');
  });

  it('treats touch as a press and shows nothing', () => {
    expect(hoverStone('touch')).toBeNull();
  });
});
