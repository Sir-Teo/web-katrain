import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import type { BoardState, Move, Player } from '../src/types';
import { createEmptyBoard } from '../src/utils/boardSize';
import { applyCapturesInPlace, isValidMove } from '../src/utils/gameLogic';
import { moveHistoryToArray } from '../src/utils/moveHistory';
import { parseSgf } from '../src/utils/sgf';

/**
 * A node used to keep its own copy of every move above it, so one long line
 * cost O(n^2): loading 10,000 moves took 2.6 s and 582 MB in Node. This guards
 * the shared history. The budgets are generous for CI; the real numbers are
 * logged.
 */

const SIZE = 19;
const MOVES = 10_000;

/** Deterministic random legal play: eyes get filled, so captures keep the game going. */
const randomGame = (seed: number): Move[] => {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const boards: BoardState[] = [createEmptyBoard(SIZE)];
  const moves: Move[] = [];
  let player: Player = 'black';
  const points = Array.from({ length: SIZE * SIZE }, (_, i) => i);
  while (moves.length < MOVES) {
    const board = boards[boards.length - 1]!;
    const previous = boards.length >= 2 ? boards[boards.length - 2] : undefined;
    for (let i = points.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [points[i], points[j]] = [points[j]!, points[i]!];
    }
    const point = points.find((p) => isValidMove(board, p % SIZE, Math.floor(p / SIZE), player, previous));
    let next = board;
    if (point === undefined) {
      moves.push({ x: -1, y: -1, player });
    } else {
      const x = point % SIZE;
      const y = Math.floor(point / SIZE);
      next = board.map((row) => [...row]);
      next[y]![x] = player;
      applyCapturesInPlace(next, x, y, player);
      moves.push({ x, y, player });
    }
    boards.push(next);
    player = player === 'black' ? 'white' : 'black';
  }
  return moves;
};

const toSgf = (moves: Move[]): string => {
  const coord = (n: number) => String.fromCharCode(97 + n);
  const body = moves
    .map((m) => `;${m.player === 'black' ? 'B' : 'W'}[${m.x < 0 ? '' : coord(m.x) + coord(m.y)}]`)
    .join('');
  return `(;GM[1]FF[4]SZ[${SIZE}]RU[Japanese]KM[6.5]${body})`;
};

/** Node's gc, if this process can expose it; heap numbers are only reported when it can. */
const exposeGc = (): (() => void) | null => {
  try {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as unknown;
    return typeof gc === 'function' ? (gc as () => void) : null;
  } catch {
    return null;
  }
};

describe('loadGame on one long line', () => {
  it('loads and walks 10,000 moves in linear time and memory', () => {
    const moves = randomGame(35);
    const sgf = parseSgf(toSgf(moves));
    const store = useGameStore.getState();
    store.updateSettings({ soundEnabled: false, loadSgfFastAnalysis: false, loadSgfRewind: true });
    store.resetGame();

    const gc = exposeGc();
    gc?.();
    const heapBefore = process.memoryUsage().heapUsed;
    let start = performance.now();
    useGameStore.getState().loadGame(sgf);
    const loadMs = performance.now() - start;
    gc?.();
    const heapMb = (process.memoryUsage().heapUsed - heapBefore) / 1048576;

    start = performance.now();
    useGameStore.getState().navigateEnd();
    const navigateEndMs = performance.now() - start;
    console.info(
      `${MOVES} moves: loadGame ${loadMs.toFixed(0)} ms, ${gc ? `${heapMb.toFixed(1)} MB retained` : 'heap not measured (no gc)'}; ` +
        `navigateEnd ${navigateEndMs.toFixed(0)} ms`
    );

    const end = useGameStore.getState();
    expect(end.currentNode.gameState.moveHistory.length).toBe(MOVES);
    expect(moveHistoryToArray(end.moveHistory)).toEqual(moves);
    expect(end.currentNode.parent!.gameState.moveHistory.at(-1)).toEqual(moves[MOVES - 2]);

    // Was 1.7 s and 617 MB to load, and 27 s to reach the end.
    expect(loadMs).toBeLessThan(2000);
    expect(navigateEndMs).toBeLessThan(500);
    if (gc) expect(heapMb).toBeLessThan(100);

    useGameStore.getState().resetGame();
  });
});
