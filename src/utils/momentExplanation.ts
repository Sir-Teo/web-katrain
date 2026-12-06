import type { BoardState, Player } from '../types';
import { applyCapturesInPlace, getLiberties, getOpponent } from './gameLogic';
import type { KeyMoment } from './keyMoments';

/**
 * Why a key moment mattered, in sentences built only from what the engine
 * reported.
 *
 * Review products that explain moves in prose either show a template built
 * from engine data or generate text, and generated text says confident,
 * wrong things about positions (the report on this roadmap names DecodeChess
 * as the cautionary case). Every sentence here is a fact read off the
 * analysis already stored on the game's nodes:
 *
 * - what the opponent's best reply to the played move does: captures or
 *   ataris in the first moves of that line;
 * - what the engine's own line does: the same, for the move it preferred;
 * - where the engine's ownership estimate moved: the region of the board
 *   that changed hands, from the territory grids before and after the move.
 *
 * Nothing is inferred beyond that, so a moment with no tactics and a diffuse
 * ownership change gets no explanation rather than an invented one.
 */

const COLUMNS = 'ABCDEFGHJKLMNOPQRST';

/** How deep into a line a capture or atari still counts as what the line is about. */
const LINE_PLIES = 4;

/** Below this, an ownership change in one region is noise in the estimate. */
const MIN_REGION_POINTS = 2;

/** `D4` on a board of `size`, or null for a pass or anything unreadable. */
export function parseGtpPoint(label: string, size: number): { x: number; y: number } | null {
  const match = /^([A-HJ-T])(\d{1,2})$/i.exec(label.trim());
  if (!match) return null;
  const x = COLUMNS.indexOf(match[1]!.toUpperCase());
  const y = size - Number(match[2]);
  if (x < 0 || x >= size || y < 0 || y >= size) return null;
  return { x, y };
}

export function gtpLabel(point: { x: number; y: number }, size: number): string {
  return `${COLUMNS[point.x]}${size - point.y}`;
}

export interface LineEvent {
  /** 1 for the line's first move. */
  ply: number;
  /** Who played the move that caused it. */
  by: Player;
  /** The move that caused it. */
  move: string;
  kind: 'capture' | 'atari';
  /** Stones captured, or in the group put in atari. */
  stones: number;
  /** Whose stones those are. */
  owner: Player;
  /** One of those stones, to point at. */
  at: string;
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/**
 * Plays `line` from `board`, `first` to move, and lists the captures and the
 * groups newly left with one liberty. Stops at a move onto an occupied point:
 * a line that no longer fits the board says nothing reliable after it.
 */
export function lineTactics(board: BoardState, first: Player, line: readonly string[], maxPlies = LINE_PLIES): LineEvent[] {
  const size = board.length;
  const b = board.map((row) => [...row]);
  const events: LineEvent[] = [];
  let mover = first;
  for (let i = 0; i < Math.min(line.length, maxPlies); i++) {
    const label = line[i]!;
    const point = parseGtpPoint(label, size);
    const opponent = getOpponent(mover);
    if (point) {
      if (b[point.y]![point.x] !== null) break;
      b[point.y]![point.x] = mover;
      const captured = applyCapturesInPlace(b, point.x, point.y, mover);
      if (captured.length > 0) {
        events.push({ ply: i + 1, by: mover, move: label, kind: 'capture', stones: captured.length, owner: opponent, at: gtpLabel(captured[0]!, size) });
      }
      const seen = new Set<string>();
      for (const [dx, dy] of NEIGHBOURS) {
        const nx = point.x + dx;
        const ny = point.y + dy;
        if (b[ny]?.[nx] !== opponent || seen.has(`${nx},${ny}`)) continue;
        const { liberties, group } = getLiberties(b, nx, ny);
        for (const stone of group) seen.add(`${stone.x},${stone.y}`);
        if (liberties === 1) {
          events.push({ ply: i + 1, by: mover, move: label, kind: 'atari', stones: group.length, owner: opponent, at: gtpLabel(group[0]!, size) });
        }
      }
    }
    mover = opponent;
  }
  return events;
}

const REGION_NAMES = [
  ['upper left', 'top', 'upper right'],
  ['left side', 'center', 'right side'],
  ['lower left', 'bottom', 'lower right'],
] as const;

/**
 * The region where ownership moved most against `mover`, in points: the sum
 * over its intersections of how far each moved toward the opponent. A point
 * that changes hands outright is worth two -- one gone from the mover's
 * count and one added to the opponent's -- which is how a score swings too.
 */
export function ownershipSwing(
  before: readonly (readonly number[])[],
  after: readonly (readonly number[])[],
  mover: Player,
): { region: string; points: number } | null {
  const size = before.length;
  if (size === 0 || after.length !== size) return null;
  const sign = mover === 'black' ? 1 : -1;
  const third = (i: number) => Math.min(2, Math.floor((i * 3) / size));
  const sums = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = before[y]?.[x];
      const b = after[y]?.[x];
      if (typeof a !== 'number' || typeof b !== 'number') return null;
      sums[third(y)]![third(x)]! += (a - b) * sign;
    }
  }
  // A swing in one region that the rest of the board paid back is not where
  // the move lost; say nothing unless the board as a whole moved too.
  const net = sums.flat().reduce((total, points) => total + points, 0);
  if (net < MIN_REGION_POINTS) return null;
  let best: { region: string; points: number } | null = null;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const points = sums[r]![c]!;
      if (!best || points > best.points) best = { region: REGION_NAMES[r]![c]!, points };
    }
  }
  return best && best.points >= MIN_REGION_POINTS ? best : null;
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n: number) => WORDS[n] ?? String(n);
const sideName = (player: Player) => (player === 'black' ? 'Black' : 'White');
const ORDINALS = ['', 'first', 'second', 'third', 'fourth'];
const ordinal = (n: number) => ORDINALS[n] ?? `${n}th`;

