import { describe, expect, it } from 'vitest';
import { BOARD_SIZES, getHandicapPoints, getHoshiPoints, getMaxHandicap, isBoardSize, normalizeBoardSize } from '../src/utils/boardSize';

describe('board size helpers', () => {
  it('supports every square board from 2 through 19, odd or even', () => {
    expect(BOARD_SIZES).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    for (const size of BOARD_SIZES) {
      expect(isBoardSize(size)).toBe(true);
      expect(normalizeBoardSize(size, 19)).toBe(size);
    }
    for (const size of [0, 1, 20, 21, 5.5, NaN, Infinity]) {
      expect(isBoardSize(size)).toBe(false);
      expect(normalizeBoardSize(size, 19)).toBe(19);
    }
  });

  it('keeps star points and every handicap placement distinct and on the board', () => {
    for (const size of BOARD_SIZES) {
      const starPoints = getHoshiPoints(size);
      expect(new Set(starPoints.map(([x, y]) => `${x},${y}`)).size).toBe(starPoints.length);
      for (let handicap = 0; handicap <= getMaxHandicap(size); handicap++) {
        const points = getHandicapPoints(size, handicap);
        expect(points).toHaveLength(handicap);
        expect(new Set(points.map(([x, y]) => `${x},${y}`)).size).toBe(handicap);
        for (const [x, y] of [...points, ...starPoints]) {
          expect(x >= 0 && x < size && y >= 0 && y < size).toBe(true);
        }
      }
    }
    expect(getHoshiPoints(5)).toEqual([[2, 2]]);
    expect(getHoshiPoints(9)).toEqual([[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]]);
    expect(getHoshiPoints(13)).toEqual([[3, 3], [3, 9], [9, 3], [9, 9], [6, 6]]);
  });

  it('gives an even board corner star points and corner handicap stones only', () => {
    // Its middle falls between two lines: no centre point, no side midpoints.
    expect(getHoshiPoints(6)).toEqual([]);
    expect(getHoshiPoints(8)).toEqual([[2, 2], [2, 5], [5, 2], [5, 5]]);
    expect(getHoshiPoints(10)).toEqual([[2, 2], [2, 7], [7, 2], [7, 7]]);
    expect(getHoshiPoints(14)).toEqual([[3, 3], [3, 10], [10, 3], [10, 10]]);
    expect(getHoshiPoints(18)).toEqual([[3, 3], [3, 14], [14, 3], [14, 14]]);
    for (const size of [6, 8, 10, 12, 14, 16, 18] as const) expect(getMaxHandicap(size)).toBe(4);
    expect(getHandicapPoints(6, 2)).toEqual([[4, 1], [1, 4]]);
    expect(getHandicapPoints(10, 4)).toEqual([[7, 2], [2, 7], [7, 7], [2, 2]]);
    // Asking for more than the board has gives what it has.
    expect(getHandicapPoints(18, 9)).toEqual([[14, 3], [3, 14], [14, 14], [3, 3]]);
  });

  it('uses standard 19x19 handicap stone patterns', () => {
    expect(getHandicapPoints(19, 3)).toEqual([
      [15, 3],
      [3, 15],
      [15, 15],
    ]);
    expect(getHandicapPoints(19, 6)).toEqual([
      [15, 3],
      [3, 15],
      [15, 15],
      [3, 3],
      [3, 9],
      [15, 9],
    ]);
    expect(getHandicapPoints(19, 9)).toEqual([
      [15, 3],
      [3, 15],
      [15, 15],
      [3, 3],
      [3, 9],
      [15, 9],
      [9, 3],
      [9, 15],
      [9, 9],
    ]);
  });

  it('supports full handicap patterns on smaller boards', () => {
    expect(getMaxHandicap(9)).toBe(9);
    expect(getHandicapPoints(9, 6)).toEqual([
      [6, 2],
      [2, 6],
      [6, 6],
      [2, 2],
      [2, 4],
      [6, 4],
    ]);
    expect(getMaxHandicap(13)).toBe(9);
    expect(getHandicapPoints(13, 8)).toEqual([
      [9, 3],
      [3, 9],
      [9, 9],
      [3, 3],
      [3, 6],
      [9, 6],
      [6, 3],
      [6, 9],
    ]);
  });
});
