import * as tf from '@tensorflow/tfjs-core';
import type { ParsedRmsNorm, ParsedTransformerAttention, ParsedTransformerFfn, ParsedTransformerNorm } from './binModelParser';

/**
 * The transformer blocks of KataGo's model version 17 nets, for TF.js.
 *
 * Each block is pre-norm with a residual connection: self-attention over all
 * points of the board, with rotary position encoding, or a SwiGLU
 * feed-forward applied at each point. Tensors are NHWC, as in the rest of the
 * model. The math follows KataGo's definition; katago-web (MIT, Junwoo Kim;
 * see THIRD_PARTY_NOTICES.md) was the reference for the export format, and
 * this code was checked against its outputs (test/transformer.test.ts pins
 * the math against a plain-loop version).
 */

export type TfTransformerNorm = { weight: tf.Tensor1D; epsilon: number };
export type TfRmsNorm = { gamma: tf.Tensor4D; beta: tf.Tensor4D; epsilon: number; spatial: boolean };

type RopeTables = { cos: tf.Tensor4D; sin: tf.Tensor4D };

export type TfAttention = {
  kind: 'transformer_attention';
  numHeads: number;
  numKVHeads: number;
  qHeadDim: number;
  vHeadDim: number;
  preLN: TfTransformerNorm;
  q: tf.Tensor2D;
  k: tf.Tensor2D;
  v: tf.Tensor2D;
  out: tf.Tensor2D;
  rope?: { freqs: Float32Array } | { theta: number };
  /** Rotary tables per board size, built on first use (see ropeTables). */
  ropeCache: Map<number, RopeTables>;
};

export type TfFfn = {
  kind: 'transformer_ffn';
  preLN: TfTransformerNorm;
  linear1: tf.Tensor2D;
  gate: tf.Tensor2D;
  linear2: tf.Tensor2D;
};

const matrix = (m: { inChannels: number; outChannels: number; weights: Float32Array }) =>
  tf.tensor2d(m.weights, [m.inChannels, m.outChannels]);

const makeTransformerNorm = (n: ParsedTransformerNorm): TfTransformerNorm => ({
  weight: tf.tensor1d(n.weights),
  epsilon: n.epsilon,
});

export const makeRmsNorm = (n: ParsedRmsNorm): TfRmsNorm => ({
  gamma: tf.tensor4d(n.gamma, [1, 1, 1, n.channels]),
  beta: tf.tensor4d(n.beta, [1, 1, 1, n.channels]),
  epsilon: n.epsilon,
  spatial: n.spatial,
});

export function makeAttention(b: ParsedTransformerAttention): TfAttention {
  let rope: TfAttention['rope'];
  if (b.useRope) {
    if (b.learnableRope) rope = { freqs: b.ropeFreqs! };
    else rope = { theta: b.ropeTheta! };
  }
  return {
    kind: 'transformer_attention',
    numHeads: b.numHeads,
    numKVHeads: b.numKVHeads,
    qHeadDim: b.qHeadDim,
    vHeadDim: b.vHeadDim,
    preLN: makeTransformerNorm(b.preLN),
    q: matrix(b.qProj),
    k: matrix(b.kProj),
    v: matrix(b.vProj),
    out: matrix(b.outProj),
    rope,
    ropeCache: new Map(),
  };
}

export function makeFfn(b: ParsedTransformerFfn): TfFfn {
  // KataGo's exports so far all use SwiGLU; the plain variant's activation is
  // not pinned down by the format, so refuse it rather than guess.
  if (!b.useSwiGLU || !b.linearGate) throw new Error('Only SwiGLU transformer feed-forward blocks are supported');
  return {
    kind: 'transformer_ffn',
    preLN: makeTransformerNorm(b.preLN),
    linear1: matrix(b.linear1),
    gate: matrix(b.linearGate),
    linear2: matrix(b.linear2),
  };
}

