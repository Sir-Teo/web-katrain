import * as tf from '@tensorflow/tfjs-core';

/**
 * Does this backend compute the network the way the CPU backend does?
 *
 * WebGPU runs the network through shaders the browser compiles for the local
 * GPU driver, and a driver can get one wrong without raising any error: the
 * engine then simply answers wrong. Issue #22 reported exactly that symptom --
 * a WebGPU engine that opened sensibly and then blundered, while WASM on the
 * same machine was strong -- and nothing in the app could tell. Wrong numbers
 * are worse than slow ones in a teaching tool, so before a WebGPU network is
 * used, a small evaluation is run on both backends and compared. The CPU
 * backend is the reference because engineGolden.test.ts pins it to KataGo's
 * own recorded output; WASM is not GPU-driven and is not checked.
 *
 * The board is small on purpose: the CPU reference for the 18-block network
 * costs about two seconds at 7x7 and a minute at 19x19. The network is
 * convolutional, so a wrong shader shows at any size; two positions in one
 * batch also cover the batch indexing the search relies on.
 */

export const SELF_CHECK_SIZE = 7;
export const SELF_CHECK_BATCH = 2;

/**
 * How far the backend may drift from the CPU and still pass. Two float32
 * backends that agree differ by about 1e-5 (measured: CPU, WASM and WebGPU on
 * SwiftShader, for the bundled network); a half-precision path would be near
 * 1e-3. A wrong shader is off by tenths. The bands sit well between.
 */
export const SELF_CHECK_TOLERANCE = {
  /** Largest move-probability difference, as a fraction (0.01 = one point). */
  policy: 0.01,
  /** Largest win/loss/no-result probability difference. */
  value: 0.01,
  /** Largest ownership difference, on the -1..1 scale. */
  ownership: 0.05,
  /** Largest score-head difference, relative to 1 + |reference|. */
  score: 0.02,
} as const;

export interface NetOutputs {
  /** [batch, area, channels]: channel 0 is the move policy logit. */
  policy: Float32Array;
  /** [batch, channels]. */
  pass: Float32Array;
  /** [batch, 3]: win, loss, no-result logits. */
  value: Float32Array;
  /** [batch, scoreChannels]. */
  score: Float32Array;
  /** [batch, area]: before tanh. */
  ownership: Float32Array;
}

export interface SelfCheckReport {
  policy: number;
  value: number;
  ownership: number;
  score: number;
  /** False when the backend produced NaN or infinity anywhere. */
  finite: boolean;
  passed: boolean;
}

/**
 * Two positions that look like play: stones of both colours, empty points with
 * a few liberty planes set, komi in the global input. Deterministic, so a
 * failure can be reproduced.
 */
export function selfCheckInputs(size = SELF_CHECK_SIZE, batch = SELF_CHECK_BATCH): { spatial: Float32Array; global: Float32Array } {
  const area = size * size;
  const spatial = new Float32Array(batch * area * 22);
  const global = new Float32Array(batch * 19);
  for (let b = 0; b < batch; b++) {
    for (let p = 0; p < area; p++) {
      const o = (b * area + p) * 22;
      spatial[o] = 1; // On the board.
      const h = Math.imul(p + 1 + b * 7919, 2654435761) >>> 0;
      if (h % 5 === 0) spatial[o + 1] = 1; // Side to move.
      else if (h % 5 === 1) spatial[o + 2] = 1; // Opponent.
      if (h % 5 < 2) spatial[o + 3 + ((h >>> 8) % 3)] = 1; // One, two or three liberties.
    }
    global[b * 19 + 5] = (b === 0 ? -7.5 : 6.5) / 20; // Komi, from the side to move.
  }
  return { spatial, global };
}

interface ForwardModel {
  forward(spatial: tf.Tensor4D, global: tf.Tensor2D): {
    policy: tf.Tensor;
    policyPass: tf.Tensor;
    value: tf.Tensor;
    scoreValue: tf.Tensor;
    ownership: tf.Tensor;
  };
}

/** Runs the check positions through `model` on the active backend. */
export async function evaluateForSelfCheck(model: ForwardModel, size = SELF_CHECK_SIZE, batch = SELF_CHECK_BATCH): Promise<NetOutputs> {
  const { spatial, global } = selfCheckInputs(size, batch);
  const s = tf.tensor4d(spatial, [batch, size, size, 22]);
  const g = tf.tensor2d(global, [batch, 19]);
  const out = model.forward(s, g);
  try {
    const [policy, pass, value, score, ownership] = await Promise.all(
      [out.policy, out.policyPass, out.value, out.scoreValue, out.ownership].map((t) => t.data() as Promise<Float32Array>),
    );
    return {
      policy: Float32Array.from(policy!),
      pass: Float32Array.from(pass!),
      value: Float32Array.from(value!),
      score: Float32Array.from(score!),
      ownership: Float32Array.from(ownership!),
    };
  } finally {
    for (const t of [s, g, out.policy, out.policyPass, out.value, out.scoreValue, out.ownership]) t.dispose();
  }
}

