import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';

import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import '@tensorflow/tfjs-backend-wasm';
import { setThreadsCount, setWasmPaths } from '@tensorflow/tfjs-backend-wasm';

import type { KataGoModelV8Tf } from '../../src/engine/katago/modelV8';
import { BOARD_AREA, BOARD_SIZE } from '../../src/engine/katago/fastBoard';
import type { BoardState } from '../../src/types';

/*
 * Measurement helpers for the search itself, apart from the network.
 *
 * `createStubModel` stands in for a KataGo net: it answers every batch with
 * outputs derived from a hash of the stones, so a search over it does all of its
 * own work (selection, expansion, input features, backup) while the "network"
 * costs next to nothing. Time per visit over it is the search's own cost.
 */

/** Switches TensorFlow.js to single-threaded WASM, as the browser runs without cross-origin isolation. */
export async function useWasmBackend(): Promise<void> {
  if (tf.getBackend() === 'wasm') return;
  setWasmPaths(`${path.resolve(__dirname, '../../public/tfjs')}/`);
  setThreadsCount(1);
  if (!(await tf.setBackend('wasm'))) throw new Error('Could not start the WASM backend');
  await tf.ready();
}

const mix = (h: number, v: number): number => {
  let x = Math.imul(h ^ v, 0x9e3779b1);
  x ^= x >>> 15;
  x = Math.imul(x, 0x85ebca77);
  return x ^ (x >>> 13);
};

/** A unit float in [0, 1) from a hash. */
const unit = (h: number): number => (h >>> 8) / 16777216;

type ModelShape = Pick<KataGoModelV8Tf, 'modelVersion' | 'postProcessParams' | 'scoreValueChannels'>;

/**
 * A network that costs almost nothing. Its outputs depend on the stones, so the
 * tree it produces is a plausible shape: a policy that prefers some points over
 * others, values that differ between positions, ownership on every point.
 * With `policyChannels` above one, the extra policy channels (KataGo's
 * optimistic policy) differ from the first.
 */
export function createStubModel(
  shape: ModelShape,
  options: { policyChannels?: number } = {}
): KataGoModelV8Tf & { evaluations: number } {
  const scoreChannels = shape.scoreValueChannels;
  const policyChannels = options.policyChannels ?? 1;
  const stub = {
    modelName: 'stub',
    modelVersion: shape.modelVersion,
    postProcessParams: shape.postProcessParams,
    policyOutChannels: policyChannels,
    scoreValueChannels: scoreChannels,
    metaEncoderVersion: 0,
    evaluations: 0,
    run(spatial: tf.Tensor4D, includeOwnership: boolean) {
      const batch = spatial.shape[0];
      const input = spatial.dataSync() as Float32Array;
      const policy = new Float32Array(batch * BOARD_AREA * policyChannels);
      const pass = new Float32Array(batch * policyChannels);
      const value = new Float32Array(batch * 3);
      const score = new Float32Array(batch * scoreChannels);
      const ownership = includeOwnership ? new Float32Array(batch * BOARD_AREA) : null;
      const center = (BOARD_SIZE - 1) / 2;
      for (let b = 0; b < batch; b++) {
        const base = b * BOARD_AREA * 22;
        let h = 0x12345678;
        for (let p = 0; p < BOARD_AREA; p++) {
          const own = input[base + p * 22 + 1]!;
          const opp = input[base + p * 22 + 2]!;
          if (own !== 0 || opp !== 0) h = mix(h, p * 3 + (own !== 0 ? 1 : 2));
        }
        for (let p = 0; p < BOARD_AREA; p++) {
          const x = p % BOARD_SIZE;
          const y = (p / BOARD_SIZE) | 0;
          const dist = Math.abs(x - center) + Math.abs(y - center);
          const logit = 3 * unit(mix(h, p)) - 0.15 * dist;
          const at = (b * BOARD_AREA + p) * policyChannels;
          policy[at] = logit;
          for (let c = 1; c < policyChannels; c++) policy[at + c] = logit + unit(mix(h, p + 104729 * c)) - 0.5;
          if (ownership) ownership[b * BOARD_AREA + p] = 2 * unit(mix(h, p + 7919)) - 1;
        }
        for (let c = 0; c < policyChannels; c++) pass[b * policyChannels + c] = -4 + 0.3 * c;
        const v = 2 * unit(mix(h, 1)) - 1;
        value[b * 3] = v;
        value[b * 3 + 1] = -v;
        value[b * 3 + 2] = -6;
        score[b * scoreChannels] = v * 0.3;
        if (scoreChannels > 1) score[b * scoreChannels + 1] = 0.5;
        if (scoreChannels > 2) score[b * scoreChannels + 2] = v * 0.3;
        for (let c = 3; c < scoreChannels; c++) score[b * scoreChannels + c] = 0.1;
      }
      stub.evaluations += batch;
      return {
        policy: tf.tensor4d(policy, [batch, BOARD_SIZE, BOARD_SIZE, policyChannels]),
        policyPass: tf.tensor2d(pass, [batch, policyChannels]),
        value: tf.tensor2d(value, [batch, 3]),
        scoreValue: tf.tensor2d(score, [batch, scoreChannels]),
        ...(ownership ? { ownership: tf.tensor4d(ownership, [batch, BOARD_SIZE, BOARD_SIZE, 1]) } : {}),
      };
    },
    forward(spatial: tf.Tensor4D) {
      return stub.run(spatial, true);
    },
    forwardPolicyValue(spatial: tf.Tensor4D) {
      return stub.run(spatial, false);
    },
  };
  return stub as unknown as KataGoModelV8Tf & { evaluations: number };
}

let gcFn: (() => void) | null = null;

/** A full garbage collection, so heap readings before and after compare like with like. */
export function collectGarbage(): void {
  if (!gcFn) {
    v8.setFlagsFromString('--expose-gc');
    gcFn = vm.runInNewContext('gc') as () => void;
  }
  gcFn();
  gcFn();
}

/** JS heap plus the typed-array backing stores V8 keeps outside it. */
export function memoryInUse(): number {
  const usage = process.memoryUsage();
  return usage.heapUsed + usage.arrayBuffers;
}

/** A 19x19 middle game, 40 moves in, for searches that should look like real ones. */
export const MIDGAME_19 = `
  ...................
  ...................
  ...O.......X..O....
  ...X..X.....O..X...
  ..O.O...........X..
  ..X.X.........O....
  ..O..........X.....
  ...................
  ..X.............X..
  ...................
  ..O..............O.
  ...................
  ...X..............X
  ..O...........O.X..
  ..OX.X.......O.....
  ...O.X.........X...
  ...OX.O...O..X.O...
  ...................
  ...................
`;

/** A 9x9 middle game. */
export const MIDGAME_9 = `
  .........
  ..X.O....
  ...X.O...
  .X..O....
  ....X.O..
  ..O.X....
  ...O.X...
  .........
  .........
`;

/** Black and white stone counts, to pick who moves next in a diagram. */
export function stoneCounts(board: BoardState): { black: number; white: number } {
  let black = 0;
  let white = 0;
  for (const row of board) {
    for (const v of row) {
      if (v === 'black') black++;
      else if (v === 'white') white++;
    }
  }
  return { black, white };
}
