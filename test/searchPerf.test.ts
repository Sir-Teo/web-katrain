import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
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
import { MctsSearch, rootSymmetrySamplesForBackend, type OwnershipMode } from '../src/engine/katago/analyzeMcts';
import { BOARD_SIZE, PASS_MOVE, setBoardSize } from '../src/engine/katago/fastBoard';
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
 *   evaluation (with however many symmetries it averages) and one batch.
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
  repeats: number,
): Promise<{ reRootMs: number; firstVisitMs: number }> {
  const board = boardFromDiagram(diagram);
  setBoardSize(board.length);
  let bestReRoot = Number.POSITIVE_INFINITY;
  let bestFirst = Number.POSITIVE_INFINITY;
  for (let r = 0; r < repeats; r++) {
    const search = await MctsSearch.create({
      ...searchArgs(model, board, 'root', 64),
      rootSymmetrySamples,
    });
    await search.run({ visits: 120, maxTimeMs: 600000, batchSize: 4 });
    const best = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).moves[0]!;
    expect(best.x).toBeGreaterThanOrEqual(0);
    const move = best.y * BOARD_SIZE + best.x;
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
    const visitsBefore = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).rootVisits;
    await search.run({ visits: 50000, maxTimeMs: 25, batchSize: 1 });
    const t2 = performance.now();
    const visitsAfter = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).rootVisits;
    expect(visitsAfter).toBeGreaterThan(visitsBefore);
    bestReRoot = Math.min(bestReRoot, t1 - t0);
    bestFirst = Math.min(bestFirst, t2 - t0);
  }
  return { reRootMs: bestReRoot, firstVisitMs: bestFirst };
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
    const t19 = await reRootTiming(real, MIDGAME_19, wasmSamples, 2);
    report('wasm19.reRootMs', t19.reRootMs);
    report('wasm19.firstVisitAfterReRootMs', t19.firstVisitMs);
    const t9 = await reRootTiming(real, MIDGAME_9, wasmSamples, 2);
    report('wasm9.reRootMs', t9.reRootMs);
    report('wasm9.firstVisitAfterReRootMs', t9.firstVisitMs);

    if (process.env.SEARCH_PERF_OUT) {
      mkdirSync(dirname(process.env.SEARCH_PERF_OUT), { recursive: true });
      writeFileSync(process.env.SEARCH_PERF_OUT, `${JSON.stringify(results, null, 2)}\n`);
    }
  }, 600000);
});
