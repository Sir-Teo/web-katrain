/**
 * KataGo's 9x9 opening book: the moves it settled on after months of search,
 * for the 80,000 most searched positions of each of its two rule sets.
 *
 * The files come from scripts/build-opening-book.py. Little-endian:
 *
 *   'KGB1', komi (float32), positions (uint32), bytes of keys (uint32)
 *   keys: ascending 40-bit position hashes, each as a varint of its distance
 *     from the one before
 *   per position, in the same order: number of moves (uint8), the mover's
 *     lead under best play x 100 (int16), then per move, best first: point
 *     (uint8, y * 9 + x, 81 for a pass), the mover's win rate x 200 (uint8),
 *     points lost against the best move x 40 (uint8)
 *
 * A position is stored once for all eight orientations of the board, under
 * the one whose text sorts first. Positions where a ko could forbid a move are
 * not in the file, since the stones alone do not say which case it is.
 */
import type { BoardState, GameNode, GameRules, Player } from '../types';
import { rulesOf } from './goRules';
import { publicUrl } from './publicUrl';

const SIZE = 9;
const AREA = SIZE * SIZE;
const PASS = AREA;

export interface OpeningBook {
  komi: number;
  keys: Float64Array;
  offsets: Uint32Array;
  bytes: DataView;
}

export interface BookMove {
  /** Equivalent points by the position's symmetry, or null for a pass. */
  points: Array<{ x: number; y: number }> | null;
  /** The mover's, 0..1, at the book's komi. */
  winRate: number;
  pointsLost: number;
}

export interface BookPosition {
  /** The mover's lead under best play, at the book's komi. */
  lead: number;
  /** Best first. */
  moves: BookMove[];
}

export function decodeOpeningBook(buffer: ArrayBuffer): OpeningBook {
  const bytes = new DataView(buffer);
  if (buffer.byteLength < 16 || bytes.getUint32(0) !== 0x4b474231) throw new Error('Not an opening book');
  const count = bytes.getUint32(8, true);
  const keys = new Float64Array(count);
  const offsets = new Uint32Array(count);
  let at = 16;
  let key = 0;
  for (let i = 0; i < count; i++) {
    let scale = 1;
    let byte: number;
    do {
      byte = bytes.getUint8(at++);
      key += (byte & 127) * scale;
      scale *= 128;
    } while (byte > 127);
    keys[i] = key;
  }
  if (at !== 16 + bytes.getUint32(12, true)) throw new Error('Damaged opening book');
  for (let i = 0; i < count; i++) {
    offsets[i] = at;
    at += 3 + 3 * bytes.getUint8(at);
  }
  if (at !== buffer.byteLength) throw new Error('Damaged opening book');
  return { komi: bytes.getFloat32(4, true), keys, offsets, bytes };
}

/** Where point (x, y) goes under each of the board's eight symmetries. */
const MAPS: readonly (readonly number[])[] = Array.from({ length: 8 }, (_, s) =>
  Array.from({ length: AREA }, (_, p) => {
    const x = p % SIZE;
    const y = Math.floor(p / SIZE);
    const [a, b] = s < 4 ? [x, y] : [y, x];
    return (s & 2 ? SIZE - 1 - b : b) * SIZE + (s & 1 ? SIZE - 1 - a : a);
  }));

/** cyrb53's mixing, cut to 40 bits; the script computes the same. */
function positionHash(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 & 0xff) * 2 ** 32 + (h1 >>> 0);
}

export function findInOpeningBook(book: OpeningBook, board: BoardState, toPlay: Player): BookPosition | null {
  if (board.length !== SIZE) return null;
  let text = '';
  let orientations: number[] = [];
  for (let s = 0; s < 8; s++) {
    const out = new Array<string>(AREA);
    for (let p = 0; p < AREA; p++) {
      const stone = board[Math.floor(p / SIZE)]![p % SIZE];
      out[MAPS[s]![p]!] = stone === 'black' ? '1' : stone === 'white' ? '2' : '0';
    }
    const candidate = out.join('');
    if (!text || candidate < text) {
      text = candidate;
      orientations = [s];
    } else if (candidate === text) orientations.push(s);
  }

  const key = positionHash((toPlay === 'black' ? '1' : '2') + text);
  let low = 0;
  let high = book.keys.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (book.keys[middle]! < key) low = middle + 1;
    else high = middle;
  }
  if (book.keys[low] !== key) return null;

  const at = book.offsets[low]!;
  const { bytes } = book;
  const moves = Array.from({ length: bytes.getUint8(at) }, (_, i): BookMove => {
    const from = at + 3 + 3 * i;
    const point = bytes.getUint8(from);
    const points = point === PASS ? null : [...new Set(orientations.map((s) => MAPS[s]!.indexOf(point)))]
      .map((p) => ({ x: p % SIZE, y: Math.floor(p / SIZE) }));
    return { points, winRate: bytes.getUint8(from + 1) / 200, pointsLost: bytes.getUint8(from + 2) / 40 };
  });
  return { lead: bytes.getInt16(at + 1, true) / 100, moves };
}

/**
 * The book for a game's rules, or null when neither is close enough. Komi may
 * differ from the book's by half a point: the usual 6.5 and 7.5 are both half
 * a point above it. What a move costs hardly changes; the win rate does.
 */
export function openingBookFile(size: number, rules: GameRules, komi: number): string | null {
  if (size !== SIZE) return null;
  const { scoring, tax, hasButton } = rulesOf(rules);
  if (hasButton || tax !== (scoring === 'territory' ? 'seki' : 'none')) return null;
  const [file, bookKomi] = scoring === 'territory' ? ['9x9-territory.bin', 6] as const : ['9x9-area.bin', 7] as const;
  return Math.abs(komi - bookKomi) <= 0.5 ? file : null;
}

const loaded = new Map<string, Promise<OpeningBook>>();

/** Fetches a book once per visit; a failure is forgotten, so a later position tries again. */
export function loadOpeningBook(file: string): Promise<OpeningBook> {
  let book = loaded.get(file);
  if (!book) {
    book = fetch(publicUrl(`books/${file}`)).then(async (response) => {
      if (!response.ok) throw new Error(`Opening book: HTTP ${response.status}`);
      return decodeOpeningBook(await response.arrayBuffer());
    });
    book.catch(() => loaded.delete(file));
    loaded.set(file, book);
  }
  return book;
}

/** A pass ends the opening, and the page after one is another position with the same stones. */
export const mayBeInOpeningBook = (node: GameNode): boolean => !node.move || node.move.x >= 0;
