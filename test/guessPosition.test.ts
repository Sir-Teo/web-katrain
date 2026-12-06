import { describe, expect, it } from 'vitest';
import type { BoardState, GameNode, Player } from '../src/types';
import { enginePositionForNode, playGuess, type EnginePosition } from '../src/utils/guessPosition';
import { situationalKey } from '../src/utils/superko';
import { moveHistoryToArray } from '../src/utils/moveHistory';

const empty = (size = 9): BoardState => Array.from({ length: size }, () => Array<BoardState[number][number]>(size).fill(null));

const withStones = (stones: Array<[number, number, Player]>, size = 9): BoardState => {
  const board = empty(size);
  for (const [x, y, player] of stones) board[y]![x] = player;
  return board;
};

const position = (board: BoardState, extra: Partial<EnginePosition> = {}): EnginePosition => ({
  board,
  currentPlayer: 'black',
  moveHistory: [],
  komi: 6.5,
  rules: 'japanese',
  ...extra,
});

describe('playGuess', () => {
  it('plays the stone, hands the turn over and keeps the ko reference', () => {
    const before = empty();
    const result = playGuess(position(before, { moveHistory: [{ x: 4, y: 4, player: 'white' }] }), { x: 2, y: 2 });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.position.board[2]![2]).toBe('black');
    expect(result.position.currentPlayer).toBe('white');
    expect(result.position.previousBoard).toBe(before);
    expect(moveHistoryToArray(result.position.moveHistory)).toEqual([
      { x: 4, y: 4, player: 'white' },
      { x: 2, y: 2, player: 'black' },
    ]);
    // The position the guess was asked in is untouched.
    expect(before[2]![2]).toBeNull();
  });

  it('removes what the guess captures', () => {
    // A lone white stone in the corner with one liberty left at B1... (1,0).
    const board = withStones([[0, 0, 'white'], [0, 1, 'black']]);
    const result = playGuess(position(board), { x: 1, y: 0 });

    expect(result.ok && result.position.board[0]![0]).toBeNull();
  });

  it('refuses an occupied point and a suicide', () => {
    const board = withStones([[1, 0, 'white'], [0, 1, 'white']]);

    expect(playGuess(position(board), { x: 1, y: 0 })).toEqual({ ok: false, reason: 'occupied' });
    expect(playGuess(position(board), { x: 0, y: 0 })).toEqual({ ok: false, reason: 'suicide' });
    expect(playGuess(position(board), { x: 9, y: 0 })).toEqual({ ok: false, reason: 'off-board' });
  });

  it('allows a multi-stone suicide only where the rules do', () => {
    // Black at A1 with White surrounding A1+A2: playing A2 kills both.
    const board = withStones([[0, 0, 'black'], [1, 0, 'white'], [1, 1, 'white'], [0, 2, 'white']]);

    expect(playGuess(position(board), { x: 0, y: 1 })).toEqual({ ok: false, reason: 'suicide' });
    const nz = playGuess(position(board, { rules: 'new-zealand' }), { x: 0, y: 1 });
    expect(nz.ok && nz.position.board[0]![0]).toBeNull();
  });

  it('refuses retaking a ko at once', () => {
    // White has just taken the black stone at C8 by playing B8; Black taking
    // straight back at C8 would recreate the board before White's move.
    const before = withStones([
      [1, 0, 'black'], [0, 1, 'black'], [1, 2, 'black'], [2, 1, 'black'],
      [2, 0, 'white'], [3, 1, 'white'], [2, 2, 'white'],
    ]);
    const after = withStones([
      [1, 0, 'black'], [0, 1, 'black'], [1, 2, 'black'],
      [2, 0, 'white'], [3, 1, 'white'], [2, 2, 'white'], [1, 1, 'white'],
    ]);

    expect(playGuess(position(after, { previousBoard: before }), { x: 2, y: 1 })).toEqual({ ok: false, reason: 'ko' });
    // Elsewhere is fine, and so is the same point with no ko to keep.
    expect(playGuess(position(after, { previousBoard: before }), { x: 6, y: 6 }).ok).toBe(true);
    expect(playGuess(position(after), { x: 2, y: 1 }).ok).toBe(true);
  });

  it('refuses a superko repetition under the rules that forbid one', () => {
    const board = empty();
    const repeated = withStones([[4, 4, 'black']]);
    const history = [situationalKey(repeated, 'white')];

    expect(playGuess(position(board, { rules: 'tromp-taylor', repetitionHistory: history }), { x: 4, y: 4 }))
      .toEqual({ ok: false, reason: 'superko' });
    // Situational superko only counts the same player to move.
    expect(playGuess(position(board, { rules: 'aga', repetitionHistory: [situationalKey(repeated, 'black')] }), { x: 4, y: 4 }).ok)
      .toBe(true);
    // Japanese rules use simple ko: no history check at all.
    expect(playGuess(position(board, { repetitionHistory: history }), { x: 4, y: 4 }).ok).toBe(true);
  });

  it('extends the repetition history with the new position', () => {
    const result = playGuess(position(empty(), { rules: 'aga', repetitionHistory: [situationalKey(empty(), 'black')] }), { x: 4, y: 4 });

    expect(result.ok && result.position.repetitionHistory).toContain(situationalKey(withStones([[4, 4, 'black']]), 'white'));
  });
});

describe('enginePositionForNode', () => {
  it('describes a node the way the live analysis does, handicap bonus included', () => {
    const rootBoard = withStones([[2, 2, 'black'], [6, 6, 'black']]);
    const root: GameNode = {
      id: 'root',
      parent: null,
      children: [],
      move: null,
      gameState: { board: rootBoard, currentPlayer: 'white', moveHistory: [], capturedBlack: 0, capturedWhite: 0, komi: 0.5 },
    };
    const afterBoard = withStones([[2, 2, 'black'], [6, 6, 'black'], [4, 4, 'white']]);
    const node: GameNode = {
      id: 'n1',
      parent: root,
      children: [],
      move: { x: 4, y: 4, player: 'white' },
      gameState: { board: afterBoard, currentPlayer: 'black', moveHistory: [{ x: 4, y: 4, player: 'white' }], capturedBlack: 0, capturedWhite: 0, komi: 0.5 },
    };
    root.children.push(node);

    const position = enginePositionForNode(node, rootBoard, 'aga');

    expect(position.board).toBe(afterBoard);
    expect(position.previousBoard).toBe(rootBoard);
    expect(position.currentPlayer).toBe('black');
    // Two handicap stones under AGA rules: White gets one point (N-1).
    expect(position.komi).toBeCloseTo(1.5);
    expect(position.repetitionHistory?.length).toBe(2);
  });
});
