import type { Move } from '../types';

/**
 * The moves from the root to a position, sharing everything but the last one
 * with the position before it.
 *
 * Each position used to keep its own array of every move above it, so one
 * line of n moves held n²/2 references: loading a 10,000-move line took
 * 2.6 s and 582 MB. A list cell per move keeps that linear. `length` and the
 * last few moves are O(1); anything that needs the whole sequence asks for an
 * array with `moveHistoryToArray`, which is O(n) and not kept.
 */
export class MoveList {
  readonly previous: MoveList | null;
  /** The move that ends this history; null only for the empty one. */
  readonly move: Move | null;
  readonly length: number;

  private constructor(previous: MoveList | null, move: Move | null) {
    this.previous = previous;
    this.move = move;
    this.length = previous ? previous.length + 1 : 0;
  }

  static readonly EMPTY: MoveList = new MoveList(null, null);

  static from(moves: Iterable<Move>): MoveList {
    let list = MoveList.EMPTY;
    for (const move of moves) list = list.append(move);
    return list;
  }

  append(move: Move): MoveList {
    return new MoveList(this, move);
  }

  /** As `Array.prototype.at`: negative indexes count from the end, which is the cheap direction. */
  at(index: number): Move | undefined {
    const whole = Math.trunc(index) || 0;
    const target = whole < 0 ? this.length + whole : whole;
    if (!(target >= 0 && target < this.length)) return undefined;
    let cell: MoveList | null = this.previous;
    let move = this.move;
    for (let i = this.length - 1; i > target && cell; i--) {
      move = cell.move;
      cell = cell.previous;
    }
    return move ?? undefined;
  }

  toArray(): Move[] {
    return this.takeLast(this.length);
  }

  /** The last `count` moves, oldest first. */
  takeLast(count: number): Move[] {
    const wanted = Math.trunc(count);
    const n = wanted > 0 ? Math.min(wanted, this.length) : 0;
    const out = new Array<Move>(n);
    if (n === 0) return out;
    out[n - 1] = this.move!;
    let cell = this.previous;
    for (let i = n - 2; i >= 0 && cell; i--) {
      out[i] = cell.move!;
      cell = cell.previous;
    }
    return out;
  }

  /** Serialize as the array this used to be, so anything written as JSON keeps its shape. */
  toJSON(): Move[] {
    return this.toArray();
  }
}

/**
 * A position's move history. The app builds `MoveList`s; a plain array, as a
 * test, a fixture or an older serialized position writes it, reads the same.
 */
export type MoveHistory = MoveList | readonly Move[];

export const EMPTY_MOVE_HISTORY: MoveHistory = MoveList.EMPTY;

export const appendMove = (history: MoveHistory, move: Move): MoveList =>
  (history instanceof MoveList ? history : MoveList.from(history)).append(move);

/** Every move from the root, oldest first, as a fresh array the caller may keep or change. */
export const moveHistoryToArray = (history: MoveHistory): Move[] =>
  history instanceof MoveList ? history.toArray() : [...history];

/** The last `count` moves, oldest first. */
export const lastMoves = (history: MoveHistory, count: number): Move[] => {
  if (history instanceof MoveList) return history.takeLast(count);
  const wanted = Math.trunc(count);
  return wanted > 0 ? history.slice(Math.max(0, history.length - wanted)) : [];
};
