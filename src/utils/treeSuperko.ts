import type { BoardState, GameNode, GameRules, Player } from '../types';
import { rulesOf, type KoRule } from './goRules';
import { moveHistoryToArray } from './moveHistory';
import { positionalKey } from './superko';

// Stored positions are immutable: setup edits, replay and undo replace boards.
// Cache only those boards, never the caller's mutable move simulation. A weak
// key lets discarded games and edit snapshots be collected normally. Caching
// boards rather than whole ancestor sets also avoids quadratic history storage.
const storedBoardKeys = new WeakMap<BoardState, string>();

const storedBoardKey = (board: BoardState): string => {
  let key = storedBoardKeys.get(board);
  if (key === undefined) {
    key = positionalKey(board);
    storedBoardKeys.set(board, key);
  }
  return key;
};

/** Complete, exact repetition context for transport to the engine. Passes and
 * annotation nodes may repeat keys; their order and multiplicity do not affect
 * superko. Simple-ko games need no extra history payload. */
export const repetitionHistoryForNode = (from: GameNode, rules: GameRules): string[] | undefined => {
  if (rulesOf(rules).ko === 'simple') return undefined;
  const keys = new Set<string>();
  const first = firstKoTurn(from, rules);
  for (let node: GameNode | null = from; node; node = node.parent) {
    if (first && node.gameState.moveHistory.length < first) break;
    keys.add(`${node.gameState.currentPlayer[0]}|${storedBoardKey(node.gameState.board)}`);
  }
  return [...keys].sort();
};

/** Check this variation's ancestors, including the current position. */
export const lineViolatesSuperko = (
  from: GameNode,
  newBoard: BoardState,
  nextPlayerToMove: Player,
  koRule: KoRule,
  rules?: GameRules,
): boolean => {
  if (koRule === 'simple') return false;
  const first = firstKoTurn(from, rules);
  const nextKey = positionalKey(newBoard);
  for (let node: GameNode | null = from; node; node = node.parent) {
    const position = node.gameState;
    if (first && position.moveHistory.length < first) break;
    if (koRule === 'situational' && position.currentPlayer !== nextPlayerToMove) continue;
    if (storedBoardKey(position.board) === nextKey) return true;
  }
  return false;
};

// Taking the button starts a new ko history at the resulting position.
function firstKoTurn(node: GameNode, rules?: GameRules): number {
  return rules === 'aga-button' ? moveHistoryToArray(node.gameState.moveHistory).findIndex((m) => m.x < 0) + 1 : 0;
}
