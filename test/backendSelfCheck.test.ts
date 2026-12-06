import fs from 'node:fs';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';

import { MODEL_PATH, hasModel } from './helpers/engineHarness';
import {
  SELF_CHECK_CPU_MAX_SIZE,
  SELF_CHECK_DEFAULT_SIZE,
  SELF_CHECK_DISTINCT_POSITIONS,
  SELF_CHECK_MAX_BATCH,
  SELF_CHECK_TOLERANCE,
  compareNetOutputs,
  decodeSelfCheckVerdict,
  describeSelfCheckFailure,
  encodeSelfCheckVerdict,
  evaluateForSelfCheck,
  mergeSelfCheckReports,
  runBackendSelfCheck,
  selfCheckCacheKey,
  selfCheckInputs,
  selfCheckPlan,
  tileNetOutputs,
  type NetOutputs,
  type SelfCheckPlan,
  type SelfCheckReference,
  type SelfCheckStore,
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
    // The second position's favorite swaps with its least liked point.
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

  it('takes the worst of several reports, and passes only if every one passed', () => {
    const fine = { policy: 0.001, value: 0.002, ownership: 0.01, score: 0, finite: true, passed: true };
    const off = { policy: 0.2, value: 0.001, ownership: 0.001, score: 0.03, finite: true, passed: false };
    expect(mergeSelfCheckReports([fine, off])).toEqual({ policy: 0.2, value: 0.002, ownership: 0.01, score: 0.03, finite: true, passed: false });
    expect(mergeSelfCheckReports([fine, fine]).passed).toBe(true);
  });
});

