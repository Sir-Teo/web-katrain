import { territoryBalance } from './territoryBalance';
import type { AppLocaleId, BoardState, GameNode, GameRules, Player } from '../types';
import { translate } from '../i18n/translate';
import { applyCapturesInPlace, applySelfCaptureInPlace, boardsEqual, getLiberties, getOpponent } from './gameLogic';
import { isSuicideLegal, rulesOf } from './goRules';
import { komiWithHandicapBonus } from './handicap';
import { engineSetupForNode, engineHistoryBoards } from './positionHistory';
import { positionalKey, situationalKey } from './superko';
import { repetitionHistoryForNode } from './treeSuperko';
import { appendMove, type MoveHistory } from './moveHistory';

/**
 * A position as the engine is handed it, independent of any game tree.
 *
 * The drill grades guesses on a node of the game being reviewed, and a practice
 * card grades them on a position replayed from storage. Both need the same
 * search -- the position after the guess -- so both describe their position this
 * way and share `playGuess` to step it forward.
 */
export interface EnginePosition {
  board: BoardState;
  /** The board before the last move: the simple-ko reference. */
  previousBoard?: BoardState;
  previousPreviousBoard?: BoardState;
  currentPlayer: Player;
  /** Every move from the start, for the turn number and the network's recent-move planes. */
  moveHistory: MoveHistory;
  setup?: import('./positionHistory').EngineSetup;
  territoryBalance?: number;
  /** Situational keys of every position on the line, for the superko rulesets. */
  repetitionHistory?: string[];
  /** As handed to the engine: the game's komi plus any handicap bonus. */
  komi: number;
  rules: GameRules;
}

/** The engine's view of `node`, built the way the live analysis builds it. */
export function enginePositionForNode(node: GameNode, rootBoard: BoardState, rules: GameRules): EnginePosition {
  const { previousBoard, previousPreviousBoard } = engineHistoryBoards(node);
  return {
    board: node.gameState.board,
    previousBoard,
    previousPreviousBoard,
    currentPlayer: node.gameState.currentPlayer,
    moveHistory: node.gameState.moveHistory,
    setup: engineSetupForNode(node),
    territoryBalance: territoryBalance(node.gameState, rules),
    repetitionHistory: repetitionHistoryForNode(node, rules),
    komi: komiWithHandicapBonus(rootBoard, rules, node.gameState.komi),
    rules,
  };
}

type IllegalGuessReason = 'off-board' | 'occupied' | 'suicide' | 'ko' | 'superko';

type PlayGuessResult =
  | { ok: true; position: EnginePosition }
  | { ok: false; reason: IllegalGuessReason };

/**
 * The position after the side to move plays `point`, or why it cannot.
 *
 * Legality matters here more than it looks: the engine is asked to search the
 * resulting position, and a suicide or a ko retake would hand it a board the
 * game could never reach -- and the grade built on that search would be
 * nonsense delivered with a number attached.
 */
export function playGuess(position: EnginePosition, point: { x: number; y: number }): PlayGuessResult {
  const { board, currentPlayer: player, rules } = position;
  const size = board.length;
  if (point.x < 0 || point.y < 0 || point.x >= size || point.y >= size) return { ok: false, reason: 'off-board' };
  if (board[point.y]?.[point.x]) return { ok: false, reason: 'occupied' };

  const next = board.map((row) => [...row]);
  next[point.y]![point.x] = player;
  const captured = applyCapturesInPlace(next, point.x, point.y, player);
  if (captured.length === 0) {
    const { liberties, group } = getLiberties(next, point.x, point.y);
    if (liberties === 0) {
      // Single-stone suicide stays illegal everywhere; see `isValidMove`.
      if (!isSuicideLegal(rules) || group.length <= 1) return { ok: false, reason: 'suicide' };
      applySelfCaptureInPlace(next, point.x, point.y);
    }
  }
  if (position.previousBoard && boardsEqual(next, position.previousBoard)) return { ok: false, reason: 'ko' };

  const opponent = getOpponent(player);
  const koRule = rulesOf(rules).ko;
  const history = position.repetitionHistory;
  if (koRule !== 'simple' && history?.length) {
    const key = positionalKey(next);
    // Keys are `${player initial}|${positional key}`; see `situationalKey`.
    const repeats = koRule === 'situational'
      ? history.includes(situationalKey(next, opponent))
      : history.some((entry) => entry.slice(entry.indexOf('|') + 1) === key);
    if (repeats) return { ok: false, reason: 'superko' };
  }

  const repetitionHistory = history
    ? [...new Set([...history, situationalKey(next, opponent)])].sort()
    : undefined;
  return {
    ok: true,
    position: {
      board: next,
      previousBoard: board,
      previousPreviousBoard: position.previousBoard,
      currentPlayer: opponent,
      moveHistory: appendMove(position.moveHistory, { x: point.x, y: point.y, player }),
      setup: position.setup,
      territoryBalance: position.territoryBalance === undefined ? undefined :
        position.territoryBalance + (rulesOf(rules).scoring === 'area' ? 0 : player === 'black' ? 1 : -1),
      repetitionHistory,
      komi: position.komi,
      rules,
    },
  };
}

export function illegalGuessText(reason: IllegalGuessReason, locale: AppLocaleId = 'en'): string {
  switch (reason) {
    case 'suicide':
      return translate(locale, 'store.guess.suicide');
    case 'ko':
      return translate(locale, 'store.guess.ko');
    case 'superko':
      return translate(locale, 'store.guess.superko');
    default:
      return translate(locale, 'store.guess.occupied');
  }
}
