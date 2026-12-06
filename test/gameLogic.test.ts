import { describe, it, expect } from 'vitest';
import { applyCapturesInPlace, boardsEqual, getLiberties } from '../src/utils/gameLogic';
import { DEFAULT_BOARD_SIZE, type BoardState } from '../src/types';
import { useGameStore } from '../src/store/gameStore';

const createEmptyBoard = (): BoardState => {
  return Array(DEFAULT_BOARD_SIZE).fill(null).map(() => Array(DEFAULT_BOARD_SIZE).fill(null));
};

describe('Game Logic', () => {
  it('should compare boards efficiently', () => {
    const a = createEmptyBoard();
    const b = createEmptyBoard();
    expect(boardsEqual(a, b)).toBe(true);
    b[0][0] = 'black';
    expect(boardsEqual(a, b)).toBe(false);
    expect(boardsEqual([[null]], [[null, null]])).toBe(false);
  });

  it('should calculate liberties correctly', () => {
    const board = createEmptyBoard();
    board[0][0] = 'black';
    // Top-left corner: 2 liberties (0,1) and (1,0)
    const { liberties } = getLiberties(board, 0, 0);
    expect(liberties).toBe(2);
  });

  it('captures stones left with no liberties', () => {
    // The capturing stone is already placed, as the store does before calling.
    const board = createEmptyBoard();
    board[0][0] = 'white';
    board[1][0] = 'black';
    board[0][1] = 'black';

    const captured = applyCapturesInPlace(board, 1, 0, 'black');

    expect(captured).toEqual([{ x: 0, y: 0 }]);
    expect(board[0][0]).toBeNull();
  });

  it('ignores invalid store play coordinates instead of throwing', () => {
    const store = useGameStore.getState();
    store.resetGame();

    expect(() => store.playMove(-1, 3)).not.toThrow();
    expect(() => store.playMove(3, -1)).not.toThrow();
    expect(() => store.playMove(DEFAULT_BOARD_SIZE, 3)).not.toThrow();

    const state = useGameStore.getState();
    expect(state.moveHistory).toHaveLength(0);
    expect(state.currentPlayer).toBe('black');
  });
});