function stonesPhrase(event: LineEvent): string {
  const side = event.owner === 'black' ? 'black' : 'white';
  return event.stones === 1 ? `the ${side} stone at ${event.at}` : `${count(event.stones)} ${side} stones at ${event.at}`;
}

function eventPhrase(event: LineEvent): string {
  return event.kind === 'capture' ? `captures ${stonesPhrase(event)}` : `puts ${stonesPhrase(event)} in atari`;
}

/** Captures matter more than ataris, and sooner more than later. */
function mostTelling(events: LineEvent[], by: Player): LineEvent | null {
  const own = events.filter((e) => e.by === by);
  return own.find((e) => e.kind === 'capture') ?? own[0] ?? null;
}

export interface MomentExplanationInput {
  moment: Pick<KeyMoment, 'player' | 'moveLabel' | 'bestLabel' | 'pv'>;
  /** The position before the move: where the engine's line starts. */
  boardBefore: BoardState;
  /** The position after the move: where the opponent's reply starts. */
  boardAfter?: BoardState | null;
  /** The opponent's best line after the move, from the played node's analysis. */
  reply?: readonly string[] | null;
  /** Territory grids, black positive, before and after the move. */
  territoryBefore?: readonly (readonly number[])[] | null;
  territoryAfter?: readonly (readonly number[])[] | null;
}

/**
 * Up to two sentences, most telling first: what the reply punishes, then what
 * the engine's move achieves or where the points went.
 */
export function explainKeyMoment(input: MomentExplanationInput, limit = 2): string[] {
  const { moment } = input;
  const mover = moment.player;
  const opponent = getOpponent(mover);
  const sentences: string[] = [];

  if (input.reply?.length && input.boardAfter) {
    const event = mostTelling(lineTactics(input.boardAfter, opponent, input.reply), opponent);
    if (event) {
      sentences.push(
        event.ply === 1
          ? `After ${moment.moveLabel}, ${sideName(opponent)}'s best reply ${event.move} ${eventPhrase(event)}.`
          : `After ${moment.moveLabel}, ${sideName(opponent)}'s best line ${eventPhrase(event)} on its ${ordinal(event.ply)} move, ${event.move}.`,
      );
    }
  }

  if (moment.pv.length > 0) {
    const event = mostTelling(lineTactics(input.boardBefore, mover, moment.pv), mover);
    if (event) {
      sentences.push(
        event.ply === 1
          ? `${moment.bestLabel} ${eventPhrase(event)} at once.`
          : `The engine's line from ${moment.bestLabel} ${eventPhrase(event)} on its ${ordinal(event.ply)} move, ${event.move}.`,
      );
    }
  }

  if (input.territoryBefore && input.territoryAfter) {
    const swing = ownershipSwing(input.territoryBefore, input.territoryAfter, mover);
    if (swing) {
      const points = Math.round(swing.points);
      sentences.push(`The engine's territory estimate moved most in the ${swing.region}: about ${points} point${points === 1 ? '' : 's'} toward ${sideName(opponent)}.`);
    }
  }

  return sentences.slice(0, limit);
}
