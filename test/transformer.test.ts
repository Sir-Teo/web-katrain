import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import type { ParsedMatMul, ParsedTransformerAttention, ParsedTransformerFfn } from '../src/engine/katago/binModelParser';
import {
  forwardAttention,
  forwardFfn,
  makeAttention,
  makeFfn,
  makeRmsNorm,
  rmsNorm,
  ropeAngle,
  transformerTensors,
} from '../src/engine/katago/transformer';

/*
 * The TF.js transformer blocks against the same math written as plain loops,
 * straight from the definition: pre-norm, rotary position on queries and keys,
 * grouped key/value heads (query head i uses key/value head floor(i / group)),
 * softmax(q.k / sqrt(d)) v, and a SwiGLU feed-forward. The TF.js side reshapes
 * and tiles heads; the loops index them, so a mixed-up axis shows here.
 * (The real v17 net was checked against katago-web's outputs, to about 2e-5;
 * see docs/engine.md.)
 */

let seed = 12345;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31 - 0.5;
};
const randomArray = (n: number, scale = 1) => Float32Array.from({ length: n }, () => random() * scale);
const matMul = (name: string, inChannels: number, outChannels: number): ParsedMatMul => ({
  name,
  inChannels,
  outChannels,
  weights: randomArray(inChannels * outChannels, 0.6),
});

/** x[n][point][channel] as nested arrays, from an NHWC flat array. */
type Grid = number[][][];
const toGrid = (flat: Float32Array, n: number, s: number, c: number): Grid =>
  Array.from({ length: n }, (_, b) => Array.from({ length: s }, (_, p) => Array.from(flat.subarray((b * s + p) * c, (b * s + p + 1) * c))));
const mul = (row: number[], m: ParsedMatMul) =>
  Array.from({ length: m.outChannels }, (_, o) => row.reduce((sum, v, i) => sum + v * m.weights[i * m.outChannels + o]!, 0));
const preNorm = (row: number[], weights: Float32Array, eps: number) => {
  const rms = Math.sqrt(row.reduce((s, v) => s + v * v, 0) / row.length + eps);
  return row.map((v, i) => (v / rms) * weights[i]!);
};

function referenceAttention(x: Grid, a: ParsedTransformerAttention, size: number): Grid {
  const group = a.numHeads / a.numKVHeads;
  const rotate = (vec: number[], kvHead: number, point: number) => {
    if (!a.useRope) return vec;
    const out = [...vec];
    const attn = { qHeadDim: a.qHeadDim, rope: a.learnableRope ? { freqs: a.ropeFreqs! } : { theta: a.ropeTheta! } };
    for (let p = 0; p < a.qHeadDim / 2; p++) {
      const angle = ropeAngle(attn, a.learnableRope ? kvHead : 0, p, point % size, Math.floor(point / size));
      const [u, v] = [vec[2 * p]!, vec[2 * p + 1]!];
      out[2 * p] = u * Math.cos(angle) - v * Math.sin(angle);
      out[2 * p + 1] = u * Math.sin(angle) + v * Math.cos(angle);
    }
    return out;
  };
  return x.map((points) => {
    const normed = points.map((row) => preNorm(row, a.preLN.weights, a.preLN.epsilon));
    const q = normed.map((row) => mul(row, a.qProj));
    const k = normed.map((row) => mul(row, a.kProj));
    const v = normed.map((row) => mul(row, a.vProj));
    const merged = points.map(() => [] as number[]);
    for (let head = 0; head < a.numHeads; head++) {
      const kv = Math.floor(head / group);
      const qh = q.map((row, p) => rotate(row.slice(head * a.qHeadDim, (head + 1) * a.qHeadDim), kv, p));
      const kh = k.map((row, p) => rotate(row.slice(kv * a.qHeadDim, (kv + 1) * a.qHeadDim), kv, p));
      const vh = v.map((row) => row.slice(kv * a.vHeadDim, (kv + 1) * a.vHeadDim));
      qh.forEach((qi, i) => {
        const scores = kh.map((kj) => qi.reduce((s, val, d) => s + val * kj[d]!, 0) / Math.sqrt(a.qHeadDim));
        const max = Math.max(...scores);
        const e = scores.map((s) => Math.exp(s - max));
        const total = e.reduce((s, val) => s + val, 0);
        for (let d = 0; d < a.vHeadDim; d++) merged[i]!.push(vh.reduce((s, vj, j) => s + (e[j]! / total) * vj[d]!, 0));
      });
    }
    return points.map((row, i) => {
      const out = mul(merged[i]!, a.outProj);
      return row.map((val, c) => val + out[c]!);
    });
  });
}

function referenceFfn(x: Grid, f: ParsedTransformerFfn): Grid {
  return x.map((points) =>
    points.map((row) => {
      const normed = preNorm(row, f.preLN.weights, f.preLN.epsilon);
      const a = mul(normed, f.linear1);
      const g = mul(normed, f.linearGate!);
      const out = mul(
        a.map((val, i) => (val / (1 + Math.exp(-val))) * g[i]!),
        f.linear2,
      );
      return row.map((val, c) => val + out[c]!);
    }),
  );
}

