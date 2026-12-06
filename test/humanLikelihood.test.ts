import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import { setBoardSize } from '../src/engine/katago/fastBoard';
import { humanMoveLogLikelihoods, type HumanPolicyNet } from '../src/engine/katago/humanLikelihood';
import { boardFromDiagram } from './helpers/engineHarness';

const SIZE = 5;
const AREA = SIZE * SIZE;

/**
 * A stand-in net: every point and the pass get logit 0, except that point
 * `favored` gets a tenth of the rank channels set in the row -- KataGo counts
 * rank down from 9d, so weaker profiles set more and favor it more -- and
 * occupied points get a large logit that the softmax must ignore.
 */
function fakeNet(favored: number, occupied: number[]): HumanPolicyNet & { batches: number[] } {
  const batches: number[] = [];
  return {
    batches,
    policyOutChannels: 2,
    forwardPolicyValue: (_spatial, _global, meta) => {
      const metaRows = meta!.arraySync() as number[][];
      batches.push(metaRows.length);
      const policy = new Float32Array(metaRows.length * AREA * 2);
      metaRows.forEach((row, i) => {
        // Rank channels for the player to move are 6..39 in KataGo's metadata row.
        const strength = row.slice(6, 40).reduce((s, v) => s + v, 0);
        policy[(i * AREA + favored) * 2] = strength / 10;
        for (const p of occupied) policy[(i * AREA + p) * 2] = 50;
        // The second channel is not the policy for this move and must be ignored.
        for (let p = 0; p < AREA; p++) policy[(i * AREA + p) * 2 + 1] = 99;
      });
      return {
        policy: tf.tensor4d(policy, [metaRows.length, SIZE, SIZE, 2]),
        policyPass: tf.zeros([metaRows.length, 2]) as tf.Tensor2D,
        value: tf.zeros([metaRows.length, 3]) as tf.Tensor2D,
        scoreValue: tf.zeros([metaRows.length, 4]) as tf.Tensor2D,
      };
    },
  };
}

describe('human move likelihoods', () => {
  it('scores the played move per profile, over the empty points and the pass', async () => {
    setBoardSize(SIZE);
    const board = boardFromDiagram(`
      .....
      .x...
      ..o..
      .....
      .....
    `);
    const occupied = [1 * SIZE + 1, 2 * SIZE + 2];
    const favored = 3 * SIZE + 3; // D2
    const net = fakeNet(favored, occupied);
    const before = tf.memory().numTensors;
    const [row] = await humanMoveLogLikelihoods(net, {
      positions: [{ board, currentPlayer: 'black', moveHistory: [], komi: 7, move: { x: 3, y: 3 } }],
      profiles: ['rank_9d', 'rank_1k', 'rank_20k'],
      rules: 'japanese',
      conservativePass: true,
    });
    expect(net.batches).toEqual([3]);
    // 9d sets 1 rank channel, 1k sets 10, 20k sets 29 (inverse ranks).
    const expected = [1, 10, 29].map((channels) => {
      const l = channels / 10;
      // 23 empty points (one of them favored) plus the pass.
      return l - Math.log(Math.exp(l) + 22 + 1);
    });
    row!.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 5));
    expect(tf.memory().numTensors).toBe(before);
  });

  it('refuses a move onto a stone, an unknown profile, or a board of another size', async () => {
    setBoardSize(SIZE);
    const board = boardFromDiagram(`
      .....
      .x...
      .....
      .....
      .....
    `);
    const base = { board, currentPlayer: 'white' as const, moveHistory: [], komi: 7 };
    const net = fakeNet(0, []);
    const run = (positions: Parameters<typeof humanMoveLogLikelihoods>[1]['positions'], profiles = ['rank_5k']) =>
      humanMoveLogLikelihoods(net, { positions, profiles, rules: 'japanese', conservativePass: true });
    await expect(run([{ ...base, move: { x: 1, y: 1 } }])).rejects.toThrow(/empty point/);
    await expect(run([{ ...base, move: { x: 0, y: 0 } }], ['rank_42k'])).rejects.toThrow(/Unknown human profile/);
    await expect(run([{ ...base, board: board.slice(1), move: { x: 0, y: 0 } }])).rejects.toThrow(/5x5/);
    expect(await humanMoveLogLikelihoods(net, { positions: [{ ...base, move: { x: 0, y: 0 } }], profiles: [], rules: 'japanese', conservativePass: true })).toEqual([[]]);
  });
});