/** Every tensor a block holds, for disposal. Clears its rotary cache. */
export function transformerTensors(block: TfAttention | TfFfn): tf.Tensor[] {
  if (block.kind === 'transformer_ffn') return [block.preLN.weight, block.linear1, block.gate, block.linear2];
  const tensors: tf.Tensor[] = [block.preLN.weight, block.q, block.k, block.v, block.out];
  for (const tables of block.ropeCache.values()) tensors.push(tables.cos, tables.sin);
  block.ropeCache.clear();
  return tensors;
}

/** x / rms(x) * weight, per point over the channels: the norm in front of each transformer block. */
export function transformerNorm(x: tf.Tensor4D, n: TfTransformerNorm): tf.Tensor4D {
  const meanSquare = tf.mean(tf.square(x), -1, true);
  return tf.mul(tf.mul(x, tf.rsqrt(tf.add(meanSquare, n.epsilon))), n.weight) as tf.Tensor4D;
}

/** The trunk tip's RMS norm, over the whole board and every channel when `spatial`; then * gamma + beta. */
export function rmsNorm(x: tf.Tensor4D, n: TfRmsNorm): tf.Tensor4D {
  const meanSquare = n.spatial ? tf.mean(tf.square(x), [1, 2, 3], true) : tf.mean(tf.square(x), -1, true);
  return tf.add(tf.mul(tf.mul(x, tf.rsqrt(tf.add(meanSquare, n.epsilon))), n.gamma), n.beta) as tf.Tensor4D;
}

/**
 * The rotation angle of pair `p` at (x, y), for key/value head `head`.
 *
 * Learnable RoPE gives each key/value head an (x, y) frequency per pair, and
 * the angle is x * fx + y * fy. Fixed RoPE spends the first half of the pairs
 * on the row and the rest on the column, with the usual geometric frequencies.
 */
export function ropeAngle(attn: Pick<TfAttention, 'qHeadDim' | 'rope'>, head: number, p: number, x: number, y: number): number {
  const pairs = attn.qHeadDim / 2;
  const rope = attn.rope;
  if (!rope) return 0;
  if ('freqs' in rope) return x * rope.freqs[(head * pairs + p) * 2]! + y * rope.freqs[(head * pairs + p) * 2 + 1]!;
  const half = Math.floor(pairs / 2);
  const freq = (q: number) => 1 / Math.pow(rope.theta, (2 * q) / pairs);
  return p < half ? y * freq(p) : x * freq(p - half);
}

/**
 * Rotary tables for one board size, shaped to multiply a [batch, heads,
 * points, headDim] tensor whose dimensions pair up as (0,1), (2,3), ...: `cos`
 * repeats each pair's cosine on both members, and `sin` carries -sin on the
 * first and +sin on the second, so x * cos + swapPairs(x) * sin rotates every
 * pair by its angle. Fixed RoPE has one table for all heads.
 */
function buildRopeTables(attn: TfAttention, size: number): RopeTables {
  const pairs = attn.qHeadDim / 2;
  const points = size * size;
  const heads = attn.rope && 'freqs' in attn.rope ? attn.numKVHeads : 1;
  const cos = new Float32Array(heads * points * attn.qHeadDim);
  const sin = new Float32Array(heads * points * attn.qHeadDim);
  for (let h = 0; h < heads; h++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        for (let p = 0; p < pairs; p++) {
          const angle = ropeAngle(attn, h, p, x, y);
          const at = ((h * points + y * size + x) * pairs + p) * 2;
          cos[at] = cos[at + 1] = Math.cos(angle);
          sin[at] = -Math.sin(angle);
          sin[at + 1] = Math.sin(angle);
        }
      }
    }
  }
  return {
    cos: tf.tensor4d(cos, [1, heads, points, attn.qHeadDim]),
    sin: tf.tensor4d(sin, [1, heads, points, attn.qHeadDim]),
  };
}

function ropeTables(attn: TfAttention, size: number): RopeTables {
  let tables = attn.ropeCache.get(size);
  if (!tables) {
    // Built inside the forward pass's tidy, so kept explicitly: they live as long as the model.
    const built = buildRopeTables(attn, size);
    tables = { cos: tf.keep(built.cos), sin: tf.keep(built.sin) };
    attn.ropeCache.set(size, tables);
  }
  return tables;
}

