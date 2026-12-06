import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { boardFromDiagram, hasModel, loadHarnessModel } from './helpers/engineHarness';
import {
  MIDGAME_19,
  MIDGAME_9,
  collectGarbage,
  createStubModel,
  memoryInUse,
  useWasmBackend,
} from './helpers/searchPerf';
import {
  MctsSearch,
  ROOT_EVAL_BUDGET_MS,
  rootSymmetrySamplesForBackend,
  type OwnershipMode,
} from '../src/engine/katago/analyzeMcts';
import { BOARD_AREA, BOARD_SIZE, PASS_MOVE, playMove, setBoardSize } from '../src/engine/katago/fastBoard';
import { NnCache } from '../src/engine/katago/nnCache';
import type { KataGoModelV8Tf } from '../src/engine/katago/modelV8';
import type { BoardState, Move } from '../src/types';

/**
 * Search measurements, off by default: they take a minute or two and print
 * numbers rather than check them.
 *
 *   SEARCH_PERF=1 npx vitest run test/searchPerf.test.ts --reporter=verbose
 *   SEARCH_PERF=1 SEARCH_PERF_OUT=/tmp/after.json npx vitest run test/searchPerf.test.ts
 *
 * - heap per node: memory the tree holds per node it created, with a stub
 *   network so nothing but the tree is allocated;
 * - ms per visit over the stub network: the search's own cost per visit;
 * - visits a second with the bundled b6 network on single-threaded WASM;
 * - time to the first visit after a re-root, which waits for the new root's
 *   evaluation (with however many symmetries it averages) and one batch, set
 *   up as the worker sets it up: the backend's symmetry cap, the root
 *   evaluation's time budget, adaptive batches; and for comparison with every
 *   symmetry the cap allows;
 * - how often the network output cache answers, over consecutive positions of
 *   a game searched one after another (with and without pre-root history in
 *   the inputs), and over the same positions searched a second time.
 */

const results: Record<string, number> = {};
const report = (key: string, value: number): void => {
  results[key] = Math.round(value * 1000) / 1000;
  console.log(`${key}: ${results[key]}`);
};

const searchArgs = (model: KataGoModelV8Tf, board: BoardState, ownershipMode: OwnershipMode, maxChildren: number) => ({
  model,
  board,
  currentPlayer: 'black' as const,
  moveHistory: [] as Move[],
  komi: 6.5,
  rules: 'japanese' as const,
  nnRandomize: true,
  conservativePass: true,
  maxChildren,
  ownershipMode,
  wideRootNoise: 0.04,
});

async function heapPerNode(
  model: KataGoModelV8Tf,
  diagram: string,
  ownershipMode: OwnershipMode,
  maxChildren: number,
  visits: number,
): Promise<{ bytesPerNode: number; nodes: number; candidatesPerNode: number }> {
  const board = boardFromDiagram(diagram);
  setBoardSize(board.length);
  // Warm everything the search allocates once per board size before measuring.
  const warm = await MctsSearch.create(searchArgs(model, board, ownershipMode, maxChildren));
  await warm.run({ visits: 64, maxTimeMs: 600000, batchSize: 8 });
  collectGarbage();
  const before = memoryInUse();
  const search = await MctsSearch.create(searchArgs(model, board, ownershipMode, maxChildren));
  await search.run({ visits, maxTimeMs: 600000, batchSize: 8 });
  collectGarbage();
  const after = memoryInUse();
  const stats = search.getTreeStats();
  return {
    bytesPerNode: (after - before) / stats.nodes,
    nodes: stats.nodes,
    candidatesPerNode: stats.candidateMoves / Math.max(1, stats.expandedNodes),
  };
}

async function msPerVisit(
  model: KataGoModelV8Tf,
  diagram: string,
  maxChildren: number,
  visits: number,
  repeats: number,
): Promise<number> {
  const board = boardFromDiagram(diagram);
  setBoardSize(board.length);
  let best = Number.POSITIVE_INFINITY;
  for (let r = 0; r < repeats; r++) {
    const search = await MctsSearch.create(searchArgs(model, board, 'root', maxChildren));
    const t0 = performance.now();
    await search.run({ visits, maxTimeMs: 600000, batchSize: 8 });
    const elapsed = performance.now() - t0;
    const reached = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).rootVisits;
    best = Math.min(best, elapsed / reached);
  }
  return best;
}