function attentionBlock(opts: { heads: number; kvHeads: number; qDim: number; vDim: number; c: number; rope: 'learnable' | 'fixed' | 'none' }): ParsedTransformerAttention {
  const { heads, kvHeads, qDim, vDim, c } = opts;
  return {
    kind: 'transformer_attention',
    numHeads: heads,
    numKVHeads: kvHeads,
    qHeadDim: qDim,
    vHeadDim: vDim,
    useRope: opts.rope !== 'none',
    learnableRope: opts.rope === 'learnable',
    preLN: { channels: c, epsilon: 1e-6, weights: randomArray(c, 2) },
    qProj: matMul('q', c, heads * qDim),
    kProj: matMul('k', c, kvHeads * qDim),
    vProj: matMul('v', c, kvHeads * vDim),
    outProj: matMul('out', heads * vDim, c),
    ropeFreqs: opts.rope === 'learnable' ? randomArray(kvHeads * (qDim / 2) * 2, 3) : undefined,
    ropeTheta: opts.rope === 'fixed' ? 100 : undefined,
  };
}

const N = 2;
const SIZE = 3;
const C = 8;

function run(block: (x: tf.Tensor4D) => tf.Tensor4D, input: Float32Array): Float32Array {
  return tf.tidy(() => block(tf.tensor4d(input, [N, SIZE, SIZE, C])).dataSync() as Float32Array);
}

function expectClose(actual: Float32Array, expected: Grid) {
  const flat = expected.flat(2);
  expect(actual.length).toBe(flat.length);
  const worst = flat.reduce((m, v, i) => Math.max(m, Math.abs(v - actual[i]!)), 0);
  expect(worst).toBeLessThan(1e-4);
}

describe('transformer blocks', () => {
  beforeAll(async () => {
    await tf.setBackend('cpu');
  });

  const input = randomArray(N * SIZE * SIZE * C, 2);
  const grid = toGrid(input, N, SIZE * SIZE, C);

  it.each([
    ['learnable RoPE, grouped heads, values a different size', { heads: 4, kvHeads: 2, qDim: 4, vDim: 3, c: C, rope: 'learnable' as const }],
    ['fixed RoPE, one head per key/value head', { heads: 2, kvHeads: 2, qDim: 6, vDim: 4, c: C, rope: 'fixed' as const }],
    ['fixed RoPE shared by every head', { heads: 4, kvHeads: 1, qDim: 4, vDim: 2, c: C, rope: 'fixed' as const }],
    ['no RoPE', { heads: 2, kvHeads: 1, qDim: 4, vDim: 4, c: C, rope: 'none' as const }],
  ])('attention: %s', (_name, opts) => {
    const parsed = attentionBlock(opts);
    const block = makeAttention(parsed);
    try {
      expectClose(run((x) => forwardAttention(x, block), input), referenceAttention(grid, parsed, SIZE));
      // The rotary tables are built once per board size and kept.
      expect(block.ropeCache.size).toBe(opts.rope === 'none' ? 0 : 1);
    } finally {
      tf.dispose(transformerTensors(block));
    }
  });

  it('SwiGLU feed-forward', () => {
    const parsed: ParsedTransformerFfn = {
      kind: 'transformer_ffn',
      inChannels: C,
      ffnChannels: 5,
      useSwiGLU: true,
      preLN: { channels: C, epsilon: 1e-6, weights: randomArray(C, 2) },
      linear1: matMul('l1', C, 5),
      linearGate: matMul('gate', C, 5),
      linear2: matMul('l2', 5, C),
    };
    const block = makeFfn(parsed);
    try {
      expectClose(run((x) => forwardFfn(x, block), input), referenceFfn(grid, parsed));
    } finally {
      tf.dispose(transformerTensors(block));
    }
  });

  it('refuses a feed-forward block without SwiGLU', () => {
    expect(() =>
      makeFfn({
        kind: 'transformer_ffn',
        inChannels: C,
        ffnChannels: 5,
        useSwiGLU: false,
        preLN: { channels: C, epsilon: 1e-6, weights: randomArray(C) },
        linear1: matMul('l1', C, 5),
        linear2: matMul('l2', 5, C),
      }),
    ).toThrow(/SwiGLU/);
  });

  it('spatial RMS norm takes one scale per position, over the whole board and every channel', () => {
    const gamma = randomArray(C, 2);
    const beta = randomArray(C);
    const norm = makeRmsNorm({ channels: C, epsilon: 1e-6, spatial: true, cgroupSize: 0, gamma, beta });
    try {
      const out = run((x) => rmsNorm(x, norm), input);
      const expected = grid.map((points) => {
        const all = points.flat();
        const rms = Math.sqrt(all.reduce((s, v) => s + v * v, 0) / all.length + 1e-6);
        return points.map((row) => row.map((v, c) => (v / rms) * gamma[c]! + beta[c]!));
      });
      expectClose(out, expected);
    } finally {
      tf.dispose([norm.gamma, norm.beta]);
    }
  });

  it('frees every tensor it made, rotary tables included', () => {
    const before = tf.memory().numTensors;
    const block = makeAttention(attentionBlock({ heads: 2, kvHeads: 2, qDim: 4, vDim: 4, c: C, rope: 'learnable' }));
    run((x) => forwardAttention(x, block), input);
    tf.dispose(transformerTensors(block));
    expect(tf.memory().numTensors).toBe(before);
  });
});
