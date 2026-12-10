// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createRef, useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PlayedStoneTooltip } from '../src/components/PlayedStoneTooltip';
import { useGameStore } from '../src/store/gameStore';
import { findBoardSurface, preloadLayout, renderLayout } from './helpers/renderLayout';

beforeAll(preloadLayout, 60_000);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

/**
 * A board inside a tooltip boundary, both at the sizes given, with the
 * tooltip shown once the board is on screen -- as a hover does.
 */
function BoardInBoundary({ boundary, board, hovered }: { boundary: DOMRect; board: DOMRect; hovered: boolean }) {
  const boardRef = useRef<HTMLDivElement>(null);
  return (
    <div
      data-board-tooltip-boundary="true"
      ref={(element) => { if (element) element.getBoundingClientRect = () => boundary; }}
    >
      <div
        ref={(element) => {
          if (!element) return;
          element.getBoundingClientRect = () => board;
          boardRef.current = element;
        }}
      >
        {hovered && (
          <PlayedStoneTooltip boardRef={boardRef} anchorX={300} anchorY={200} cellSize={30} boardWidth={board.width} boardHeight={board.height} moveNumber={12}>
            Move 12
          </PlayedStoneTooltip>
        )}
      </div>
    </div>
  );
}

const hoverStone = (boundary: DOMRect, board: DOMRect) => {
  const view = render(<BoardInBoundary boundary={boundary} board={board} hovered={false} />);
  view.rerender(<BoardInBoundary boundary={boundary} board={board} hovered />);
  return view;
};

describe('played-stone tooltip', () => {
  it('renders beside the stone until it can measure a margin to move into', () => {
    const html = renderToStaticMarkup(
      <PlayedStoneTooltip boardRef={createRef<HTMLDivElement>()} anchorX={100} anchorY={100} cellSize={20} boardWidth={400} boardHeight={400} moveNumber={12}>
        Move 12
      </PlayedStoneTooltip>
    );
    expect(html).toContain('data-stone-move-tooltip="12"');
    expect(html).toContain('Move 12');
    expect(html).not.toContain('data-tooltip-outside-board');
  });

  it('moves into the margin of the board’s tooltip boundary, as the candidate card does', () => {
    const { container } = hoverStone(rect(0, 0, 1400, 700), rect(400, 50, 600, 600));
    const tooltip = container.querySelector<HTMLElement>('[data-stone-move-tooltip="12"]')!;
    expect(tooltip.dataset.tooltipOutsideBoard).toBe('true');
    // Drawn in the boundary, not on the board, and clear of the board's edge.
    expect(tooltip.parentElement!.hasAttribute('data-board-tooltip-boundary')).toBe(true);
    const left = Number.parseFloat(tooltip.style.left);
    expect(left < 400 || left > 1000).toBe(true);
  });

  it('stays on the board when the boundary leaves no margin beside it', () => {
    const { container } = hoverStone(rect(0, 0, 600, 600), rect(0, 0, 600, 600));
    const tooltip = container.querySelector<HTMLElement>('[data-stone-move-tooltip="12"]')!;
    expect(tooltip.dataset.tooltipOutsideBoard).toBeUndefined();
    expect(tooltip.parentElement!.hasAttribute('data-board-tooltip-boundary')).toBe(false);
  });

  it('is what the board shows when a mouse rests on a played stone', async () => {
    const app = await renderLayout();
    act(() => {
      useGameStore.getState().playMove(3, 3);
    });
    const { surface, at } = await findBoardSurface(app.container);
    await waitFor(() => expect(surface.dataset.boardStoneCount).toBe('1'));
    fireEvent.pointerMove(surface, { pointerType: 'mouse', pointerId: 1, ...at(3, 3, useGameStore.getState().settings.showCoordinates) });

    const tooltip = await app.findByText('Move 1');
    expect(tooltip.closest('[data-stone-move-tooltip="1"]')).not.toBeNull();
  });
});
