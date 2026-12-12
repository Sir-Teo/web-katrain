import type { BoardState, GameRules, GameState, Move } from '../types';
import { isAreaScoring } from './goRules';

/** KataGo BoardHistory::whiteBonusScore, separate from handicap compensation.
 * Under territory rules each non-pass placement costs its player a point.
 * Reconstruct it even after setup edits by adding captured stones back. */
export function stoneBalance(board: BoardState): number {
  let balance = 0;
  for (const row of board) for (const stone of row) {
    if (stone) balance += stone === 'black' ? 1 : -1;
  }
  return balance;
}

export function territoryBalance(state: Pick<GameState, 'board' | 'capturedBlack' | 'capturedWhite'>, rules: GameRules): number {
  if (isAreaScoring(rules)) return 0;
  return stoneBalance(state.board) + state.capturedBlack - state.capturedWhite;
}

/** Direct engine callers can supply a board with no history, or replay from empty. */
export function inputBalance(position: {
  board: BoardState;
  rules: GameRules;
  moveHistory: readonly Move[];
  territoryBalance?: number;
}): number {
  if (isAreaScoring(position.rules)) return 0;
  if (position.territoryBalance !== undefined) return position.territoryBalance;
  if (!position.moveHistory.length) return stoneBalance(position.board);
  let balance = 0;
  for (const move of position.moveHistory) {
    if (move.x >= 0 && move.y >= 0) balance += move.player === 'black' ? 1 : -1;
  }
  return balance;
}
