import type { GameRules, Player } from '../types';
import { moveHistoryToArray, type MoveHistory } from './moveHistory';

export function buttonOwner(rules: GameRules, moves: MoveHistory): Player | undefined {
  if (rules !== 'aga-button') return undefined;
  return moveHistoryToArray(moves).find((move) => move.x < 0)?.player;
}

/** The button-taking pass does not start a sequence of ending passes. */
export function gameEndedByPasses(moves: MoveHistory, rules?: GameRules): boolean {
  if (moves.at(-1)?.x !== -1 || moves.at(-2)?.x !== -1) return false;
  return rules !== 'aga-button' || moveHistoryToArray(moves).findIndex((m) => m.x < 0) < moves.length - 2;
}
