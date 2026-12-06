import { getBoardTooltipPlacement } from './boardTooltipPlacement';

const EDGE_RESERVE = 36;
const MIN_WIDTH = 120;
const MAX_WIDTH = 240;

/** Prefer the board's side margins while keeping the panel handles clear. */
export function getAnalysisTooltipHorizontal(args: {
  boundaryWidth: number;
  boardLeft: number;
  boardWidth: number;
  boardHeight: number;
  anchorX: number;
  anchorY: number;
  cellSize: number;
  minimumWidth?: number;
  maximumWidth?: number;
}): { left: number; width: number; outside: boolean } {
  const { boundaryWidth, boardLeft, boardWidth, anchorX, cellSize, minimumWidth = MIN_WIDTH, maximumWidth = MAX_WIDTH } = args;
  // Clear of the candidate's own stone (radius about half a cell), so the
  // card beside it never clips the point it describes.
  const gap = Math.max(12, cellSize * 0.5 + 2);
  // Outside the board the stones are already clear of the card. Large cells
  // on a 5x5 must not consume otherwise usable side space.
  const outsideGap = 12;
  const room = {
    left: boardLeft - outsideGap - EDGE_RESERVE,
    right: boundaryWidth - boardLeft - boardWidth - outsideGap - EDGE_RESERVE,
  };
  const preferred = anchorX >= boardWidth / 2 ? 'right' : 'left';
  const other = preferred === 'left' ? 'right' : 'left';
  const side = room[preferred] >= minimumWidth ? preferred : room[other] >= minimumWidth ? other : null;
  if (side) {
    const width = Math.min(maximumWidth, room[side]);
    return { left: side === 'left' ? boardLeft - outsideGap - width : boardLeft + boardWidth + outsideGap, width, outside: true };
  }
  const inside = getBoardTooltipPlacement(args);
  const width = Math.min(Math.max(minimumWidth, inside.maxWidth), boundaryWidth - 16);
  const left = boardLeft + (anchorX > boardWidth * 0.58 ? anchorX - gap - width : anchorX + gap);
  return { left: Math.max(8, Math.min(left, boundaryWidth - width - 8)), width, outside: false };
}

export function getAnalysisTooltipTop(anchorY: number, height: number, boundaryHeight: number, topInset = 8, bottomInset = 8): number {
  return Math.max(topInset, Math.min(anchorY - height / 2, boundaryHeight - height - bottomInset));
}

type Point = { x: number; y: number };
type Rect = { left: number; top: number; width: number; height: number };

/** Stones whose disc the card would cover, the candidate itself counting double. */
export function countCoveredStones(card: Rect, stones: readonly Point[], radius: number, anchor?: Point): number {
  const covers = (point: Point) => {
    const nearestX = Math.max(card.left, Math.min(point.x, card.left + card.width));
    const nearestY = Math.max(card.top, Math.min(point.y, card.top + card.height));
    return (point.x - nearestX) ** 2 + (point.y - nearestY) ** 2 < radius ** 2;
  };
  let covered = stones.reduce((count, point) => count + (covers(point) ? 1 : 0), 0);
  if (anchor && covers(anchor)) covered += 2;
  return covered;
}

/**
 * Where a card that has to sit over the board goes, so the line it describes
 * stays visible.
 *
 * With no side margin (1024x768 has none) the card hung beside its candidate,
 * which is exactly where the continuation is played out: it covered five of a
 * seven-move line. The spot beside the candidate is still first choice; when
 * it covers stones, the card tries the room above and below the board, the
 * other side of the candidate, above and below it, and the corners, and takes
 * the first that covers the fewest.
 */
export function chooseAnalysisTooltipPosition(args: {
  boundaryWidth: number;
  boundaryHeight: number;
  topInset: number;
  bottomInset: number;
  width: number;
  height: number;
  preferred: { left: number; top: number };
  anchor: Point;
  board: Rect;
  stones: readonly Point[];
  cellSize: number;
}): { left: number; top: number; covered: number } {
  const { boundaryWidth, boundaryHeight, topInset, bottomInset, width, height, preferred, anchor, board, stones, cellSize } = args;
  const radius = cellSize * 0.48;
  const gap = Math.max(12, cellSize * 0.5 + 2);
  const minLeft = 8;
  const maxLeft = Math.max(minLeft, boundaryWidth - width - 8);
  const minTop = topInset;
  const maxTop = Math.max(minTop, boundaryHeight - height - bottomInset);
  const clampLeft = (left: number) => Math.max(minLeft, Math.min(left, maxLeft));
  const clampTop = (top: number) => Math.max(minTop, Math.min(top, maxTop));
  const centredLeft = clampLeft(anchor.x - width / 2);
  const candidates: Array<{ left: number; top: number }> = [
    preferred,
    { left: centredLeft, top: board.top - height - 8 },
    { left: centredLeft, top: board.top + board.height + 8 },
    { left: anchor.x - gap - width, top: preferred.top },
    { left: anchor.x + gap, top: preferred.top },
    { left: preferred.left, top: anchor.y - radius - gap - height },
    { left: preferred.left, top: anchor.y + radius + gap },
    { left: centredLeft, top: anchor.y - radius - gap - height },
    { left: centredLeft, top: anchor.y + radius + gap },
    // Corners, farthest from the candidate first.
    ...[
      { left: minLeft, top: minTop },
      { left: maxLeft, top: minTop },
      { left: minLeft, top: maxTop },
      { left: maxLeft, top: maxTop },
    ].sort((a, b) =>
      Math.hypot(b.left + width / 2 - anchor.x, b.top + height / 2 - anchor.y)
      - Math.hypot(a.left + width / 2 - anchor.x, a.top + height / 2 - anchor.y)),
  ];
  let best: { left: number; top: number; covered: number } | null = null;
  for (const candidate of candidates) {
    const left = clampLeft(candidate.left);
    const top = clampTop(candidate.top);
    const covered = countCoveredStones({ left, top, width, height }, stones, radius, anchor);
    if (!best || covered < best.covered) best = { left, top, covered };
    if (covered === 0) break;
  }
  return best ?? { ...preferred, covered: 0 };
}
