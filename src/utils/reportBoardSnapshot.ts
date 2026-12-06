import { formatGtpMove, parseGtpMove } from '../lib/gtp';
import { getHoshiPoints, normalizeBoardSize } from './boardSize';
import { DEFAULT_BOARD_SIZE, type BoardState, type Move } from '../types';

const BOARD_IMAGE_SIZE = 640;
const BOARD_PADDING = 42;

function boardPoint(x: number, y: number, cell: number): { px: number; py: number } {
  return {
    px: BOARD_PADDING + x * cell,
    py: BOARD_PADDING + y * cell,
  };
}

function drawStone(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: 'black' | 'white') {
  const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.15, x, y, r);
  if (color === 'black') {
    grad.addColorStop(0, '#4b5563');
    grad.addColorStop(1, '#020617');
    ctx.strokeStyle = '#020617';
  } else {
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, '#cbd5e1');
    ctx.strokeStyle = '#64748b';
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawSquare(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.strokeRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

function drawCross(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.lineTo(x + r, y + r);
  ctx.moveTo(x + r, y - r);
  ctx.lineTo(x - r, y + r);
  ctx.stroke();
  ctx.restore();
}

/** A move number on its stone, in the stone's opposite colour. */
function drawStoneNumber(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, text: string, stone: 'black' | 'white') {
  ctx.save();
  ctx.fillStyle = stone === 'black' ? '#ffffff' : '#020617';
  const size = text.length >= 3 ? r * 0.82 : text.length === 2 ? r * 1.0 : r * 1.2;
  ctx.font = `700 ${size.toFixed(1)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + r * 0.06);
  ctx.restore();
}

export type ReportDiagramNumber = { x: number; y: number; text: string; player: 'black' | 'white' };

/**
 * A report diagram as a PNG data URL. Two forms:
 *
 * - `playedMove` and `bestMove`: the position after the move, the played stone
 *   ringed and the engine's choice squared;
 * - `numbered` and `playedPoint`: the position before the move with the
 *   engine's line on it as numbered stones (`buildContinuationDiagram`), and
 *   the point that was played crossed out -- or ringed, when the line itself
 *   puts a stone there.
 */
export function captureReportBoardSnapshot(args: {
  board: BoardState;
  playedMove?: Move | null;
  bestMove?: string | null;
  numbered?: readonly ReportDiagramNumber[];
  playedPoint?: { x: number; y: number } | null;
}): string | null {
  if (typeof document === 'undefined') return null;
  const boardSize = normalizeBoardSize(args.board.length, DEFAULT_BOARD_SIZE);
  if (boardSize <= 1) return null;

  try {
    const canvas = document.createElement('canvas');
    const scale = typeof window === 'undefined' ? 1 : Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    canvas.width = BOARD_IMAGE_SIZE * scale;
    canvas.height = BOARD_IMAGE_SIZE * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);

    const cell = (BOARD_IMAGE_SIZE - BOARD_PADDING * 2) / (boardSize - 1);
    const lineStart = BOARD_PADDING;
    const lineEnd = BOARD_IMAGE_SIZE - BOARD_PADDING;

    ctx.fillStyle = '#d7a85f';
    ctx.fillRect(0, 0, BOARD_IMAGE_SIZE, BOARD_IMAGE_SIZE);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, 0, BOARD_IMAGE_SIZE, BOARD_IMAGE_SIZE);

    ctx.fillStyle = '#3a2618';
    ctx.font = '600 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < boardSize; i++) {
      const p = BOARD_PADDING + i * cell;
      const column = formatGtpMove(i, 0, boardSize).replace(/\d+$/, '');
      ctx.fillText(column, p, 16);
      ctx.fillText(column, p, BOARD_IMAGE_SIZE - 16);
      ctx.fillText(String(boardSize - i), 16, p);
      ctx.fillText(String(boardSize - i), BOARD_IMAGE_SIZE - 16, p);
    }

    ctx.strokeStyle = 'rgba(44, 24, 16, 0.78)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < boardSize; i++) {
      const p = BOARD_PADDING + i * cell;
      ctx.beginPath();
      ctx.moveTo(lineStart, p);
      ctx.lineTo(lineEnd, p);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p, lineStart);
      ctx.lineTo(p, lineEnd);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(44, 24, 16, 0.78)';
    for (const [x, y] of getHoshiPoints(boardSize)) {
      const { px, py } = boardPoint(x, y, cell);
      ctx.beginPath();
      ctx.arc(px, py, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    const stoneRadius = Math.max(10, cell * 0.44);
    for (let y = 0; y < boardSize; y++) {
      for (let x = 0; x < boardSize; x++) {
        const stone = args.board[y]?.[x];
        if (!stone) continue;
        const { px, py } = boardPoint(x, y, cell);
        drawStone(ctx, px, py, stoneRadius, stone);
      }
    }

    if (args.playedMove && args.playedMove.x >= 0 && args.playedMove.y >= 0) {
      const { px, py } = boardPoint(args.playedMove.x, args.playedMove.y, cell);
      drawRing(ctx, px, py, stoneRadius * 0.72, '#ef4444');
    }

    if (args.bestMove) {
      const best = parseGtpMove(args.bestMove, boardSize);
      if (best?.kind === 'move') {
        const { px, py } = boardPoint(best.x, best.y, cell);
        drawSquare(ctx, px, py, stoneRadius * 0.72, '#16a34a');
      }
    }

    for (const marker of args.numbered ?? []) {
      const { px, py } = boardPoint(marker.x, marker.y, cell);
      drawStoneNumber(ctx, px, py, stoneRadius, marker.text, marker.player);
    }

    const played = args.playedPoint;
    if (played && played.x >= 0 && played.y >= 0 && played.x < boardSize && played.y < boardSize) {
      const { px, py } = boardPoint(played.x, played.y, cell);
      if (args.board[played.y]?.[played.x]) drawRing(ctx, px, py, stoneRadius + 3, '#dc2626');
      else drawCross(ctx, px, py, stoneRadius * 0.6, '#dc2626');
    }

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
