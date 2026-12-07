import { describe, expect, it } from 'vitest';
import type { BoardState } from '../src/types';
import { tagPuzzlePosition } from '../src/utils/puzzleTags';

/** A board from rows of `.`, `X` (Black) and `O` (White), padded to `size`. */
const board = (rows: string[], size = 9): BoardState =>
  Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => {
      const ch = rows[y]?.[x] ?? '.';
      return ch === 'X' ? 'black' : ch === 'O' ? 'white' : null;
    }));

const tags = (rows: string[], best: { x: number; y: number }, extra: Partial<Parameters<typeof tagPuzzlePosition>[0]> = {}) =>
  tagPuzzlePosition({ board: board(rows, extra.board?.length ?? 9), toPlay: 'black', best, moveNumber: 20, ...extra });

describe('puzzle tags read off the board', () => {
  it('tags a capture', () => {
    expect(tags([
      '.........',
      '.........',
      '.........',
      '....X....',
      '...XOX...',
    ], { x: 4, y: 5 })).toEqual(['capture']);
  });

  it('tags saving a group from atari as a capture skill too', () => {
    expect(tags([
      '.........',
      '....O....',
      '...OXO...',
    ], { x: 4, y: 3 })).toContain('capture');
  });

  it('tags a ladder that works, and not one a stone on its path breaks', () => {
    const ladder = [
      '.........',
      '.........',
      '.........',
      '.....X...',
      '...XO....',
      '....X....',
    ];
    expect(tags(ladder, { x: 4, y: 3 })).toEqual(['capture', 'ladder']);
    const broken = [...ladder, '.........', '......O..'];
    expect(tags(broken, { x: 4, y: 3 })).toEqual(['capture']);
  });

  it('tags a ko capture', () => {
    expect(tags([
      '.XO......',
      'XO.O.....',
      '.XO......',
    ], { x: 2, y: 1 })).toEqual(['capture', 'ko']);
  });

  it('tags a ko the engine line plays, not only the first move', () => {
    const rows = [
      '.XO......',
      'XO.O.....',
      '.XO......',
    ];
    // White to move elsewhere first, then Black takes the ko: B J9 W A1... the
    // line runs on the same board, alternating from the side to move.
    expect(tagPuzzlePosition({ board: board(rows), toPlay: 'white', best: { x: 8, y: 8 }, pv: ['J1', 'C8'], moveNumber: 20 }))
      .toContain('ko');
  });

  it('tags a capturing race', () => {
    expect(tags([
      '.........',
      '.........',
      '.OXOX....',
      '.OXOX....',
    ], { x: 3, y: 1 })).toEqual(['capture', 'semeai']);
  });

  it('tags a vital point inside a small eye space as life and death', () => {
    expect(tags([
      '...O.....',
      '...O.....',
      'OOOO.....',
    ], { x: 1, y: 1 })).toEqual(['life-and-death']);
  });

  it('tags life and death when a group changed hands across the move played', () => {
    const rows = [
      '.........',
      '.........',
      '..OOO....',
      '..O.O....',
    ];
    const before = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => -0.9));
    const after = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => 0.8));
    const input = { best: { x: 6, y: 6 }, ownershipBefore: before, ownershipAfter: after, played: { x: 5, y: 3 } };
    expect(tags(rows, input.best, input)).toContain('life-and-death');
    expect(tags(rows, input.best, { ...input, ownershipAfter: before })).not.toContain('life-and-death');
  });

  it('tags a connection and a cut', () => {
    expect(tags(['.........', '.........', '.........', '.........', '...X.X...'], { x: 4, y: 4 })).toEqual(['connection']);
    expect(tags(['.........', '.........', '.........', '.........', '...O.O...'], { x: 4, y: 4 })).toEqual(['connection']);
  });

  it('tags the endgame by the report phase split', () => {
    const empty = Array.from({ length: 19 }, () => '.'.repeat(19));
    expect(tagPuzzlePosition({ board: board(empty, 19), toPlay: 'black', best: { x: 9, y: 9 }, moveNumber: 200 })).toEqual(['endgame']);
    expect(tagPuzzlePosition({ board: board(empty, 19), toPlay: 'black', best: { x: 9, y: 9 }, moveNumber: 40 })).toEqual([]);
  });

  it('leaves a quiet move untagged, and an occupied point too', () => {
    expect(tags(['.........'], { x: 4, y: 4 })).toEqual([]);
    expect(tags(['....X....'], { x: 4, y: 0 })).toEqual([]);
  });
});
