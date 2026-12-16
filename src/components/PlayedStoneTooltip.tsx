import React from 'react';
import { createPortal } from 'react-dom';
import { getAnalysisTooltipHorizontal, getAnalysisTooltipTop } from '../utils/analysisTooltipPlacement';
import { getBoardTooltipPlacement } from '../utils/boardTooltipPlacement';

type Outside = { target: HTMLElement; left: number; top: number; width: number };

const TOOLTIP_CLASS = 'absolute z-[38] bg-[var(--ui-panel)] text-[var(--ui-text)] text-xs px-2 py-1 rounded-lg shadow-xl pointer-events-none border border-[var(--ui-border-strong)] w-max';

/**
 * "Move 12 · −1.2 pts · Alt-click to jump" for a stone under the pointer.
 *
 * It always hung on the board beside the stone, over the stones around it,
 * even where the board has a margin beside it. It now goes in that margin,
 * level with the stone, the way the candidate card does, and keeps to the
 * board only when there is no room off it.
 */
export function PlayedStoneTooltip({ boardRef, anchorX, anchorY, cellSize, boardWidth, boardHeight, moveNumber, children }: {
  boardRef: React.RefObject<HTMLDivElement | null>;
  anchorX: number;
  anchorY: number;
  cellSize: number;
  boardWidth: number;
  boardHeight: number;
  moveNumber: number;
  children: React.ReactNode;
}) {
  const cardRef = React.useRef<HTMLDivElement>(null);
  const [outside, setOutside] = React.useState<Outside | null>(null);

  React.useLayoutEffect(() => {
    const board = boardRef.current;
    const target = board?.closest<HTMLElement>('[data-board-tooltip-boundary]') ?? null;
    let next: Outside | null = null;
    if (board && target) {
      const bounds = target.getBoundingClientRect();
      const rect = board.getBoundingClientRect();
      const horizontal = getAnalysisTooltipHorizontal({
        boundaryWidth: bounds.width,
        boardLeft: rect.left - bounds.left,
        boardWidth: rect.width,
        boardHeight: rect.height,
        anchorX,
        anchorY,
        cellSize,
      });
      if (horizontal.outside) {
        const style = getComputedStyle(target);
        const height = cardRef.current?.getBoundingClientRect().height || 26;
        const top = getAnalysisTooltipTop(
          rect.top - bounds.top + anchorY,
          height,
          bounds.height,
          Math.max(8, Number.parseFloat(style.paddingTop) || 0),
          Math.max(8, Number.parseFloat(style.paddingBottom) || 0),
        );
        // A one-line chip: sit against the board rather than out at the
        // margin's far edge.
        const left = horizontal.left < rect.left - bounds.left
          ? rect.left - bounds.left - 12 - Math.min(horizontal.width, cardRef.current?.getBoundingClientRect().width || horizontal.width)
          : horizontal.left;
        next = { target, left, top, width: horizontal.width };
      }
    }
    setOutside((previous) => {
      if (!next) return previous ? null : previous;
      return previous
        && previous.target === next.target
        && Math.abs(previous.left - next.left) < 0.5
        && Math.abs(previous.top - next.top) < 0.5
        && previous.width === next.width
        ? previous
        : next;
    });
    // `outside` is here so the chip is measured again once it has moved into
    // the margin; the comparison above settles it on the second pass.
  }, [anchorX, anchorY, boardHeight, boardRef, boardWidth, cellSize, outside]);

  if (outside) {
    return createPortal(
      <div
        ref={cardRef}
        className={TOOLTIP_CLASS}
        style={{ left: outside.left, top: outside.top, maxWidth: outside.width }}
        data-stone-move-tooltip={moveNumber}
        data-tooltip-outside-board="true"
      >
        {children}
      </div>,
      outside.target,
    );
  }

  const placement = getBoardTooltipPlacement({ anchorX, anchorY, boardWidth, boardHeight, cellSize });
  return (
    <div
      ref={cardRef}
      className={TOOLTIP_CLASS}
      style={{ left: placement.left, top: placement.top, transform: placement.transform, maxWidth: placement.maxWidth }}
      data-stone-move-tooltip={moveNumber}
    >
      {children}
    </div>
  );
}