/** Repeats each key/value head for the query heads that share it: [N, kv, S, D] -> [N, heads, S, D]. */
function repeatHeads(x: tf.Tensor4D, heads: number): tf.Tensor4D {
  const [n, kvHeads, s, d] = x.shape;
  if (kvHeads === heads) return x;
  return tf.reshape(tf.tile(tf.reshape(x, [n, kvHeads, 1, s, d]), [1, 1, heads / kvHeads, 1, 1]), [n, heads, s, d]) as tf.Tensor4D;
}

/** Rotates each (2i, 2i+1) pair of the last axis by the tables' angles. */
function applyRope(x: tf.Tensor4D, tables: RopeTables): tf.Tensor4D {
  const [n, h, s, d] = x.shape;
  // A table for one head (fixed RoPE) broadcasts over the heads.
  const cos = tables.cos.shape[1] === 1 ? tables.cos : repeatHeads(tables.cos, h);
  const sin = tables.sin.shape[1] === 1 ? tables.sin : repeatHeads(tables.sin, h);
  const swapped = tf.reshape(tf.reverse(tf.reshape(x, [n, h, s, d / 2, 2]), -1), [n, h, s, d]);
  return tf.add(tf.mul(x, cos), tf.mul(swapped, sin)) as tf.Tensor4D;
}

/** Splits [N*S, heads*dim] into [N, heads, S, dim]. */
const toHeads = (flat: tf.Tensor2D, n: number, s: number, heads: number, dim: number) =>
  tf.transpose(tf.reshape(flat, [n, s, heads, dim]), [0, 2, 1, 3]) as tf.Tensor4D;

/** Pre-norm self-attention over every point of the board, with a residual connection. */
export function forwardAttention(x: tf.Tensor4D, attn: TfAttention): tf.Tensor4D {
  const [n, h, w, c] = x.shape;
  const s = h * w;
  const flat = tf.reshape(transformerNorm(x, attn.preLN), [n * s, c]) as tf.Tensor2D;
  let q = toHeads(tf.matMul(flat, attn.q), n, s, attn.numHeads, attn.qHeadDim);
  let k = toHeads(tf.matMul(flat, attn.k), n, s, attn.numKVHeads, attn.qHeadDim);
  const v = toHeads(tf.matMul(flat, attn.v), n, s, attn.numKVHeads, attn.vHeadDim);
  if (attn.rope) {
    if (h !== w) throw new Error('Rotary attention needs a square board');
    const tables = ropeTables(attn, h);
    q = applyRope(q, tables);
    k = applyRope(k, tables);
  }
  const scores = tf.matMul(tf.mul(q, 1 / Math.sqrt(attn.qHeadDim)), repeatHeads(k, attn.numHeads), false, true);
  const context = tf.matMul(tf.softmax(scores), repeatHeads(v, attn.numHeads));
  const merged = tf.reshape(tf.transpose(context, [0, 2, 1, 3]), [n * s, attn.numHeads * attn.vHeadDim]) as tf.Tensor2D;
  return tf.add(x, tf.reshape(tf.matMul(merged, attn.out), [n, h, w, c])) as tf.Tensor4D;
}

/** Pre-norm SwiGLU feed-forward at each point, with a residual connection. */
export function forwardFfn(x: tf.Tensor4D, ffn: TfFfn): tf.Tensor4D {
  const [n, h, w, c] = x.shape;
  const flat = tf.reshape(transformerNorm(x, ffn.preLN), [n * h * w, c]) as tf.Tensor2D;
  const a = tf.matMul(flat, ffn.linear1);
  const mid = tf.mul(tf.mul(a, tf.sigmoid(a)), tf.matMul(flat, ffn.gate));
  return tf.add(x, tf.reshape(tf.matMul(mid, ffn.linear2), [n, h, w, c])) as tf.Tensor4D;
}
