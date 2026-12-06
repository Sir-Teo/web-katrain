import type { AppLocaleId, BoardState, Player } from '../types';
import { applyCapturesInPlace, getLiberties, getOpponent } from './gameLogic';
import type { KeyMoment } from './keyMoments';
import { resolveRenderedLocale, translate, translatePlural } from '../i18n/translate';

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

interface LineEvent {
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

export type BoardRegion =
  | 'upperLeft' | 'top' | 'upperRight'
  | 'leftSide' | 'center' | 'rightSide'
  | 'lowerLeft' | 'bottom' | 'lowerRight';

const REGIONS: readonly (readonly BoardRegion[])[] = [
  ['upperLeft', 'top', 'upperRight'],
  ['leftSide', 'center', 'rightSide'],
  ['lowerLeft', 'bottom', 'lowerRight'],
];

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
): { region: BoardRegion; points: number } | null {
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
  let best: { region: BoardRegion; points: number } | null = null;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const points = sums[r]![c]!;
      if (!best || points > best.points) best = { region: REGIONS[r]![c]!, points };
    }
  }
  return best && best.points >= MIN_REGION_POINTS ? best : null;
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const ORDINALS = ['', 'first', 'second', 'third', 'fourth'];

/**
 * How many stones, and which move of the line: words in English ("three
 * white stones", "on its third move"), numerals elsewhere, where the sentence
 * template carries its own counter word (3颗, 3子, 3개) or ordinal (第3手).
 */
function countValue(locale: AppLocaleId, n: number): string {
  return resolveRenderedLocale(locale) === 'en' ? WORDS[n] ?? String(n) : String(n);
}

function nthValue(locale: AppLocaleId, n: number): string {
  return resolveRenderedLocale(locale) === 'en' ? ORDINALS[n] ?? `${n}th` : String(n);
}

/** Captures matter more than ataris, and sooner more than later. */
function mostTelling(events: LineEvent[], by: Player): LineEvent | null {
  const own = events.filter((e) => e.by === by);
  return own.find((e) => e.kind === 'capture') ?? own[0] ?? null;
}

interface MomentExplanationInput {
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
 *
 * Each case is one whole sentence in the catalog (`moment.*`), chosen by who
 * plays the line, what it does and how soon, with the stone count as its
 * plural: a translation never has to stitch "captures" to "the white stone"
 * to "on its third move".
 */
export function explainKeyMoment(input: MomentExplanationInput, limit = 2, locale: AppLocaleId = 'en'): string[] {
  const { moment } = input;
  const mover = moment.player;
  const opponent = getOpponent(mover);
  const sentences: string[] = [];

  if (input.reply?.length && input.boardAfter) {
    const event = mostTelling(lineTactics(input.boardAfter, opponent, input.reply), opponent);
    if (event) {
      const params = {
        move: moment.moveLabel,
        reply: event.move,
        at: event.at,
        count: countValue(locale, event.stones),
        nth: nthValue(locale, event.ply),
      };
      sentences.push(
        event.ply === 1
          ? translatePlural(locale, `moment.reply.${event.kind}.${event.by}`, event.stones, params)
          : translatePlural(locale, `moment.replyLine.${event.kind}.${event.by}`, event.stones, params),
      );
    }
  }

  if (moment.pv.length > 0) {
    const event = mostTelling(lineTactics(input.boardBefore, mover, moment.pv), mover);
    if (event) {
      const params = {
        best: moment.bestLabel,
        reply: event.move,
        at: event.at,
        count: countValue(locale, event.stones),
        nth: nthValue(locale, event.ply),
      };
      sentences.push(
        event.ply === 1
          ? translatePlural(locale, `moment.best.${event.kind}.${event.by}`, event.stones, params)
          : translatePlural(locale, `moment.bestLine.${event.kind}.${event.by}`, event.stones, params),
      );
    }
  }

  if (input.territoryBefore && input.territoryAfter) {
    const swing = ownershipSwing(input.territoryBefore, input.territoryAfter, mover);
    if (swing) {
      const points = Math.round(swing.points);
      sentences.push(
        translatePlural(locale, `moment.territory.${opponent}`, points, {
          region: translate(locale, `moment.region.${swing.region}`),
          points,
        }),
      );
    }
  }

  return sentences.slice(0, limit);
}
