import type { BoardState, GameRules, Player } from '../types';
import type { KataGoAnalyzeInput } from '../engine/katago/remoteProtocol';
import { isBoardSize } from './boardSize';
import { applyCapturesInPlace, applySelfCaptureInPlace, boardsEqual, getLiberties, getOpponent } from './gameLogic';
import { isSuicideLegal, rulesFromSgf, rulesOf, rulesToSgf } from './goRules';
import { komiWithHandicapBonus } from './handicap';
import { coordinateToSgf, parseSgf } from './sgf';

export interface NativeRecord {
  width: number;
  height: number;
  turns: number;
  at(turn: number): KataGoAnalyzeInput;
  play(turn: number, x: number, y: number): NativeRecord;
  exportLine(turn: number): string;
}

export function blankNativeRecord(width: number, height: number, rules: GameRules) {
  return nativeRecord(`(;GM[1]FF[4]SZ[${width}:${height}]KM[${rulesOf(rules).defaultKomi}]RU[${rulesToSgf(rules)}])`, rules);
}

/** Keep non-square boards out of the square-only browser search and editor.
 * The standard parser validates the syntax and expands compressed point lists. */
export function nativeRecord(text: string, fallback: GameRules): NativeRecord {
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
  const ko = rulesOf(rules).ko;
  const size = width === height ? String(width) : width + ':' + height;
  const color = (player: Player) => player === 'black' ? 'B' : 'W';
  const setup = (['black', 'white'] as const).map(player => {
    const points = start.flatMap((row, y) => row.map((s, x) => s === player ? '[' + coordinateToSgf(x, y) + ']' : '')).join('');
    return points ? 'A' + color(player) + points : '';
  }).join('');
  const handicap = Number(props.HA?.[0]);
  const header = `(;GM[1]FF[4]SZ[${size}]KM[${record.komi}]RU[${rulesToSgf(rules)}]`
    + (Number.isInteger(handicap) && handicap > 0 ? `HA[${handicap}]` : '') + setup + `PL[${color(first)}]`;

  function line(moves: typeof record.moves, validate = false): NativeRecord {
    // Keep a bounded set of replay checkpoints, including the two boards
    // needed for ko and engine history. No checkpoint retains a move prefix.
    type Frame = { board: BoardState; previousBoard?: BoardState; previousPreviousBoard?: BoardState; currentPlayer: Player };
    const stride = Math.max(1, Math.ceil(moves.length / 384));
    const frames: Frame[] = [{ board: start, currentPlayer: first }];

    function replay(turn: number, editing = false): KataGoAnalyzeInput {
      if (!Number.isInteger(turn) || turn < 0 || turn > moves.length) throw new Error('Invalid turn.');
      const moveHistory = moves.slice(0, turn);
      // An edit still checks every relevant position, including those
      // between checkpoints. Imported moves retain the original SGF rules.
      const checkpoint = editing ? 0 : Math.min(Math.floor(turn / stride), frames.length - 1);
      let { board, previousBoard, previousPreviousBoard, currentPlayer } = frames[checkpoint]!;
      const history: BoardState[] = [];
      for (let i = checkpoint * stride; i < turn; i++) {
        const { x, y, player } = moves[i]!;
        if (editing && ko !== 'simple' && (ko === 'positional' || currentPlayer === getOpponent(moves[turn - 1]!.player))) {
          history.push(board);
        }
        previousPreviousBoard = previousBoard;
        previousBoard = board;
        currentPlayer = getOpponent(player);
        if (x >= 0) {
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
        if ((i + 1) % stride === 0) {
          frames[(i + 1) / stride] = { board, previousBoard, previousPreviousBoard, currentPlayer };
        }
      }
      if (editing && moves[turn - 1]!.x >= 0) {
        const forbidden = ko === 'simple' ? previousPreviousBoard && boardsEqual(board, previousPreviousBoard)
          : history.some(past => boardsEqual(board, past));
        if (forbidden) throw new Error('Illegal ko repetition.');
      }
      return { board, setup: { board: start, turn: 0 }, previousBoard, previousPreviousBoard, moveHistory, currentPlayer, komi, rules: rules! };
    }
    if (validate) replay(moves.length, true);
    return {
      width: width!, height: height!, turns: moves.length,
      at: turn => replay(turn),
      play(turn, x, y) {
        if (!(x === -1 && y === -1) && (!Number.isInteger(x) || !Number.isInteger(y) ||
            x < 0 || y < 0 || x >= width! || y >= height!)) throw new Error('Move outside the board.');
        if (!Number.isInteger(turn) || turn < 0 || turn > moves.length) throw new Error('Invalid turn.');
        const player = turn === 0 ? first : getOpponent(moves[turn - 1]!.player);
        const branch = [...moves.slice(0, turn), {x, y, player}];
        return line(branch, true);
      },
      exportLine(turn) {
        return header + moves.slice(0, turn).map(({x, y, player}) =>
          `;${color(player)}[${x < 0 ? '' : coordinateToSgf(x, y)}]`).join('') + ')';
      },
    };
  }
  return line(record.moves);
}
