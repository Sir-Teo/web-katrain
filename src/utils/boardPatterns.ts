// Pattern matcher for named Go arrangements (fuseki openings, multi-stone shapes).
// Algorithm ported from @sabaki/boardmatcher <https://github.com/SabakiHQ/boardmatcher>,
// MIT License, Copyright (c) Yichuan Shen.
//
// Patterns are matched by hypothesizing that the played stone sits on one of the
// pattern's anchor points, then testing every pattern vertex under all eight board
// symmetries (and color inversion) until a hypothesis survives.

import type { BoardState, Move } from '../types';

type PatternPoint = [number, number];
type PatternVertex = [PatternPoint, number];

export interface BoardPattern {
  name: string;
  url: string | null;
  /** When set, the board must be exactly size x size (whole-board fusekis). */
  size: number | null;
  /** 'corner' patterns use absolute coordinates mapped through board symmetries. */
  type: 'corner' | null;
  anchors: PatternVertex[];
  vertices: PatternVertex[];
}

interface PatternMatch {
  pattern: BoardPattern;
  /** Board vertices covered by the matched pattern, in board coordinates. */
  vertices: PatternPoint[];
}

type SignBoard = number[][];

/** The board's symmetries, as [xx, xy, yx, yy]: (x, y) goes to (xx x + xy y, yx x + yy y). */
const SYMMETRIES: readonly (readonly [number, number, number, number])[] = [
  [1, 0, 0, 1],
  [-1, 0, 0, 1],
  [1, 0, 0, -1],
  [-1, 0, 0, -1],
  [0, 1, 1, 0],
  [0, -1, 1, 0],
  [0, 1, -1, 0],
  [0, -1, -1, 0],
];

const mod = (x: number, m: number): number => ((x % m) + m) % m;

/** Whether some symmetry of a `size` board takes `corner`, counted from one corner, to (x, y). */
const isSameCornerPoint = ([cx, cy]: PatternPoint, x: number, y: number, size: number): boolean =>
  SYMMETRIES.some(([xx, xy, yx, yy]) =>
    mod(xx * cx + xy * cy, size - 1) === x && mod(yx * cx + yy * cy, size - 1) === y);

const hasVertex = (x: number, y: number, size: number): boolean =>
  x >= 0 && y >= 0 && x < size && y < size;

/**
 * Tries to match `pattern` anchored at `anchor` on the signed board
 * (1 = black, -1 = white, 0 = empty). Returns the matched board vertices
 * or null when no symmetry hypothesis survives.
 */
function matchPatternAt(
  data: SignBoard,
  anchor: PatternPoint,
  pattern: BoardPattern,
  size: number
): PatternPoint[] | null {
  if (pattern.size != null && pattern.size !== size) return null;

  const [x, y] = anchor;
  const sign = data[y]?.[x];
  if (!sign) return null;

  for (const [[ax, ay], anchorSign] of pattern.anchors) {
    if (pattern.type === 'corner' && !isSameCornerPoint([ax, ay], x, y, size)) continue;

    // Hypothesize the played stone is this anchor, under each of the 8 symmetries.
    // This runs for every named shape on every move, so it allocates nothing
    // until one matches.
    const wanted = sign * anchorSign;
    for (const [xx, xy, yx, yy] of SYMMETRIES) {
      const matches = pattern.vertices.every(([[vx, vy], vertexSign]) => {
        const wx = x + xx * (vx - ax) + xy * (vy - ay);
        const wy = y + yx * (vx - ax) + yy * (vy - ay);
        return hasVertex(wx, wy, size) && data[wy]![wx] === vertexSign * wanted;
      });
      if (!matches) continue;
      return pattern.vertices.map(([[vx, vy]]): PatternPoint => [
        x + xx * (vx - ax) + xy * (vy - ay),
        y + yx * (vx - ax) + yy * (vy - ay),
      ]);
    }
  }

  return null;
}

const toSignBoard = (board: BoardState): { data: SignBoard; stoneCount: number } => {
  let stoneCount = 0;
  const data = board.map((row) =>
    row.map((cell) => {
      if (cell === null) return 0;
      stoneCount += 1;
      return cell === 'black' ? 1 : -1;
    })
  );
  return { data, stoneCount };
};

/** Whole-board fuseki specs cannot match once the board is this full. */
const MAX_STONES_FOR_FUSEKI = 24;

/**
 * Finds the first pattern from `patterns` matching the position after `move`
 * is played on `parentBoard`. Captures are ignored: capturing moves should be
 * (and are) classified by the tactical insight layer before pattern matching.
 */
export function findBoardPattern(
  move: Move,
  parentBoard: BoardState,
  patterns: BoardPattern[]
): PatternMatch | null {
  const size = parentBoard.length;
  if (size === 0 || !hasVertex(move.x, move.y, size)) return null;
  if (parentBoard[move.y]?.[move.x] !== null) return null;

  const { data, stoneCount } = toSignBoard(parentBoard);
  data[move.y][move.x] = move.player === 'black' ? 1 : -1;

  const anchor: PatternPoint = [move.x, move.y];
  for (const pattern of patterns) {
    // Whole-board specs (fixed size) are unmatchable on a crowded board;
    // skip them cheaply instead of testing hundreds of vertices.
    if (pattern.size != null && stoneCount > MAX_STONES_FOR_FUSEKI) continue;
    const vertices = matchPatternAt(data, anchor, pattern, size);
    if (vertices) return { pattern, vertices };
  }

  return null;
}