function softmaxInto(logits: ArrayLike<number>, out: Float64Array): void {
  let max = -Infinity;
  for (let i = 0; i < out.length; i++) max = Math.max(max, logits[i]!);
  let sum = 0;
  for (let i = 0; i < out.length; i++) sum += out[i] = Math.exp(logits[i]! - max);
  for (let i = 0; i < out.length; i++) out[i]! /= sum;
}

/** How far `candidate` is from `reference`, in the units the tolerances use. */
export function compareNetOutputs(
  reference: NetOutputs,
  candidate: NetOutputs,
  args: { batch: number; area: number },
): SelfCheckReport {
  const { batch, area } = args;
  const policyChannels = reference.policy.length / (batch * area);
  const passChannels = reference.pass.length / batch;
  const scoreChannels = reference.score.length / batch;
  let finite = true;
  for (const key of ['policy', 'pass', 'value', 'score', 'ownership'] as const) {
    if (candidate[key].length !== reference[key].length) finite = false;
    for (const v of candidate[key]) if (!Number.isFinite(v)) finite = false;
  }

  let policy = 0;
  let value = 0;
  let ownership = 0;
  let score = 0;
  if (finite) {
    const pa = new Float64Array(area + 1);
    const pb = new Float64Array(area + 1);
    const la = new Float64Array(area + 1);
    const lb = new Float64Array(area + 1);
    const va = new Float64Array(3);
    const vb = new Float64Array(3);
    for (let b = 0; b < batch; b++) {
      for (let p = 0; p < area; p++) {
        la[p] = reference.policy[(b * area + p) * policyChannels]!;
        lb[p] = candidate.policy[(b * area + p) * policyChannels]!;
      }
      la[area] = reference.pass[b * passChannels]!;
      lb[area] = candidate.pass[b * passChannels]!;
      softmaxInto(la, pa);
      softmaxInto(lb, pb);
      for (let i = 0; i <= area; i++) policy = Math.max(policy, Math.abs(pa[i]! - pb[i]!));

      softmaxInto(reference.value.subarray(b * 3, b * 3 + 3), va);
      softmaxInto(candidate.value.subarray(b * 3, b * 3 + 3), vb);
      for (let i = 0; i < 3; i++) value = Math.max(value, Math.abs(va[i]! - vb[i]!));

      for (let c = 0; c < scoreChannels; c++) {
        const r = reference.score[b * scoreChannels + c]!;
        const d = Math.abs(candidate.score[b * scoreChannels + c]! - r) / (1 + Math.abs(r));
        score = Math.max(score, d);
      }
      for (let p = 0; p < area; p++) {
        const i = b * area + p;
        ownership = Math.max(ownership, Math.abs(Math.tanh(reference.ownership[i]!) - Math.tanh(candidate.ownership[i]!)));
      }
    }
  }

  const passed =
    finite &&
    policy <= SELF_CHECK_TOLERANCE.policy &&
    value <= SELF_CHECK_TOLERANCE.value &&
    ownership <= SELF_CHECK_TOLERANCE.ownership &&
    score <= SELF_CHECK_TOLERANCE.score;
  return { policy, value, ownership, score, finite, passed };
}

/** One line for the engine notice, e.g. "policy off by 23 points". */
export function describeSelfCheckFailure(report: SelfCheckReport): string {
  if (!report.finite) return 'it produced NaN or infinite values';
  const parts: string[] = [];
  if (report.policy > SELF_CHECK_TOLERANCE.policy) parts.push(`move probabilities off by up to ${(report.policy * 100).toFixed(1)} points`);
  if (report.value > SELF_CHECK_TOLERANCE.value) parts.push(`win rate off by up to ${(report.value * 100).toFixed(1)} points`);
  if (report.ownership > SELF_CHECK_TOLERANCE.ownership) parts.push(`ownership off by up to ${report.ownership.toFixed(2)}`);
  if (report.score > SELF_CHECK_TOLERANCE.score) parts.push('score estimates off');
  return parts.join(', ');
}
