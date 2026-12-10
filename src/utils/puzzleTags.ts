import type { AppLocaleId, BoardSize, BoardState, Player } from '../types';
import { translate, type PlainMessageKey } from '../i18n/translate';
import { parseGtpMove } from '../lib/gtp';
import { getOpponent } from './gameLogic';
import { getMovePhase } from './gameReport';

/**
 * What a puzzle from your own games is about, read off the board with a few
 * plain rules -- no search -- so a tag can be explained in one sentence and
 * tested on a hand-drawn position. A position can carry several, and none:
 * an untagged puzzle is still a puzzle.
 *
 * - **capture**: the move takes stones, puts a group in atari, or saves one
 *   of the mover's groups from atari.
 * - **ladder**: the move starts a ladder that works -- the group it ataris
 *   runs, keeps two liberties at most, and is taken.
 * - **ko**: the engine's line takes a single stone that could be taken back
 *   at once.
 * - **semeai** (capturing race): the move touches an opponent group of two or
 *   more stones with four liberties or fewer that is itself next to one of the
 *   mover's groups no better off.
 * - **life-and-death**: the move fills a small enclosed space (an eye space of
 *   seven points or fewer), or a group of three or more stones next to it
 *   changed hands across the move played (ownership swung by a full point).
 * - **connection**: the move joins two of the mover's groups, or separates two
 *   of the opponent's without capturing and without being left in atari.
 * - **endgame**: the move falls in the game's endgame by the report's phase
 *   split.
 */
export type PuzzleTag = 'capture' | 'ladder' | 'ko' | 'semeai' | 'life-and-death' | 'connection' | 'endgame';

export const PUZZLE_TAGS: readonly PuzzleTag[] = ['capture', 'ladder', 'ko', 'semeai', 'life-and-death', 'connection', 'endgame'];

const PUZZLE_TAG_KEYS = {
  capture: 'practice.topic.capture',
  ladder: 'practice.topic.ladder',
  ko: 'practice.topic.ko',
  semeai: 'practice.topic.semeai',
  'life-and-death': 'practice.topic.life-and-death',
  connection: 'practice.topic.connection',
  endgame: 'practice.topic.endgame',
} as const satisfies Record<PuzzleTag, PlainMessageKey>;

/** "Capture and atari", "Ko": a tag as Practice and Progress name it. */
export function puzzleTagLabel(tag: PuzzleTag, locale: AppLocaleId = 'en'): string {
  return translate(locale, PUZZLE_TAG_KEYS[tag]);
}

export function isPuzzleTag(value: unknown): value is PuzzleTag {
  return typeof value === 'string' && (PUZZLE_TAGS as readonly string[]).includes(value);
}

type Point = { x: number; y: number };

const neighbors = (size: number, x: number, y: number): Point[] => {
  const out: Point[] = [];
  if (x > 0) out.push({ x: x - 1, y });
  if (x < size - 1) out.push({ x: x + 1, y });
  if (y > 0) out.push({ x, y: y - 1 });
  if (y < size - 1) out.push({ x, y: y + 1 });
  return out;
};

interface Group {
  color: Player;
  stones: Point[];
  liberties: Point[];
  /** Index into the board, row-major, of the first stone: the group's id. */
  id: number;
}

/** The group at a point, with its liberties as points. */
function groupAt(board: BoardState, x: number, y: number): Group | null {
  const color = board[y]?.[x];
  if (!color) return null;
  const size = board.length;
  const seen = new Set<number>([y * size + x]);
  const libs = new Set<number>();
  const stones: Point[] = [];
  const stack: Point[] = [{ x, y }];
  let id = y * size + x;
  while (stack.length) {
    const point = stack.pop()!;
    stones.push(point);
    id = Math.min(id, point.y * size + point.x);
    for (const n of neighbors(size, point.x, point.y)) {
      const key = n.y * size + n.x;
      const stone = board[n.y]![n.x];
      if (stone === null) libs.add(key);
      else if (stone === color && !seen.has(key)) {
        seen.add(key);
        stack.push(n);
      }
    }
  }
  const liberties = [...libs].map((key) => ({ x: key % size, y: Math.floor(key / size) }));
  return { color, stones, liberties, id };
}

/** Distinct groups of `color` orthogonally next to a point. */
function adjacentGroups(board: BoardState, point: Point, color: Player): Group[] {
  const groups = new Map<number, Group>();
  for (const n of neighbors(board.length, point.x, point.y)) {
    if (board[n.y]![n.x] !== color) continue;
    const group = groupAt(board, n.x, n.y);
    if (group && !groups.has(group.id)) groups.set(group.id, group);
  }
  return [...groups.values()];
}

/**
 * Plays a stone on a copy of the board, taking what it captures. Null when the
 * point is taken or the move would be suicide.
 */
function play(board: BoardState, point: Point, color: Player): { board: BoardState; captured: Point[] } | null {
  if (board[point.y]?.[point.x] !== null) return null;
  const next = board.map((row) => [...row]);
  next[point.y]![point.x] = color;
  const captured: Point[] = [];
  for (const group of adjacentGroups(next, point, getOpponent(color))) {
    if (group.liberties.length > 0) continue;
    for (const stone of group.stones) {
      next[stone.y]![stone.x] = null;
      captured.push(stone);
    }
  }
  if (captured.length === 0 && (groupAt(next, point.x, point.y)?.liberties.length ?? 0) === 0) return null;
  return { board: next, captured };
}