describe('the positions checked', () => {
  it('builds the same inputs every time, with stones of both colors', () => {
    const size = 9;
    const a = selfCheckInputs(size, 3);
    const b = selfCheckInputs(size, 3);
    expect(a.spatial).toEqual(b.spatial);
    const area = size * size;
    for (let batch = 0; batch < 3; batch++) {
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

  it('cycles a few distinct positions through a large batch, with neighbors differing', () => {
    const size = 5;
    const area = size * size * 22;
    const { spatial, global } = selfCheckInputs(size, 7, 3);
    const row = (b: number) => spatial.subarray(b * area, (b + 1) * area);
    expect(row(3)).toEqual(row(0));
    expect(row(6)).toEqual(row(0));
    expect(row(4)).toEqual(row(1));
    expect(row(1)).not.toEqual(row(0));
    expect(row(2)).not.toEqual(row(1));
    expect(global[3 * 19 + 5]).toBe(global[5]);
    expect(global[1 * 19 + 5]).not.toBe(global[5]);
    // The distinct rows are the same positions a batch of just those rows has.
    expect(selfCheckInputs(size, 3).spatial).toEqual(spatial.subarray(0, 3 * area));
  });

  it('repeats the reference outputs the way the inputs repeat', () => {
    const reference = outputs();
    const tiled = tileNetOutputs(reference, 2, 5);
    expect(Array.from(tiled.pass)).toEqual([-1, -2, -1, -2, -1]);
    expect(Array.from(tiled.policy.subarray(16, 20))).toEqual([0, 1, 2, 3]);
    expect(Array.from(tiled.score.subarray(4, 8))).toEqual([-2, 1, -1.5, 3]);
    expect(tileNetOutputs(reference, 2, 2)).toBe(reference);
  });

  it('gives a human SL net a metadata row per position, ranks cycling with the boards', async () => {
    await tf.setBackend('cpu');
    let metaShape: number[] | null = null;
    let metaRows: Float32Array | null = null;
    const humanNet = {
      metaEncoderVersion: 1,
      forward(spatial: tf.Tensor4D, _global: tf.Tensor2D, meta?: tf.Tensor2D) {
        metaShape = meta ? meta.shape : null;
        metaRows = meta ? (meta.dataSync() as Float32Array).slice() : null;
        const [batch, size] = spatial.shape;
        const area = size * size;
        return {
          policy: tf.zeros([batch, area, 1]),
          policyPass: tf.zeros([batch, 1]),
          value: tf.zeros([batch, 3]),
          scoreValue: tf.zeros([batch, 4]),
          ownership: tf.zeros([batch, area]),
        };
      },
    };
    const out = await evaluateForSelfCheck(humanNet, { size: 9, batch: 4, distinct: 3 });
    expect(out.policy.length).toBe(4 * 81);
    expect(metaShape![0]).toBe(4);
    const width = metaShape![1]!;
    const rows = metaRows!;
    const row = (b: number) => rows.subarray(b * width, (b + 1) * width);
    expect(row(3)).toEqual(row(0));
    expect(row(1)).not.toEqual(row(0));

    // An ordinary network gets no metadata.
    metaShape = [-1];
    await evaluateForSelfCheck({ ...humanNet, metaEncoderVersion: 0 }, { size: 9, batch: 1 });
    expect(metaShape).toBeNull();
  });
});

describe('what is checked', () => {
  it('checks the live board at batch 1 and at the largest batch the search sends', () => {
    expect(selfCheckPlan({ boardSize: 13, maxBatch: 16, reference: 'wasm' })).toEqual({
      size: 13,
      batches: [1, 16],
      distinct: SELF_CHECK_DISTINCT_POSITIONS,
      reference: 'wasm',
    });
    expect(selfCheckPlan({ boardSize: 9, maxBatch: 1, reference: 'wasm' })).toEqual({ size: 9, batches: [1], distinct: 1, reference: 'wasm' });
    expect(selfCheckPlan({ boardSize: 19, maxBatch: 2, reference: 'wasm' })).toMatchObject({ batches: [1, 2], distinct: 2 });
  });

  it('checks 19x19 when the board is not known, and never more than the search can send', () => {
    for (const boardSize of [null, undefined, 0, 1, 20, 9.5, Number.NaN]) {
      expect(selfCheckPlan({ boardSize, maxBatch: 4, reference: 'wasm' }).size).toBe(SELF_CHECK_DEFAULT_SIZE);
    }
    expect(SELF_CHECK_DEFAULT_SIZE).toBe(19);
    expect(selfCheckPlan({ boardSize: 19, maxBatch: 500, reference: 'wasm' }).batches).toEqual([1, SELF_CHECK_MAX_BATCH]);
    expect(selfCheckPlan({ boardSize: 19, maxBatch: Number.NaN, reference: 'wasm' }).batches).toEqual([1]);
  });

  it('keeps the CPU reference to small boards', () => {
    expect(selfCheckPlan({ boardSize: 19, maxBatch: 16, reference: 'cpu' })).toMatchObject({ size: SELF_CHECK_CPU_MAX_SIZE, batches: [1, 16] });
    expect(selfCheckPlan({ boardSize: 7, maxBatch: 16, reference: 'cpu' }).size).toBe(7);
  });

  it('remembers a verdict per build, GPU, network, role, board, batches and reference', () => {
    const base = {
      appVersion: '1.2.0+abc123',
      gpu: 'nvidia/ampere/0x2204/',
      modelName: 'kata1-b18',
      role: 'main' as const,
      plan: selfCheckPlan({ boardSize: 19, maxBatch: 16, reference: 'wasm' }),
    };
    const key = selfCheckCacheKey(base);
    expect(key).toBe('v2|1.2.0+abc123|nvidia/ampere/0x2204/|main:kata1-b18|19x19|b1,16|wasm');
    const variants = [
      { ...base, appVersion: '1.2.1+def456' },
      { ...base, gpu: 'intel/gen-12lp/0x9a49/' },
      { ...base, modelName: 'kata1-b28' },
      { ...base, role: 'human' as const },
      { ...base, plan: selfCheckPlan({ boardSize: 13, maxBatch: 16, reference: 'wasm' }) },
      { ...base, plan: selfCheckPlan({ boardSize: 19, maxBatch: 32, reference: 'wasm' }) },
      { ...base, plan: selfCheckPlan({ boardSize: 9, maxBatch: 16, reference: 'cpu' }) },
    ];
    const keys = new Set([key, ...variants.map(selfCheckCacheKey)]);
    expect(keys.size).toBe(variants.length + 1);
  });

  it('stores passes and failures in a form it reads back, and ignores anything else', () => {
    expect(decodeSelfCheckVerdict(encodeSelfCheckVerdict({ passed: true }))).toEqual({ passed: true });
    const failed = { passed: false as const, failure: 'win rate off by up to 12.0 points' };
    expect(decodeSelfCheckVerdict(encodeSelfCheckVerdict(failed))).toEqual(failed);
    for (const junk of [null, undefined, '', 'true', '{"passed":true}', 'failed']) expect(decodeSelfCheckVerdict(junk)).toBeNull();
  });
});

/** Outputs where row b is position b mod `distinct`, optionally with one row off. */
function fakeOutputs(plan: SelfCheckPlan, batch: number, wrongRow = -1): NetOutputs {
  const area = plan.size * plan.size;
  const out: NetOutputs = {
    policy: new Float32Array(batch * area),
    pass: new Float32Array(batch),
    value: new Float32Array(batch * 3),
    score: new Float32Array(batch * 4),
    ownership: new Float32Array(batch * area),
  };
  for (let b = 0; b < batch; b++) {
    const k = b % plan.distinct;
    out.policy[b * area + k] = b === wrongRow ? -5 : 5;
    out.value[b * 3] = k;
  }
  return out;
}

function memoryStore(): SelfCheckStore & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return { entries, get: async (key) => entries.get(key) ?? null, put: async (key, value) => void entries.set(key, value) };
}

function fakeCheck(options: {
  store: SelfCheckStore;
  boardSize?: number | null;
  maxBatch?: number;
  reference?: SelfCheckReference;
  /** A batch at which the candidate gets one row wrong. */
  faultAtBatch?: number;
  failReference?: boolean;
}) {
  const calls: string[] = [];
  const run = () =>
    runBackendSelfCheck({
      boardSize: options.boardSize ?? 19,
      maxBatch: options.maxBatch ?? 16,
      store: options.store,
      keyFor: (plan) => selfCheckCacheKey({ appVersion: 'test', gpu: 'gpu', modelName: 'net', role: 'main', plan }),
      startReference: async () => {
        calls.push('start');
        return options.reference ?? 'wasm';
      },
      evaluateReference: async (plan) => {
        calls.push(`reference ${plan.size} x${plan.distinct}`);
        if (options.failReference) throw new Error('out of memory');
        return fakeOutputs(plan, plan.distinct);
      },
      evaluateCandidate: async (plan, batch) => {
        calls.push(`candidate ${plan.size} x${batch}`);
        return fakeOutputs(plan, batch, batch === options.faultAtBatch ? batch - 1 : -1);
      },
    });
  return { calls, run };
}

describe('running the check', () => {
  it('compares both batches with the reference, then trusts a stored pass', async () => {
    const store = memoryStore();
    const first = fakeCheck({ store });
    const outcome = await first.run();
    expect(outcome).toMatchObject({ passed: true, cached: false, plan: { size: 19, batches: [1, 16], reference: 'wasm' } });
    expect(outcome.report?.passed).toBe(true);
    // The candidate runs first, so a GPU that cannot run the net at all fails
    // before the reference copy is built; the reference evaluates only the
    // distinct positions.
    expect(first.calls).toEqual(['start', 'candidate 19 x1', 'candidate 19 x16', 'reference 19 x3']);
    expect([...store.entries.values()]).toEqual(['passed']);

    const second = fakeCheck({ store });
    expect(await second.run()).toMatchObject({ passed: true, cached: true });
    expect(second.calls).toEqual([]);
  });

  it('catches a fault that shows only at the large batch, and remembers the failure', async () => {
    const store = memoryStore();
    const first = fakeCheck({ store, faultAtBatch: 16 });
    const outcome = await first.run();
    expect(outcome.passed).toBe(false);
    expect(outcome.failure).toMatch(/^move probabilities off by up to/);
    expect([...store.entries.values()]).toEqual([`failed: ${outcome.failure}`]);

    // Next load: no reference, no candidate, the same reason.
    const second = fakeCheck({ store, faultAtBatch: 16 });
    expect(await second.run()).toEqual({ passed: false, cached: true, plan: outcome.plan, failure: outcome.failure });
    expect(second.calls).toEqual([]);
  });

  it('checks a new board size or batch afresh', async () => {
    const store = memoryStore();
    await fakeCheck({ store, boardSize: 19 }).run();
    const smaller = fakeCheck({ store, boardSize: 9 });
    expect(await smaller.run()).toMatchObject({ cached: false, plan: { size: 9 } });
    const larger = fakeCheck({ store, boardSize: 19, maxBatch: 32 });
    expect(await larger.run()).toMatchObject({ cached: false, plan: { batches: [1, 32] } });
    expect(store.entries.size).toBe(3);
  });

  it('falls back to a CPU reference on a smaller board when WASM cannot start', async () => {
    const store = memoryStore();
    const check = fakeCheck({ store, reference: 'cpu' });
    const outcome = await check.run();
    expect(outcome).toMatchObject({ passed: true, plan: { size: SELF_CHECK_CPU_MAX_SIZE, reference: 'cpu' } });
    expect(check.calls).toEqual(['start', 'candidate 9 x1', 'candidate 9 x16', 'reference 9 x3']);
    expect([...store.entries.keys()][0]).toMatch(/\|9x9\|b1,16\|cpu$/);

    // The CPU verdict is found once WASM is known not to start.
    const again = fakeCheck({ store, reference: 'cpu' });
    expect(await again.run()).toMatchObject({ cached: true, passed: true });
    expect(again.calls).toEqual(['start']);
  });

  it('stores nothing when the comparison itself fails', async () => {
    const store = memoryStore();
    await expect(fakeCheck({ store, failReference: true }).run()).rejects.toThrow('out of memory');
    expect(store.entries.size).toBe(0);
  });

  it('checks again when the store cannot be read or written', async () => {
    const broken: SelfCheckStore = {
      get: async () => {
        throw new Error('SecurityError');
      },
      put: async () => {
        throw new Error('QuotaExceededError');
      },
    };
    const check = fakeCheck({ store: broken });
    expect(await check.run()).toMatchObject({ passed: true, cached: false });
    expect(check.calls).toContain('reference 19 x3');
  });
});

describe.skipIf(!hasModel())('the self-check on the bundled network', () => {
  const load = () => parseKataGoModelV8(new Uint8Array(zlib.gunzipSync(fs.readFileSync(MODEL_PATH))));

  it('passes the CPU against itself, and fails a network computed wrongly', async () => {
    await tf.setBackend('cpu');
    await tf.ready();
    const plan = selfCheckPlan({ boardSize: 9, maxBatch: 4, reference: 'cpu' });
    const parsed = load();
    const reference = new KataGoModelV8Tf(parsed);
    // The reference evaluates only the distinct positions; a full batch of the
    // same network must match them tiled.
    const expected = tileNetOutputs(await evaluateForSelfCheck(reference, { size: 9, batch: plan.distinct }), plan.distinct, 4);
    const again = await evaluateForSelfCheck(reference, { size: 9, batch: 4, distinct: plan.distinct });
    reference.dispose();
    const shape = { batch: 4, area: 81 };
    const same = compareNetOutputs(expected, again, shape);
    expect(same.passed).toBe(true);
    expect(same.policy).toBeLessThan(1e-5);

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
    const observed = await evaluateForSelfCheck(wrong, { size: 9, batch: 4, distinct: plan.distinct });
    wrong.dispose();
    const report = compareNetOutputs(expected, observed, shape);
    expect(report.passed).toBe(false);
    expect(describeSelfCheckFailure(report)).not.toBe('');
  }, 60_000);
});
