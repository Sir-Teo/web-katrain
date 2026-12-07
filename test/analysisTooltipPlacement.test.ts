import { describe, expect, it } from 'vitest';
import { chooseAnalysisTooltipPosition, countCoveredStones, getAnalysisTooltipHorizontal, getAnalysisTooltipTop } from '../src/utils/analysisTooltipPlacement';

const base = { boundaryWidth: 910, boardLeft: 171, boardWidth: 567, boardHeight: 567, anchorX: 294, anchorY: 294, cellSize: 28 };

describe('analysis tooltip placement', () => {
  it('uses the right margin while reserving the panel handle', () => {
    const p = getAnalysisTooltipHorizontal(base);
    expect(p.outside).toBe(true);
    expect(p.left).toBe(750);
    expect(p.left).toBeGreaterThan(base.boardLeft + base.boardWidth);
    expect(p.left + p.width).toBeLessThanOrEqual(base.boundaryWidth - 36);
  });
  it('uses the left margin for a candidate on the left', () => {
    const p = getAnalysisTooltipHorizontal({ ...base, anchorX: 30 });
    expect(p.outside).toBe(true);
    expect(p.left).toBe(36);
    expect(p.left + p.width).toBeLessThan(base.boardLeft);
  });
  it('uses the other margin when only that one fits', () => {
    const p = getAnalysisTooltipHorizontal({ ...base, boardLeft: 50, anchorX: 30 });
    expect(p.outside).toBe(true);
    expect(p.left).toBeGreaterThan(50 + base.boardWidth);
  });
  it('retains the side margin when a small board has large cells', () => {
    expect(getAnalysisTooltipHorizontal({ ...base, cellSize: 110 }).outside).toBe(true);
  });
  it('falls back inward on a width-limited board and preserves the anchor gap', () => {
    const p = getAnalysisTooltipHorizontal({ ...base, boundaryWidth: 390, boardLeft: 12, boardWidth: 365, boardHeight: 365, anchorX: 182, cellSize: 18 });
    expect(p.outside).toBe(false);
    expect(p.width).toBeGreaterThanOrEqual(120);
    expect(p.left).toBeGreaterThan(12 + 182);
    expect(p.left + p.width).toBeLessThanOrEqual(382);
  });
  it('keeps very small standalone boards within their boundary', () => {
    const p = getAnalysisTooltipHorizontal({ ...base, boundaryWidth: 95, boardLeft: 0, boardWidth: 95, boardHeight: 95, anchorX: 86, cellSize: 10 });
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.left + p.width).toBeLessThanOrEqual(87);
  });
  it('provides a wider bounded layout when enlarged text needs columns', () => {
    const p = getAnalysisTooltipHorizontal({ ...base, boundaryWidth: 378, boardLeft: 88, boardWidth: 203, minimumWidth: 320, maximumWidth: 320 });
    expect(p.width).toBe(320);
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.left + p.width).toBeLessThanOrEqual(370);
  });
  it('clamps tall content above the bottom edge and below the top edge', () => {
    expect(getAnalysisTooltipTop(390, 300, 400)).toBe(92);
    expect(getAnalysisTooltipTop(10, 300, 400)).toBe(8);
    expect(getAnalysisTooltipTop(200, 100, 400)).toBe(150);
  });
  it('keeps the card out of space reserved for bars and notices', () => {
    expect(getAnalysisTooltipTop(10, 200, 400, 24, 80)).toBe(24);
    expect(getAnalysisTooltipTop(390, 200, 400, 24, 80)).toBe(120);
  });
});

describe('a card over the board keeps off the line it describes', () => {
  // 1024x768: a 527px board filling a 545px stage, no side margin.
  const cell = 26;
  const board = { left: 9, top: 9, width: 527, height: 527 };
  const at = (col: number, row: number) => ({ x: board.left + 23 + col * cell, y: board.top + 23 + row * cell });
  // Q5 and a seven-move line spreading left and up from it.
  const anchor = at(15, 14);
  const stones = [at(15, 14), at(16, 13), at(16, 14), at(15, 13), at(14, 13), at(17, 12), at(13, 14)];
  const card = { width: 200, height: 260 };
  const args = {
    boundaryWidth: 545, boundaryHeight: 545, topInset: 8, bottomInset: 8, ...card,
    anchor, board, stones, cellSize: cell,
  };

  it('counts the stones a card covers, the candidate double', () => {
    expect(countCoveredStones({ left: 0, top: 0, width: 10, height: 10 }, stones, 12)).toBe(0);
    expect(countCoveredStones({ left: anchor.x - 5, top: anchor.y - 5, width: 10, height: 10 }, [], 12, anchor)).toBe(2);
  });

  it('leaves the spot beside the candidate when that covers the line', () => {
    const beside = { left: anchor.x - 12 - card.width, top: anchor.y - card.height / 2 };
    expect(countCoveredStones({ ...beside, ...card }, stones, cell * 0.48, anchor)).toBeGreaterThan(0);
    const chosen = chooseAnalysisTooltipPosition({ ...args, preferred: beside });
    expect(chosen.covered).toBe(0);
    expect(countCoveredStones({ left: chosen.left, top: chosen.top, ...card }, stones, cell * 0.48, anchor)).toBe(0);
    expect(chosen.left).toBeGreaterThanOrEqual(8);
    expect(chosen.top + card.height).toBeLessThanOrEqual(545 - 8);
  });

  it('keeps the spot beside the candidate when it is clear', () => {
    const clear = { left: 20, top: 20 };
    expect(chooseAnalysisTooltipPosition({ ...args, preferred: clear })).toEqual({ ...clear, covered: 0 });
  });

  it('settles for the fewest covered when nothing is clear', () => {
    const everywhere = Array.from({ length: 19 * 19 }, (_, i) => at(i % 19, Math.floor(i / 19)));
    const chosen = chooseAnalysisTooltipPosition({ ...args, stones: everywhere, preferred: { left: 300, top: 300 } });
    expect(chosen.covered).toBeGreaterThan(0);
    expect(chosen.left).toBeGreaterThanOrEqual(8);
  });
});
