import type { BoardState, GameRules, Player } from '../types';
import type { KataGoAnalyzeInput } from '../engine/katago/remoteProtocol';
import { isBoardSize } from './boardSize';
import { applyCapturesInPlace, applySelfCaptureInPlace, getLiberties, getOpponent } from './gameLogic';
import { isSuicideLegal, rulesFromSgf } from './goRules';
import { komiWithHandicapBonus } from './handicap';
import { parseSgf } from './sgf';

/** Keep non-square boards out of the square-only browser search and editor.
 * The standard parser validates the syntax and expands compressed point lists. */
export function nativeRecord(text: string, fallback: GameRules) {
  const record = parseSgf(text, { rectangular: true });
  const { props } = record.tree;
  const [width, height = width, extra] = (props.SZ?.[0] ?? '19').split(':').map(Number);
  if (!width || !height || extra !== undefined || !isBoardSize(width) || !isBoardSize(height)) {
    throw new Error('Both dimensions must be between 2 and 19.');
  }
  if (record.truncated) throw new Error('Incomplete SGF.');
  const rules = props.RU ? rulesFromSgf(props.RU[0]) : fallback;
  if (!rules) throw new Error('Unsupported SGF rules.');
  for (let next = record.tree.children[0]; next; next = next.children[0]) {
    if (next.props.AB || next.props.AW || next.props.AE || next.props.PL) {
      throw new Error('This reader requires setup stones and player overrides at the root only.');
    }
  }
  if (record.initialBoard.some((row, y) => row.some((stone, x) => stone && (x >= width || y >= height)))) {
    throw new Error('Setup stone outside the board.');
  }
  const start = record.initialBoard.slice(0, height).map((row) => row.slice(0, width));
  const komi = komiWithHandicapBonus(start, rules, record.komi);
  const first: Player = record.moves[0]?.player ?? (props.PL?.[0] === 'W' || (!props.PL && Number(props.HA?.[0]) > 1) ? 'white' : 'black');
  function at(turn: number): KataGoAnalyzeInput {
    if (!Number.isInteger(turn) || turn < 0 || turn > record.moves.length) throw new Error('Invalid turn.');
    const moveHistory = record.moves.slice(0, turn);
    let board = start;
    let previousBoard: BoardState | undefined;
    let previousPreviousBoard: BoardState | undefined;
    let currentPlayer = first;
    for (const { x, y, player } of moveHistory) {
      previousPreviousBoard = previousBoard;
      previousBoard = board;
      currentPlayer = getOpponent(player);
      if (x < 0) continue;
      if (board[y]?.[x] !== null) throw new Error('Move outside the board or on an occupied point.');
      board = board.map((row) => [...row]);
      board[y]![x] = player;
      applyCapturesInPlace(board, x, y, player);
      const group = getLiberties(board, x, y);
      if (!group.liberties) {
        if (!isSuicideLegal(rules!) || group.group.length < 2) throw new Error('Illegal suicide.');
        applySelfCaptureInPlace(board, x, y);
      }
    }
    return { board, setup: { board: start, turn: 0 }, previousBoard, previousPreviousBoard, moveHistory, currentPlayer, komi, rules: rules! };
  }
  return { width, height, turns: record.moves.length, at };
}