const LADDER_MAX_DEPTH = 80;

/**
 * Whether the group at `point`, in atari with its owner to move, is taken in
 * a ladder, and how many times it ran first. The defender escapes by taking
 * an attacking stone that is itself in atari, or by reaching three liberties;
 * with two, the attacker tries an atari from each side.
 */
function readLadder(board: BoardState, point: Point, depth = 0): { captured: boolean; runs: number } {
  const group = groupAt(board, point.x, point.y);
  if (!group) return { captured: true, runs: 0 };
  if (group.liberties.length !== 1 || depth > LADDER_MAX_DEPTH) return { captured: false, runs: 0 };
  const attacker = getOpponent(group.color);
  // A counter-capture breaks the ladder.
  for (const stone of group.stones) {
    for (const enemy of adjacentGroups(board, stone, attacker)) {
      if (enemy.liberties.length === 1) return { captured: false, runs: 0 };
    }
  }
  const run = play(board, group.liberties[0]!, group.color);
  if (!run) return { captured: true, runs: 0 };
  const after = groupAt(run.board, point.x, point.y);
  const libs = after?.liberties.length ?? 0;
  if (libs <= 1) return { captured: true, runs: 1 };
  if (libs >= 3) return { captured: false, runs: 1 };
  for (const lib of after!.liberties) {
    const atari = play(run.board, lib, attacker);
    if (!atari) continue;
    // An atari whose own stone can simply be taken is no atari.
    if ((groupAt(atari.board, lib.x, lib.y)?.liberties.length ?? 0) < 2) continue;
    if ((groupAt(atari.board, point.x, point.y)?.liberties.length ?? 0) !== 1) continue;
    const next = readLadder(atari.board, point, depth + 1);
    if (next.captured) return { captured: true, runs: next.runs + 1 };
  }
  return { captured: false, runs: 1 };
}

/** The points a small empty region around `point` fills, or null past `limit`. */
function emptyRegion(board: BoardState, point: Point, limit: number): { points: Point[]; borders: Set<Player>; edge: boolean } | null {
  const size = board.length;
  const seen = new Set<number>([point.y * size + point.x]);
  const stack = [point];
  const points: Point[] = [];
  const borders = new Set<Player>();
  let edge = false;
  while (stack.length) {
    const current = stack.pop()!;
    points.push(current);
    if (points.length > limit) return null;
    if (current.x === 0 || current.y === 0 || current.x === size - 1 || current.y === size - 1) edge = true;
    for (const n of neighbors(size, current.x, current.y)) {
      const stone = board[n.y]![n.x];
      if (stone) {
        borders.add(stone);
        continue;
      }
      const key = n.y * size + n.x;
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push(n);
    }
  }
  return { points, borders, edge };
}

