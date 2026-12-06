import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';

import { mish } from '../src/engine/katago/modelV8';

/** Mish as KataGo defines it, worked in double precision. */
const reference = (x: number) => x * Math.tanh(Math.log1p(Math.exp(x)));

describe('Mish written as exp ops', () => {
  beforeAll(async () => {
    await tf.setBackend('cpu');
  });

  it('matches x * tanh(softplus(x)) across the range a network produces', () => {
    const xs: number[] = [0, -0, 1e-8, -1e-8, 19.99, 20, 20.01, 25, 88, 1e4, -88, -1e4];
    for (let x = -40; x <= 40; x += 0.125) xs.push(x);
    const got = tf.tidy(() => mish(tf.tensor1d(xs)).dataSync());
    xs.forEach((x, i) => {
      expect(Number.isFinite(got[i]), `mish(${x})`).toBe(true);
      expect(Math.abs(got[i] - reference(x)), `mish(${x})`).toBeLessThanOrEqual(1e-6 * Math.max(1, Math.abs(x)));
    });
  });

  it('keeps the shape of 2D and 4D activations', () => {
    const shapes = tf.tidy(() => [mish(tf.zeros([2, 3])).shape, mish(tf.zeros([1, 4, 4, 2])).shape]);
    expect(shapes).toEqual([[2, 3], [1, 4, 4, 2]]);
  });
});
