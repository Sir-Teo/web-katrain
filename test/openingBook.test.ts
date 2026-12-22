import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BoardState, Player } from '../src/types';
import { applyCapturesInPlace } from '../src/utils/gameLogic';
import { decodeOpeningBook, findInOpeningBook, openingBookFile, type OpeningBook } from '../src/utils/openingBook';

const read = (file: string): ArrayBuffer => {
  const bytes = fs.readFileSync(path.resolve(import.meta.dirname, '../public/books', file));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const empty = (): BoardState => Array.from({ length: 9 }, () => Array<Player | null>(9).fill(null));
const play = (board: BoardState, x: number, y: number, player: Player): BoardState => {
  const next = board.map((row) => [...row]);
  next[y]![x] = player;
  applyCapturesInPlace(next, x, y, player);
  return next;
};

describe('the 9x9 opening book', () => {
  let books: Record<'territory' | 'area', OpeningBook>;
  beforeAll(() => {
    books = { territory: decodeOpeningBook(read('9x9-territory.bin')), area: decodeOpeningBook(read('9x9-area.bin')) };
  });

  it('holds both rule sets at their fair komi', () => {
    expect(books.territory.komi).toBe(6);
    expect(books.area.komi).toBe(7);
    for (const book of Object.values(books)) {
      expect(book.keys).toHaveLength(80000);
      const start = findInOpeningBook(book, empty(), 'black')!;
      expect(Math.abs(start.lead)).toBeLessThan(0.5);
      expect(start.moves[0]!.winRate).toBeGreaterThan(0.4);
      expect(start.moves[0]!.winRate).toBeLessThan(0.6);
      expect(start.moves[0]!.pointsLost).toBe(0);
    }
  });

  it('knows its own best lines move by move, captures and all', () => {
    for (const book of Object.values(books)) {
      let board = empty();
      let player: Player = 'black';
      let depth = 0;
      for (;;) {
        const position = findInOpeningBook(book, board, player);
        if (!position) break;
        const point = position.moves[0]!.points?.[0];
        if (!point) break;
        expect(board[point.y]![point.x]).toBeNull();
        board = play(board, point.x, point.y, player);
        player = player === 'black' ? 'white' : 'black';
        depth++;
      }
      expect(depth).toBeGreaterThan(12);
    }
  });

  it('never names an occupied point, in any position reached by any of its moves', () => {
    const book = books.territory;
    let level: Array<{ board: BoardState; player: Player }> = [{ board: empty(), player: 'black' }];
    let seen = 0;
    for (let ply = 0; ply < 5; ply++) {
      const next: typeof level = [];
      for (const { board, player } of level) {
        const position = findInOpeningBook(book, board, player);
        if (!position) continue;
        seen++;
        for (const move of position.moves) {
          for (const point of move.points ?? []) expect(board[point.y]![point.x]).toBeNull();
          const point = move.points?.[0];
          if (point) next.push({ board: play(board, point.x, point.y, player), player: player === 'black' ? 'white' : 'black' });
        }
      }
      level = next.slice(0, 600);
    }
    expect(seen).toBeGreaterThan(300);
  });

  it('answers the same in every orientation, and lists a symmetric move at every point it stands for', () => {
    const book = books.territory;
    const board = play(empty(), 4, 4, 'black');
    const position = findInOpeningBook(book, board, 'white')!;
    // Around a lone centre stone every off-centre move has equivalents.
    for (const move of position.moves) if (move.points) expect([4, 8]).toContain(move.points.length);

    const reply = position.moves[0]!.points!;
    const answers = reply.map(({ x, y }) => findInOpeningBook(book, play(board, x, y, 'white'), 'black')!);
    for (const answer of answers) {
      expect(answer.lead).toBe(answers[0]!.lead);
      expect(answer.moves.map((m) => m.pointsLost)).toEqual(answers[0]!.moves.map((m) => m.pointsLost));
    }
  });

  it('is silent off the book, and for the other side to move', () => {
    const board = play(play(empty(), 0, 0, 'black'), 8, 8, 'black');
    expect(findInOpeningBook(books.area, board, 'white')).toBeNull();
    expect(findInOpeningBook(books.area, empty(), 'white')).toBeNull();
  });

  it('is offered only for rules and komi it was made for', () => {
    expect(openingBookFile(9, 'japanese', 6)).toBe('9x9-territory.bin');
    expect(openingBookFile(9, 'korean', 6.5)).toBe('9x9-territory.bin');
    expect(openingBookFile(9, 'chinese', 7.5)).toBe('9x9-area.bin');
    expect(openingBookFile(9, 'chinese', 5.5)).toBeNull();
    expect(openingBookFile(9, 'aga-button', 7)).toBeNull();
    expect(openingBookFile(9, 'stone-scoring', 7)).toBeNull();
    expect(openingBookFile(19, 'japanese', 6)).toBeNull();
  });

  it('refuses a file that is not a whole book', () => {
    const whole = read('9x9-area.bin');
    expect(() => decodeOpeningBook(whole.slice(0, whole.byteLength - 1))).toThrow('Damaged');
    expect(() => decodeOpeningBook(new ArrayBuffer(40))).toThrow('Not an opening book');
  });
});
