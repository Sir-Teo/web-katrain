import type { ComponentProps } from 'react';
import { render } from '@testing-library/react';
import { GoBoard } from '../../src/components/GoBoard';

/*
 * GoBoard rendered into a DOM (happy-dom) against the real store, for tests
 * that drive it with pointer, touch and click events. happy-dom lays nothing
 * out, so the board sits at the page's origin and a point's client position is
 * the board's own origin plus whole cells, which the board publishes on its
 * data attributes.
 */

type BoardProps = ComponentProps<typeof GoBoard>;

export const renderGoBoard = (props: Partial<BoardProps> = {}) => {
  const view = render(
    <GoBoard hoveredMove={null} onHoverMove={() => undefined} pvUpToMove={null} uiMode="play" {...props} />,
  );
  const board = (): HTMLDivElement => {
    const element = view.container.querySelector<HTMLDivElement>('[data-board-snapshot="true"]');
    if (!element) throw new Error('no board element');
    return element;
  };
  /** Client coordinates of the intersection at column x, row y (unrotated). */
  const at = (x: number, y: number) => {
    const element = board();
    const cell = Number(element.dataset.boardCellSize);
    return {
      clientX: Number(element.dataset.boardOriginX) + x * cell,
      clientY: Number(element.dataset.boardOriginY) + y * cell,
    };
  };
  const rerender = (next: Partial<BoardProps> = {}) =>
    view.rerender(
      <GoBoard hoveredMove={null} onHoverMove={() => undefined} pvUpToMove={null} uiMode="play" {...props} {...next} />,
    );
  return { ...view, board, at, rerender };
};

/**
 * A TouchList for fireEvent.touch*: happy-dom keeps the array it is given, and
 * the board reads touches through `item()` and `length`.
 */
export const touchList = (...points: Array<{ clientX: number; clientY: number }>) => {
  const touches = points.map((point, identifier) => ({ identifier, ...point }));
  return Object.assign(touches, { item: (index: number) => touches[index] ?? null });
};
