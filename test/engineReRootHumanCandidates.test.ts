import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';

import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import { BOARD_AREA, setBoardSize } from '../src/engine/katago/fastBoard';
import type { BoardState, Move } from '../src/types';
import { emptyBoard } from './helpers/engineHarness';
import { createStubNetwork } from './helpers/stubNetwork';

/**
 * With the human net loaded, its favourite moves are added to the root and get
 * their first visits before anything else, so the report can say what they
 * are worth. Tree reuse re-roots the search one move down, and re-rooting
 * cleared those moves: after the first move of a game, the human candidates a
 * fresh search would report were simply missing (issue #36).
 *
 * The stub network makes this a test of the search alone: its policy is the
 * same everywhere, so which moves the root holds is down to the human mask.
 */
describe('re-rooting with a human policy (candidates)', () => {
  const SIZE = 9;
  const MAX_CHILDREN = 4;
  const model = createStubNetwork();

  beforeAll(async () => {
    await tf.setBackend('cpu');
    await tf.ready();
    setBoardSize(SIZE);
  });

  const wanting = (point: number): Float32Array => {
    const policy = new Float32Array(BOARD_AREA + 1);
    policy[point] = 1;
    return policy;
  };

  const create = (humanPolicy: Float32Array | null) =>
    MctsSearch.create({
      model,
      board: emptyBoard(SIZE),
      currentPlayer: 'black',
      moveHistory: [],
      komi: 7,
      rules: 'chinese',
      nnRandomize: false,
      conservativePass: true,
      maxChildren: MAX_CHILDREN,
      ownershipMode: 'none',
      wideRootNoise: 0,
      rootSymmetryPruning: false,
      humanPolicy,
    });

  /** The points the network likes least, which the root never holds unless forced. */
  const leastLiked = async (): Promise<number[]> => {
    const search = await create(null);
    const { policy } = search.getAnalysis({ topK: 1, analysisPvLen: 1 });
    return [...Array(BOARD_AREA).keys()].sort((a, b) => policy[a]! - policy[b]!).slice(0, 2);
  };

  const after = (point: number): { board: BoardState; moveHistory: Move[] } => {
    const board = emptyBoard(SIZE);
    const x = point % SIZE;
    const y = Math.floor(point / SIZE);
    board[y]![x] = 'black';
    return { board, moveHistory: [{ x, y, player: 'black' }] };
  };

  const candidates = (search: MctsSearch): number[] =>
    search.getAnalysis({ topK: BOARD_AREA, analysisPvLen: 1 }).moves.map((m) => m.y * SIZE + m.x);

  it('keeps the new position\'s human moves among the candidates', async () => {
    const [firstHuman, secondHuman] = await leastLiked();
    const search = await create(wanting(firstHuman!));
    await search.run({ visits: 40, maxTimeMs: 60000, batchSize: 2 });
    expect(candidates(search)).toContain(firstHuman);

    // Play the most-visited move, and re-root with the human policy for the
    // position after it.
    const played = candidates(search)[0]!;
    const next = after(played);
    const reRooted = await search.reRootToChild({
      move: played,
      board: next.board,
      previousBoard: emptyBoard(SIZE),
      currentPlayer: 'white',
      moveHistory: next.moveHistory,
      komi: 7,
      rules: 'chinese',
      humanPolicy: wanting(secondHuman!),
    });
    expect(reRooted).toBe(true);
    await search.run({ visits: 80, maxTimeMs: 60000, batchSize: 2 });

    const found = search.getAnalysis({ topK: BOARD_AREA, analysisPvLen: 1 }).moves.find((m) => m.y * SIZE + m.x === secondHuman);
    expect(found, 'the human move was not searched after re-rooting').toBeDefined();
    expect(found!.visits).toBeGreaterThan(0);
  });

  it('does not keep the old position\'s human moves', async () => {
    const [firstHuman] = await leastLiked();
    const search = await create(wanting(firstHuman!));
    await search.run({ visits: 40, maxTimeMs: 60000, batchSize: 2 });
    const played = candidates(search).find((p) => p !== firstHuman)!;
    const next = after(played);
    expect(await search.reRootToChild({
      move: played,
      board: next.board,
      previousBoard: emptyBoard(SIZE),
      currentPlayer: 'white',
      moveHistory: next.moveHistory,
      komi: 7,
      rules: 'chinese',
    })).toBe(true);
    await search.run({ visits: 80, maxTimeMs: 60000, batchSize: 2 });
    expect(candidates(search)).not.toContain(firstHuman);
  });
});
