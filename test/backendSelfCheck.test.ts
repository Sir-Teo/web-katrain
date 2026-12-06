import fs from 'node:fs';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';

import { MODEL_PATH, hasModel } from './helpers/engineHarness';
import {
  SELF_CHECK_BATCH,
  SELF_CHECK_SIZE,
  SELF_CHECK_TOLERANCE,
  compareNetOutputs,
  describeSelfCheckFailure,
  evaluateForSelfCheck,
  selfCheckInputs,
  type NetOutputs,
} from '../src/engine/katago/backendSelfCheck';
import { parseKataGoModelV8 } from '../src/engine/katago/loadModelV8';
import { KataGoModelV8Tf } from '../src/engine/katago/modelV8';

const AREA = 4;
const BATCH = 2;

/** Outputs for a 2x2 board, batch 2, with one policy channel and four score channels. */
function outputs(overrides: Partial<NetOutputs> = {}): NetOutputs {
  return {
    policy: Float32Array.from([0, 1, 2, 3, 3, 2, 1, 0]),
    pass: Float32Array.from([-1, -2]),
    value: Float32Array.from([1, 0, -3, 0, 1, -3]),
    score: Float32Array.from([2, 1, 1.5, 3, -2, 1, -1.5, 3]),
    ownership: Float32Array.from([0.5, -0.5, 1, -1, 0, 0, 2, -2]),
    ...overrides,
  };
}

describe('comparing network outputs', () => {
  it('passes identical outputs with every difference zero', () => {
    const report = compareNetOutputs(outputs(), outputs(), { batch: BATCH, area: AREA });
    expect(report).toEqual({ policy: 0, value: 0, ownership: 0, score: 0, finite: true, passed: true });
  });

  it('passes float32-sized noise', () => {
    const noisy = outputs();
    for (const key of ['policy', 'pass', 'value', 'score', 'ownership'] as const) {
      noisy[key] = noisy[key].map((v, i) => v + (i % 2 ? 1e-5 : -1e-5));
    }
    expect(compareNetOutputs(outputs(), noisy, { batch: BATCH, area: AREA }).passed).toBe(true);
  });

  it('fails a policy that moved, and says by how much', () => {
    // The second position's favourite swaps with its least liked point.
    const report = compareNetOutputs(outputs(), outputs({ policy: Float32Array.from([0, 1, 2, 3, 0, 2, 1, 3]) }), { batch: BATCH, area: AREA });
    expect(report.passed).toBe(false);
    expect(report.policy).toBeGreaterThan(0.5);
    expect(report.value).toBe(0);
    expect(describeSelfCheckFailure(report)).toMatch(/^move probabilities off by up to \d+\.\d points$/);
  });

  it('measures win rate, ownership and score on their own scales', () => {
    const value = compareNetOutputs(outputs(), outputs({ value: Float32Array.from([1, 0, -3, 0.2, 1, -3]) }), { batch: BATCH, area: AREA });
    expect(value.value).toBeGreaterThan(SELF_CHECK_TOLERANCE.value);
    expect(describeSelfCheckFailure(value)).toMatch(/win rate off/);

    const ownership = compareNetOutputs(outputs(), outputs({ ownership: Float32Array.from([0.5, -0.5, 1, -1, 0, 0.3, 2, -2]) }), { batch: BATCH, area: AREA });
    expect(ownership.ownership).toBeCloseTo(Math.tanh(0.3), 6);
    expect(ownership.passed).toBe(false);

    // A score channel 0.1 off where the reference is 3 is a 2.5% error.
    const score = compareNetOutputs(outputs(), outputs({ score: Float32Array.from([2, 1, 1.5, 3, -2, 1, -1.5, 3.1]) }), { batch: BATCH, area: AREA });
    expect(score.score).toBeCloseTo(0.1 / 4, 6);
    expect(score.passed).toBe(false);
  });

  it('fails NaN, infinity and a wrongly sized output outright', () => {
    const nan = compareNetOutputs(outputs(), outputs({ ownership: Float32Array.from([0, 0, 0, Number.NaN, 0, 0, 0, 0]) }), { batch: BATCH, area: AREA });
    expect(nan).toMatchObject({ finite: false, passed: false });
    expect(describeSelfCheckFailure(nan)).toBe('it produced NaN or infinite values');
    expect(compareNetOutputs(outputs(), outputs({ pass: Float32Array.from([Infinity, 0]) }), { batch: BATCH, area: AREA }).passed).toBe(false);
    expect(compareNetOutputs(outputs(), outputs({ value: new Float32Array(3) }), { batch: BATCH, area: AREA }).passed).toBe(false);
  });

  it('builds the same inputs every time, with stones of both colours', () => {
    const a = selfCheckInputs();
    const b = selfCheckInputs();
    expect(a.spatial).toEqual(b.spatial);
    const area = SELF_CHECK_SIZE * SELF_CHECK_SIZE;
    for (let batch = 0; batch < SELF_CHECK_BATCH; batch++) {
      let own = 0;
      let opp = 0;
      for (let p = 0; p < area; p++) {
        own += a.spatial[(batch * area + p) * 22 + 1]!;
        opp += a.spatial[(batch * area + p) * 22 + 2]!;
      }
      expect(own).toBeGreaterThan(3);
      expect(opp).toBeGreaterThan(3);
    }
  });
});

describe.skipIf(!hasModel())('the self-check on the bundled network', () => {
  const load = () => parseKataGoModelV8(new Uint8Array(zlib.gunzipSync(fs.readFileSync(MODEL_PATH))));

  it('passes the CPU against itself, and fails a network computed wrongly', async () => {
    await tf.setBackend('cpu');
    await tf.ready();
    const parsed = load();
    const reference = new KataGoModelV8Tf(parsed);
    const expected = await evaluateForSelfCheck(reference);
    const again = await evaluateForSelfCheck(reference);
    reference.dispose();
    const shape = { batch: SELF_CHECK_BATCH, area: SELF_CHECK_SIZE * SELF_CHECK_SIZE };
    expect(compareNetOutputs(expected, again, shape)).toMatchObject({ passed: true, policy: 0, value: 0 });

    // What a miscompiled shader looks like from outside: one convolution in the
    // trunk, past its first block, computing ten percent too much. That is
    // subtle next to a shader returning zeros, and it still moves the move
    // probabilities by about three points against a one-point band -- while
    // float32 noise between backends is a thousandth of a point.
    const broken = load();
    const block = broken.trunk.blocks.slice(1).find((b) => b.kind === 'ordinary');
    if (block?.kind !== 'ordinary') throw new Error('expected an ordinary block past the first');
    const w1 = block.w1 as { weights: Float32Array };
    for (let i = 0; i < w1.weights.length; i++) w1.weights[i] = w1.weights[i]! * 1.1;
    const wrong = new KataGoModelV8Tf(broken);
    const observed = await evaluateForSelfCheck(wrong);
    wrong.dispose();
    const report = compareNetOutputs(expected, observed, shape);
    expect(report.passed).toBe(false);
    expect(describeSelfCheckFailure(report)).not.toBe('');
  }, 60_000);
});