const ownershipFor = (ownership: readonly (readonly number[])[] | undefined, point: Point): number | null => {
  const value = ownership?.[point.y]?.[point.x];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

/** Mean ownership of a group, from its own side: +1 safely its own, -1 dead. */
function groupOwnership(ownership: readonly (readonly number[])[] | undefined, group: Group): number | null {
  let sum = 0;
  let count = 0;
  for (const stone of group.stones) {
    const value = ownershipFor(ownership, stone);
    if (value === null) continue;
    sum += value;
    count++;
  }
  if (count === 0) return null;
  const mean = sum / count;
  return group.color === 'black' ? mean : -mean;
}

/** Groups of either colour whose stones come within `radius` of the point. */
function nearbyGroups(board: BoardState, point: Point, radius: number): Group[] {
  const size = board.length;
  const groups = new Map<number, Group>();
  for (let y = Math.max(0, point.y - radius); y <= Math.min(size - 1, point.y + radius); y++) {
    for (let x = Math.max(0, point.x - radius); x <= Math.min(size - 1, point.x + radius); x++) {
      if (!board[y]![x]) continue;
      const group = groupAt(board, x, y);
      if (group && !groups.has(group.id)) groups.set(group.id, group);
    }
  }
  return [...groups.values()];
}

export interface PuzzlePositionInput {
  /** The board before the move, with `toPlay` to move. */
  board: BoardState;
  toPlay: Player;
  /** The engine's move. */
  best: Point;
  /** The engine's line from its move, GTP coordinates, best move first. */
  pv?: readonly string[];
  /** 1-based number of the move to find, for the phase. */
  moveNumber: number;
  /** Ownership before the move, Black-positive, [y][x]. */
  ownershipBefore?: readonly (readonly number[])[];
  /** Ownership after the move actually played, when one was. */
  ownershipAfter?: readonly (readonly number[])[];
  /** The move played, when it was not the engine's. */
  played?: Point | null;
}

const EYE_SPACE_LIMIT = 7;
const SEMEAI_MAX_LIBERTIES = 4;
const LIFE_SWING = 1;
const PV_KO_DEPTH = 8;

function hasCaptureTag(board: BoardState, best: Point, toPlay: Player): boolean {
  const opponent = getOpponent(toPlay);
  const after = play(board, best, toPlay);
  if (!after) return false;
  if (after.captured.length > 0) return true;
  if (adjacentGroups(after.board, best, opponent).some((group) => group.liberties.length === 1)) return true;
  // Saving a group from atari is the same skill from the other side.
  const before = adjacentGroups(board, best, toPlay);
  return before.some((group) => group.liberties.length === 1)
    && (groupAt(after.board, best.x, best.y)?.liberties.length ?? 0) >= 2;
}

function hasLadderTag(board: BoardState, best: Point, toPlay: Player): boolean {
  const after = play(board, best, toPlay);
  if (!after) return false;
  return adjacentGroups(after.board, best, getOpponent(toPlay)).some((group) => {
    if (group.liberties.length !== 1) return false;
    const read = readLadder(after.board, group.stones[0]!);
    return read.captured && read.runs >= 2;
  });
}

function hasKoTag(board: BoardState, toPlay: Player, best: Point, pv: readonly string[] | undefined): boolean {
  const size = board.length as BoardSize;
  const moves: Point[] = [best];
  for (const label of (pv ?? []).slice(1, PV_KO_DEPTH)) {
    const parsed = parseGtpMove(label, size);
    if (!parsed || parsed.kind !== 'move') break;
    moves.push({ x: parsed.x, y: parsed.y });
  }
  let current = board;
  let color = toPlay;
  for (const move of moves) {
    const result = play(current, move, color);
    if (!result) return false;
    // One stone taken by a single stone left with one liberty: the shape a
    // retake would repeat.
    if (result.captured.length === 1) {
      const capturer = groupAt(result.board, move.x, move.y);
      if (capturer && capturer.stones.length === 1 && capturer.liberties.length === 1) return true;
    }
    current = result.board;
    color = getOpponent(color);
  }
  return false;
}

function hasSemeaiTag(board: BoardState, best: Point, toPlay: Player): boolean {
  const opponent = getOpponent(toPlay);
  for (const target of adjacentGroups(board, best, opponent)) {
    if (target.stones.length < 2 || target.liberties.length > SEMEAI_MAX_LIBERTIES) continue;
    const touching = new Map<number, Group>();
    for (const stone of target.stones) {
      for (const own of adjacentGroups(board, stone, toPlay)) touching.set(own.id, own);
    }
    for (const own of touching.values()) {
      if (own.stones.length < 2 || own.liberties.length > SEMEAI_MAX_LIBERTIES) continue;
      if (Math.abs(own.liberties.length - target.liberties.length) <= 2) return true;
    }
  }
  return false;
}

function hasLifeAndDeathTag(input: PuzzlePositionInput): boolean {
  const { board, best } = input;
  const region = emptyRegion(board, best, EYE_SPACE_LIMIT);
  // A small space closed in by one colour (and the edge) is an eye space.
  if (region && region.borders.size === 1 && region.points.length >= 2) return true;
  if (!input.ownershipBefore || !input.ownershipAfter) return false;
  const centres = [best, ...(input.played ? [input.played] : [])];
  for (const centre of centres) {
    for (const group of nearbyGroups(board, centre, 2)) {
      if (group.stones.length < 3) continue;
      const before = groupOwnership(input.ownershipBefore, group);
      const after = groupOwnership(input.ownershipAfter, group);
      if (before !== null && after !== null && Math.abs(before - after) >= LIFE_SWING) return true;
    }
  }
  return false;
}

function hasConnectionTag(board: BoardState, best: Point, toPlay: Player): boolean {
  if (adjacentGroups(board, best, toPlay).length >= 2) return true;
  if (adjacentGroups(board, best, getOpponent(toPlay)).length < 2) return false;
  // A cut is a stone that stays between them: not a capture, which touches
  // several groups as a matter of course, and not a stone left in atari.
  const after = play(board, best, toPlay);
  return !!after && after.captured.length === 0 && (groupAt(after.board, best.x, best.y)?.liberties.length ?? 0) >= 2;
}

/** Every tag the position earns, in `PUZZLE_TAGS` order. */
export function tagPuzzlePosition(input: PuzzlePositionInput): PuzzleTag[] {
  const { board, best, toPlay } = input;
  if (board[best.y]?.[best.x] !== null) return [];
  const tags = new Set<PuzzleTag>();
  if (hasCaptureTag(board, best, toPlay)) tags.add('capture');
  if (hasLadderTag(board, best, toPlay)) tags.add('ladder');
  if (hasKoTag(board, toPlay, best, input.pv)) tags.add('ko');
  if (hasSemeaiTag(board, best, toPlay)) tags.add('semeai');
  if (hasLifeAndDeathTag(input)) tags.add('life-and-death');
  if (hasConnectionTag(board, best, toPlay)) tags.add('connection');
  if (getMovePhase(input.moveNumber, board.length) === 'endgame') tags.add('endgame');
  return PUZZLE_TAGS.filter((tag) => tags.has(tag));
}
