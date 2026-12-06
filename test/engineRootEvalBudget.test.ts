import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { createStubModel } from './helpers/searchPerf';
import { boardFromDiagram } from './helpers/engineHarness';
import { batchLatencyTrackerFor } from '../src/engine/katago/adaptiveBatch';
import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import { rootSymmetriesWithinBudget } from '../src/engine/katago/evaluator';
import { BOARD_AREA, BOARD_SIZE, setBoardSize } from '../src/engine/katago/fastBoard';
import type { BoardState } from '../src/types';

// ---------------------------------------------------------------------------
// The root evaluation averages several symmetries, and the search waits for it.
// With a time budget the count follows measured latency: all of them when the
// network is fast, fewer when it is slow, one when even one is over budget.
// ---------------------------------------------------------------------------

const POSITION = [
  '. . . . . . . . .',
  '. . . . . . . . .',
  '. . X . . . O . .',
  '. . . . . . . . .',
  '. . . . X . . . .',
  '. . . . . . . . .',
  '. . O . . . X . .',
  '. . . . . . . . .',
  '. . . . . . . . .',
].join('\n');

/** KataGo's defaults, as a model without its own would get. */
const POST_PROCESS = {
  tdScoreMultiplier: 20,
  scoreMeanMultiplier: 20,
  scoreStdevMultiplier: 20,
  leadMultiplier: 20,
  varianceTimeMultiplier: 40,
  shorttermValueErrorMultiplier: 0.25,
  shorttermScoreErrorMultiplier: 30,
  outputScaleMultiplier: 1,
};

/** A stub network on a fake clock that advances `msPerPosition` for every position it evaluates. */
function timedStub(msPerPosition: number) {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const model = createStubModel({ modelVersion: 14, postProcessParams: POST_PROCESS, scoreValueChannels: 6 });
  const batches: number[] = [];
  const forward = model.forward.bind(model);
  model.forward = ((spatial: tf.Tensor4D, global: tf.Tensor2D) => {
    batches.push(spatial.shape[0]);
    now += msPerPosition * spatial.shape[0];
    return forward(spatial, global);
  }) as typeof model.forward;
  return { model, batches };
}

const create = (model: ReturnType<typeof createStubModel>, board: BoardState, budget: number | undefined) =>
  MctsSearch.create({
    model,
    board,
    currentPlayer: 'black',
    moveHistory: [],
    komi: 6.5,
    rules: 'japanese',
    nnRandomize: true,
    conservativePass: true,
    maxChildren: 30,
    ownershipMode: 'root',
    wideRootNoise: 0,
    rootSymmetrySamples: 4,
    rootEvalBudgetMs: budget,
  });

beforeAll(async () => {
  await tf.setBackend('cpu');
  await tf.ready();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('root symmetries within a time budget', () => {
  it('takes the most symmetries whose batch fits, never fewer than one', () => {
    const linear = (ms: number) => (size: number) => ms * size;
    expect(rootSymmetriesWithinBudget(4, 100, linear(30))).toBe(2);
    expect(rootSymmetriesWithinBudget(4, 100, linear(25))).toBe(4);
    expect(rootSymmetriesWithinBudget(8, 100, linear(10))).toBe(8);
    expect(rootSymmetriesWithinBudget(8, 100, linear(120))).toBe(1);
    expect(rootSymmetriesWithinBudget(3, 100, linear(30))).toBe(3);
    expect(rootSymmetriesWithinBudget(1, 100, linear(1))).toBe(1);
    expect(rootSymmetriesWithinBudget(4, 100, () => null)).toBeNull();
  });

  it('averages every allowed symmetry without a budget', async () => {
    setBoardSize(9);
    const { model, batches } = timedStub(60);
    await create(model, boardFromDiagram(POSITION), undefined);
    expect(batches).toEqual([4]);
  });

  it('follows the latency the leaf batches measured, on the root and on a re-root', async () => {
    setBoardSize(9);
    const { model, batches } = timedStub(40);
    batchLatencyTrackerFor(model, BOARD_AREA).record(1, 40);
    const board = boardFromDiagram(POSITION);
    const search = await create(model, board, 100);
    // Two take 80 ms, four would take 160.
    expect(batches).toEqual([2]);

    await search.run({ visits: 40, maxTimeMs: 600000, batchSize: 1 });
    const best = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).moves[0]!;
    const played = board.map((row) => row.slice());
    played[best.y]![best.x] = 'black';
    batches.length = 0;
    expect(
      await search.reRootToChild({
        move: best.y * BOARD_SIZE + best.x,
        board: played,
        previousBoard: board,
        currentPlayer: 'white',
        moveHistory: [{ x: best.x, y: best.y, player: 'black' }],
        komi: 6.5,
        rules: 'japanese',
      })
    ).toBe(true);
    expect(batches).toEqual([2]);
  });

  it('times one symmetry first when nothing is measured, then adds batches of powers of two', async () => {
    setBoardSize(9);
    const board = boardFromDiagram(POSITION);

    const fast = timedStub(20);
    const fastSearch = await create(fast.model, board, 100);
    // 20 ms for one, so four fit: one more alone, then two together.
    expect(fast.batches).toEqual([1, 1, 2]);
    expect(batchLatencyTrackerFor(fast.model, BOARD_AREA).estimate(1)).toBe(20);

    // The same four symmetries as one batch give the same averages.
    vi.restoreAllMocks();
    const reference = timedStub(20);
    const referenceSearch = await create(reference.model, board, undefined);
    expect(reference.batches).toEqual([4]);
    const a = fastSearch.getAnalysis({ topK: 5, analysisPvLen: 0 });
    const b = referenceSearch.getAnalysis({ topK: 5, analysisPvLen: 0 });
    expect(a.rootWinRate).toBe(b.rootWinRate);
    expect(a.rootScoreLead).toBe(b.rootScoreLead);
    expect(Array.from(a.ownership)).toEqual(Array.from(b.ownership));
    expect(Array.from(a.policy)).toEqual(Array.from(b.policy));

    vi.restoreAllMocks();
    const slow = timedStub(60);
    await create(slow.model, board, 100);
    expect(slow.batches).toEqual([1]);
  });
});
