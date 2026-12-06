import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { createStubModel } from './helpers/searchPerf';
import { boardFromDiagram } from './helpers/engineHarness';
import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import { BOARD_AREA, BOARD_SIZE, setBoardSize } from '../src/engine/katago/fastBoard';
import type { BoardState } from '../src/types';

// ---------------------------------------------------------------------------
// Re-rooting moves the search to the child that was played. The human moves and
// the human exploration a search was created with belong to the old root, so a
// re-root drops them, unless the caller hands over the human policy for the new
// position, which then gets them worked out afresh.
// ---------------------------------------------------------------------------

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

/** A human policy with all its weight on `moves`, shared equally. */
const humanPolicyOn = (moves: number[]): Float32Array => {
  const policy = new Float32Array(BOARD_AREA + 1);
  for (const move of moves) policy[move] = 1 / moves.length;
  return policy;
};

async function searchThenReRoot(options: {
  maxChildren: number;
  humanMoveCount: number;
  weightlessProb: number;
  /** The human policy for the new root, given the moves the network likes least there. */
  newRootPolicy: ((leastLiked: number[]) => Float32Array) | null;
}) {
  setBoardSize(9);
  const model = createStubModel({ modelVersion: 14, postProcessParams: POST_PROCESS, scoreValueChannels: 6 });
  const board = boardFromDiagram(POSITION);
  const search = await MctsSearch.create({
    model,
    board,
    currentPlayer: 'black',
    moveHistory: [],
    komi: 6.5,
    rules: 'japanese',
    nnRandomize: false,
    conservativePass: true,
    maxChildren: options.maxChildren,
    ownershipMode: 'root',
    wideRootNoise: 0,
    humanPolicy: humanPolicyOn([4 * BOARD_SIZE + 2]),
    humanMoveCount: options.humanMoveCount,
    humanSlRootExploreProbWeightless: options.weightlessProb,
  });
  await search.run({ visits: 80, maxTimeMs: 600000, batchSize: 1 });
  const best = search.getAnalysis({ topK: 10, analysisPvLen: 0 }).moves.find((m) => m.x >= 0)!;
  const next: BoardState = board.map((row) => row.slice());
  next[best.y]![best.x] = 'black';

  // The new position's least liked legal moves, from a search of it alone.
  const probe = await MctsSearch.create({
    model,
    board: next,
    previousBoard: board,
    currentPlayer: 'white',
    moveHistory: [{ x: best.x, y: best.y, player: 'black' }],
    komi: 6.5,
    rules: 'japanese',
    nnRandomize: false,
    conservativePass: true,
    maxChildren: options.maxChildren,
    ownershipMode: 'root',
    wideRootNoise: 0,
  });
  const policy = probe.getAnalysis({ topK: 1, analysisPvLen: 0 }).policy;
  const leastLiked = Array.from({ length: BOARD_AREA }, (_, p) => p)
    .filter((p) => policy[p]! > 0)
    .sort((a, b) => policy[a]! - policy[b]!)
    .slice(0, 3);

  const reRooted = await search.reRootToChild({
    move: best.y * BOARD_SIZE + best.x,
    board: next,
    previousBoard: board,
    currentPlayer: 'white',
    moveHistory: [{ x: best.x, y: best.y, player: 'black' }],
    komi: 6.5,
    rules: 'japanese',
    humanPolicy: options.newRootPolicy ? options.newRootPolicy(leastLiked) : undefined,
  });
  expect(reRooted).toBe(true);
  // The visits target counts the subtree the new root brings along.
  const carried = search.getAnalysis({ topK: 1, analysisPvLen: 0 }).rootVisits;
  await search.run({ visits: carried + 160, maxTimeMs: 600000, batchSize: 1 });
  const analysis = search.getAnalysis({ topK: BOARD_AREA, analysisPvLen: 0 });
  const visitsAt = (move: number) =>
    analysis.moves.find((m) => m.y * BOARD_SIZE + m.x === move)?.visits ?? 0;
  return { leastLiked, visitsAt };
}

beforeAll(async () => {
  await tf.setBackend('cpu');
  await tf.ready();
});

describe('re-rooting with a human policy', () => {
  it('adds the new position\'s human moves to the candidates and visits them', async () => {
    const withPolicy = await searchThenReRoot({
      maxChildren: 10,
      humanMoveCount: 3,
      weightlessProb: 0,
      newRootPolicy: humanPolicyOn,
    });
    for (const move of withPolicy.leastLiked) expect(withPolicy.visitsAt(move)).toBeGreaterThanOrEqual(2);

    const without = await searchThenReRoot({ maxChildren: 10, humanMoveCount: 3, weightlessProb: 0, newRootPolicy: null });
    for (const move of without.leastLiked) expect(without.visitsAt(move)).toBe(0);
  });

  it('explores the new root by the new position\'s human policy', async () => {
    const target = (leastLiked: number[]) => humanPolicyOn([leastLiked[0]!]);
    // No forced moves, so only the exploration can send playouts there.
    const withPolicy = await searchThenReRoot({ maxChildren: 81, humanMoveCount: 0, weightlessProb: 0.8, newRootPolicy: target });
    expect(withPolicy.visitsAt(withPolicy.leastLiked[0]!)).toBeGreaterThan(20);

    const without = await searchThenReRoot({ maxChildren: 81, humanMoveCount: 0, weightlessProb: 0.8, newRootPolicy: null });
    expect(without.visitsAt(without.leastLiked[0]!)).toBe(0);
  });
});