async function visitsPerSecond(model: KataGoModelV8Tf, diagram: string, visits: number, repeats: number): Promise<number> {
  const board = boardFromDiagram(diagram);
  setBoardSize(board.length);
  let best = 0;
  for (let r = 0; r < repeats; r++) {
    const search = await MctsSearch.create({
      ...searchArgs(model, board, 'root', 64),
      rootSymmetrySamples: 1,
    });
    const t0 = performance.now();
    await search.run({ visits, maxTimeMs: 600000, batchSize: 4 });
    const elapsed = performance.now() - t0;
    const reached = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).rootVisits;
    best = Math.max(best, (reached - 1) / (elapsed / 1000));
  }
  return best;
}

/** The board after `move` is played by `player`, with no captures (the test positions have none). */
const withMove = (board: BoardState, x: number, y: number, player: 'black' | 'white'): BoardState => {
  const next = board.map((row) => row.slice());
  next[y]![x] = player;
  return next;
};

async function reRootTiming(
  model: KataGoModelV8Tf,
  diagram: string,
  rootSymmetrySamples: number,
  rootEvalBudgetMs: number | undefined,
  repeats: number,
): Promise<{ reRootMs: number; firstVisitMs: number; rootSymmetries: number }> {
  const board = boardFromDiagram(diagram);
  setBoardSize(board.length);
  let bestReRoot = Number.POSITIVE_INFINITY;
  let bestFirst = Number.POSITIVE_INFINITY;
  let rootSymmetries = 0;
  for (let r = 0; r < repeats; r++) {
    const search = await MctsSearch.create({
      ...searchArgs(model, board, 'root', 64),
      rootSymmetrySamples,
      rootEvalBudgetMs,
    });
    await search.run({ visits: 120, maxTimeMs: 600000, batchSize: 4, adaptiveBatch: true });
    const best = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).moves[0]!;
    expect(best.x).toBeGreaterThanOrEqual(0);
    const move = best.y * BOARD_SIZE + best.x;
    // Only root evaluations ask for ownership here, so these are the root's views.
    const rootForward = vi.spyOn(model, 'forward');
    const t0 = performance.now();
    const ok = await search.reRootToChild({
      move: move === PASS_MOVE ? PASS_MOVE : move,
      board: withMove(board, best.x, best.y, 'black'),
      previousBoard: board,
      currentPlayer: 'white',
      moveHistory: [{ x: best.x, y: best.y, player: 'black' }],
      komi: 6.5,
      rules: 'japanese',
    });
    const t1 = performance.now();
    expect(ok).toBe(true);
    rootSymmetries = rootForward.mock.calls.reduce((sum, call) => sum + call[0].shape[0], 0);
    rootForward.mockRestore();
    const visitsBefore = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).rootVisits;
    await search.run({ visits: 50000, maxTimeMs: 25, batchSize: 1 });
    const t2 = performance.now();
    const visitsAfter = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).rootVisits;
    expect(visitsAfter).toBeGreaterThan(visitsBefore);
    bestReRoot = Math.min(bestReRoot, t1 - t0);
    bestFirst = Math.min(bestFirst, t2 - t0);
  }
  return { reRootMs: bestReRoot, firstVisitMs: bestFirst, rootSymmetries };
}

/** The board after `player` plays at (x, y), captures included. */
function play(board: BoardState, x: number, y: number, player: 'black' | 'white'): BoardState {
  const stones = new Uint8Array(BOARD_AREA);
  board.forEach((row, yy) =>
    row.forEach((c, xx) => {
      if (c) stones[yy * BOARD_SIZE + xx] = c === 'black' ? 1 : 2;
    })
  );
  playMove({ stones, koPoint: -1 }, y * BOARD_SIZE + x, player === 'black' ? 1 : 2, []);
  return board.map((row, yy) =>
    row.map((_, xx) => {
      const v = stones[yy * BOARD_SIZE + xx];
      return v === 1 ? 'black' : v === 2 ? 'white' : null;
    })
  );
}

/**
 * Cache hits as a share of lookups, searching the positions of a short game one
 * after another with a fresh search each (as the worker does when the tree
 * cannot be reused), all sharing one cache.
 */
