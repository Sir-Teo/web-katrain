import type { BoardState, GameNode, Player } from '../types';

type KifuDiagramMarker = { x: number; y: number; text: string; player: Player };

/** A move played where an earlier move in the same diagram already sits. */
type KifuDiagramRepeat = { move: number; at: number };

type KifuDiagram = {
  index: number;
  startMove: number;
  endMove: number;
  board: BoardState;
  markers: KifuDiagramMarker[];
  /** Moves whose number could not be drawn, and the number it would sit on. */
  repeats: KifuDiagramRepeat[];
};

export type MovesPerDiagram = 10 | 25 | 50 | 100 | 'all';

/**
 * Slice an ordered list of move nodes into numbered kifu diagrams. Each diagram
 * renders the board as its range opens, numbering the moves that fall in the
 * range (moves from earlier ranges show as plain stones). "all" produces one diagram at
 * the final position with every move numbered.
 *
 * A point played twice in one diagram -- a stone captured and the point taken
 * again, which happens in any game with a fight in it -- gets one number, and
 * the later move is listed as a repeat for the caption to carry. Drawing both
 * put two numbers on the same intersection: measured on a 296-move game at 100
 * moves to a diagram, 102 pairs of labels overlapped, the worst by 35.7px of a
 * 37px cell, which is one number written over another. It is also what a
 * printed kifu has always done -- "190 at 149" under the board.
 */
export function buildKifuDiagrams(moveNodes: GameNode[], movesPerDiagram: MovesPerDiagram): KifuDiagram[] {
  const moves = moveNodes.filter((node) => node.move != null);
  if (moves.length === 0) return [];
  const chunkSize = movesPerDiagram === 'all' ? moves.length : movesPerDiagram;
  const diagrams: KifuDiagram[] = [];

  for (let start = 0; start < moves.length; start += chunkSize) {
    const end = Math.min(moves.length, start + chunkSize);
    const chunk = moves.slice(start, end);
    const lastNode = chunk[chunk.length - 1]!;
    const markers: KifuDiagramMarker[] = [];
    const repeats: KifuDiagramRepeat[] = [];
    const numberAt = new Map<string, number>();
    for (let k = start; k < end; k++) {
      const move = moves[k]!.move!;
      if (move.x < 0 || move.y < 0) continue; // pass
      const moveNumber = k + 1;
      const point = `${move.x},${move.y}`;
      const already = numberAt.get(point);
      if (already !== undefined) {
        repeats.push({ move: moveNumber, at: already });
        continue;
      }
      numberAt.set(point, moveNumber);
      markers.push({ x: move.x, y: move.y, text: String(moveNumber), player: move.player });
    }
    // Each numbered stone is drawn as the move it numbers, as a printed kifu
    // does. The final position alone can hold something else there: a stone
    // captured and the point retaken by the other colour left a black "1"
    // over a white stone, with no disc of its own and its label in the
    // stone's colour -- unreadable -- beside the caption "4 at 1".
    //
    // The stones around them are the position as the diagram opens, as a
    // printed kifu shows it. Starting from the position after its last move
    // left out any earlier stone captured within the range, so a numbered move
    // appeared to capture nothing and the diagram could not be replayed.
    const openingBoard = moves[start]!.parent?.gameState.board ?? lastNode.gameState.board;
    const board = openingBoard.map((row) => [...row]);
    for (const marker of markers) {
      const row = board[marker.y];
      if (row) row[marker.x] = marker.player;
    }
    diagrams.push({
      index: diagrams.length,
      startMove: start + 1,
      endMove: end,
      board,
      markers,
      repeats,
    });
  }

  return diagrams;
}

/** A move of a continuation that could not be drawn where it was played. */
type ContinuationRepeat = {
  move: number;
  /** The number already on that point, or its coordinate when a stone of the position sits there. */
  at: number | string;
};

export type ContinuationDiagram = {
  /** The position before the move, with every drawable move of the line placed on it. */
  board: BoardState;
  /** Numbered stones, 1 for the line's first move. */
  markers: KifuDiagramMarker[];
  repeats: ContinuationRepeat[];
  /** Moves of the line that were passes, by number. */
  passes: number[];
  /** How many moves of the line the diagram numbers. */
  shown: number;
};

/** How many moves of a suggested line a printed diagram numbers. */
export const CONTINUATION_DIAGRAM_MOVES = 12;

const COLUMNS = 'ABCDEFGHJKLMNOPQRST';

function parseLinePoint(label: string, size: number): { x: number; y: number } | 'pass' | null {
  const text = label.trim().toUpperCase();
  if (text === 'PASS') return 'pass';
  const match = /^([A-HJ-T])(\d{1,2})$/.exec(text);
  if (!match) return null;
  const x = COLUMNS.indexOf(match[1]!);
  const y = size - Number(match[2]);
  if (x < 0 || x >= size || y < 0 || y >= size) return null;
  return { x, y };
}

/**
 * The engine's suggested line drawn the way a printed kifu draws a variation:
 * the position before the move, the line's moves as numbered stones starting
 * with `firstPlayer`, and no stones lifted for captures. A move onto a point
 * that already holds one of the line's numbers, or a stone of the position (a
 * capture retaken), gets no stone of its own and is listed as a repeat for the
 * caption -- "7 at 3" -- as `buildKifuDiagrams` does for a game.
 *
 * `moves` are GTP coordinates; the line ends at the first one that cannot be
 * read on this board.
 */
export function buildContinuationDiagram(args: {
  board: BoardState;
  firstPlayer: Player;
  moves: readonly string[];
  maxMoves?: number;
}): ContinuationDiagram {
  const size = args.board.length;
  const board = args.board.map((row) => [...row]);
  const markers: KifuDiagramMarker[] = [];
  const repeats: ContinuationRepeat[] = [];
  const passes: number[] = [];
  const numberAt = new Map<string, number>();
  const limit = Math.max(0, Math.min(args.moves.length, args.maxMoves ?? CONTINUATION_DIAGRAM_MOVES));
  let player = args.firstPlayer;
  let shown = 0;
  for (let i = 0; i < limit; i++) {
    const point = parseLinePoint(args.moves[i]!, size);
    if (point === null) break;
    const moveNumber = i + 1;
    shown = moveNumber;
    if (point === 'pass') {
      passes.push(moveNumber);
    } else {
      const key = `${point.x},${point.y}`;
      const already = numberAt.get(key);
      if (already !== undefined) {
        repeats.push({ move: moveNumber, at: already });
      } else if (board[point.y]?.[point.x]) {
        repeats.push({ move: moveNumber, at: `${COLUMNS[point.x]}${size - point.y}` });
      } else {
        numberAt.set(key, moveNumber);
        board[point.y]![point.x] = player;
        markers.push({ x: point.x, y: point.y, text: String(moveNumber), player });
      }
    }
    player = player === 'black' ? 'white' : 'black';
  }
  return { board, markers, repeats, passes, shown };
}