async function cacheHitRates(
  model: KataGoModelV8Tf,
  diagram: string,
  positions: number,
  visits: number,
): Promise<{ consecutive: number; consecutiveWithHistory: number; secondPass: number }> {
  const start = boardFromDiagram(diagram);
  setBoardSize(start.length);
  const boards: BoardState[] = [start];
  const moves: Move[] = [];
  for (let k = 0; k < positions - 1; k++) {
    const player = k % 2 === 0 ? 'black' : 'white';
    const search = await MctsSearch.create({
      ...searchArgs(model, boards[k]!, 'root', 64),
      currentPlayer: player,
      moveHistory: moves.slice(),
      previousBoard: boards[k - 1],
    });
    await search.run({ visits: 100, maxTimeMs: 600000, batchSize: 4 });
    const best = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).moves[0]!;
    moves.push({ x: best.x, y: best.y, player });
    boards.push(best.x < 0 ? boards[k]! : play(boards[k]!, best.x, best.y, player));
  }

  const pass = async (cache: NnCache, ignorePreRootHistory: boolean): Promise<number> => {
    const before = cache.stats();
    for (let k = 0; k < positions; k++) {
      const search = await MctsSearch.create({
        ...searchArgs(model, boards[k]!, 'root', 64),
        currentPlayer: k % 2 === 0 ? 'black' : 'white',
        moveHistory: moves.slice(0, k),
        previousBoard: boards[k - 1],
        previousPreviousBoard: boards[k - 2],
        ignorePreRootHistory,
        nnCache: cache,
      });
      await search.run({ visits, maxTimeMs: 600000, batchSize: 4 });
    }
    const after = cache.stats();
    const hits = after.hits - before.hits;
    return hits / (hits + after.misses - before.misses);
  };

  const shared = new NnCache();
  const consecutive = await pass(shared, true);
  const secondPass = await pass(shared, true);
  const consecutiveWithHistory = await pass(new NnCache(), false);
  return { consecutive, consecutiveWithHistory, secondPass };
}

describe.skipIf(!hasModel() || !process.env.SEARCH_PERF)('search measurements', () => {
  it('measures memory and time per visit over a stub network', async () => {
    const real = await loadHarnessModel();
    const stub = createStubModel(real);

    const h19 = await heapPerNode(stub, MIDGAME_19, 'root', 361, 4000);
    report('stub19.heapBytesPerNode', h19.bytesPerNode);
    report('stub19.nodes', h19.nodes);
    report('stub19.candidatesPerNode', h19.candidatesPerNode);
    const h19tree = await heapPerNode(stub, MIDGAME_19, 'tree', 361, 4000);
    report('stub19tree.heapBytesPerNode', h19tree.bytesPerNode);
    const h19c64 = await heapPerNode(stub, MIDGAME_19, 'root', 64, 4000);
    report('stub19c64.heapBytesPerNode', h19c64.bytesPerNode);
    const h9 = await heapPerNode(stub, MIDGAME_9, 'root', 361, 4000);
    report('stub9.heapBytesPerNode', h9.bytesPerNode);

    report('stub19.msPerVisit', await msPerVisit(stub, MIDGAME_19, 361, 6000, 3));
    report('stub19c64.msPerVisit', await msPerVisit(stub, MIDGAME_19, 64, 6000, 3));
    report('stub9.msPerVisit', await msPerVisit(stub, MIDGAME_9, 361, 6000, 3));
  }, 600000);

  it('measures the bundled network on WASM', async () => {
    const real = await loadHarnessModel();
    await useWasmBackend();
    expect(tf.getBackend()).toBe('wasm');

    report('wasm19.visitsPerSecond', await visitsPerSecond(real, MIDGAME_19, 200, 2));
    report('wasm9.visitsPerSecond', await visitsPerSecond(real, MIDGAME_9, 400, 2));

    const wasmSamples = rootSymmetrySamplesForBackend('wasm');
    for (const [name, diagram] of [['wasm19', MIDGAME_19], ['wasm9', MIDGAME_9]] as const) {
      const budgeted = await reRootTiming(real, diagram, wasmSamples, ROOT_EVAL_BUDGET_MS, 2);
      report(`${name}.reRootMs`, budgeted.reRootMs);
      report(`${name}.firstVisitAfterReRootMs`, budgeted.firstVisitMs);
      report(`${name}.rootSymmetries`, budgeted.rootSymmetries);
      const every = await reRootTiming(real, diagram, wasmSamples, undefined, 2);
      report(`${name}.allSymmetries.reRootMs`, every.reRootMs);
      report(`${name}.allSymmetries.firstVisitAfterReRootMs`, every.firstVisitMs);
      report(`${name}.allSymmetries.rootSymmetries`, every.rootSymmetries);
    }

    const rates = await cacheHitRates(real, MIDGAME_9, 8, 200);
    report('wasm9.cache.consecutive.hitRate', rates.consecutive);
    report('wasm9.cache.consecutiveWithHistory.hitRate', rates.consecutiveWithHistory);
    report('wasm9.cache.secondPass.hitRate', rates.secondPass);

    if (process.env.SEARCH_PERF_OUT) {
      mkdirSync(dirname(process.env.SEARCH_PERF_OUT), { recursive: true });
      writeFileSync(process.env.SEARCH_PERF_OUT, `${JSON.stringify(results, null, 2)}\n`);
    }
  }, 600000);
});
