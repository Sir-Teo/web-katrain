import * as tf from '@tensorflow/tfjs-core';

import { humanSlMetadataRow } from './humanSlProfile';

/**
 * Does this backend compute the network the way a trusted backend does?
 *
 * WebGPU runs the network through shaders the browser compiles for the local
 * GPU driver, and a driver can get one wrong without raising any error: the
 * engine then simply answers wrong. Issue #22 reported exactly that symptom --
 * a WebGPU engine that opened sensibly and then blundered, while WASM on the
 * same machine was strong -- and nothing in the app could tell. Wrong numbers
 * are worse than slow ones in a teaching tool, so before a WebGPU network is
 * used, an evaluation is run on both backends and compared.
 *
 * TF.js picks a WebGPU program by tensor shape (Conv2D_impl, BatchMatMul_impl
 * choose among variants by size), so a check on a small board at a small batch
 * never runs the programs a 19x19 search does. The check therefore runs at the
 * live board size, at batch 1 and at the largest batch the search sends
 * (issue #32). The reference is WASM, which is not GPU-driven and agrees with
 * the CPU backend that engineGolden.test.ts pins to KataGo's own output; the
 * CPU would need about a minute for the 18-block network at 19x19, so it is
 * only the reference where WASM cannot start, and then on a board of at most
 * SELF_CHECK_CPU_MAX_SIZE.
 *
 * A large batch repeats a few distinct positions (SELF_CHECK_DISTINCT_POSITIONS)
 * in rotation, so the reference evaluates only those few: row b of the batch is
 * position b mod the count. A batch-indexing fault still shows, because
 * neighboring rows hold different positions.
 */

/** The board checked when no board size is known yet. */
export const SELF_CHECK_DEFAULT_SIZE = 19;
/** The largest board the CPU backend is asked to be the reference for. */
export const SELF_CHECK_CPU_MAX_SIZE = 9;
/** Distinct positions per check; larger batches cycle through them. */
export const SELF_CHECK_DISTINCT_POSITIONS = 3;
/** The search never sends a larger batch (worker.ts clamps it). */
export const SELF_CHECK_MAX_BATCH = 64;

export type SelfCheckReference = 'wasm' | 'cpu';
/** Which network is checked: the analysis net, or the human SL net. */
export type SelfCheckRole = 'main' | 'human';

export interface SelfCheckPlan {
  size: number;
  /** Ascending: 1, and the largest batch when that is more than 1. */
  batches: number[];
  /** How many distinct positions the batches cycle through. */
  distinct: number;
  reference: SelfCheckReference;
}

/**
 * The shapes to check for a board size and the search's largest batch. An
 * unknown or unusable board size is checked at 19x19; with only the CPU as a
 * reference, larger boards are checked at SELF_CHECK_CPU_MAX_SIZE.
 */
export function selfCheckPlan(args: {
  boardSize?: number | null;
  maxBatch?: number | null;
  reference: SelfCheckReference;
}): SelfCheckPlan {
  const rawSize = args.boardSize;
  let size = typeof rawSize === 'number' && Number.isInteger(rawSize) && rawSize >= 2 && rawSize <= 19 ? rawSize : SELF_CHECK_DEFAULT_SIZE;
  if (args.reference === 'cpu') size = Math.min(size, SELF_CHECK_CPU_MAX_SIZE);
  const rawBatch = args.maxBatch;
  const maxBatch = typeof rawBatch === 'number' && Number.isFinite(rawBatch) ? Math.max(1, Math.min(Math.floor(rawBatch), SELF_CHECK_MAX_BATCH)) : 1;
  const batches = maxBatch > 1 ? [1, maxBatch] : [1];
  return { size, batches, distinct: Math.min(maxBatch, SELF_CHECK_DISTINCT_POSITIONS), reference: args.reference };
}

/**
 * Where a verdict is remembered: per app build, GPU, network, which net it is,
 * and the shapes and reference checked. A new build checks again, since the
 * engine code it checks may have changed; so does a new board size or batch.
 */
export function selfCheckCacheKey(args: {
  appVersion: string;
  gpu: string;
  modelName: string;
  role: SelfCheckRole;
  plan: SelfCheckPlan;
}): string {
  const { plan } = args;
  return ['v2', args.appVersion, args.gpu, `${args.role}:${args.modelName}`, `${plan.size}x${plan.size}`, `b${plan.batches.join(',')}`, plan.reference].join('|');
}

export type SelfCheckVerdict = { passed: true } | { passed: false; failure: string };

export function encodeSelfCheckVerdict(verdict: SelfCheckVerdict): string {
  return verdict.passed ? 'passed' : `failed: ${verdict.failure}`;
}

/** Null for anything not written by encodeSelfCheckVerdict. */
export function decodeSelfCheckVerdict(text: string | null | undefined): SelfCheckVerdict | null {
  if (text === 'passed') return { passed: true };
  if (typeof text === 'string' && text.startsWith('failed: ')) return { passed: false, failure: text.slice('failed: '.length) };
  return null;
}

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
 * Positions that look like play: stones of both colors, empty points with a
 * few liberty planes set, komi in the global input. Row b is position
 * b mod `distinct`. Deterministic, so a failure can be reproduced.
 */
export function selfCheckInputs(size: number, batch: number, distinct = batch): { spatial: Float32Array; global: Float32Array } {
  const area = size * size;
  const spatial = new Float32Array(batch * area * 22);
  const global = new Float32Array(batch * 19);
  const komis = [-7.5, 6.5, 0.5];
  for (let b = 0; b < batch; b++) {
    const k = b % Math.max(1, distinct);
    for (let p = 0; p < area; p++) {
      const o = (b * area + p) * 22;
      spatial[o] = 1; // On the board.
      const h = Math.imul(p + 1 + k * 7919, 2654435761) >>> 0;
      if (h % 5 === 0) spatial[o + 1] = 1; // Side to move.
      else if (h % 5 === 1) spatial[o + 2] = 1; // Opponent.
      if (h % 5 < 2) spatial[o + 3 + ((h >>> 8) % 3)] = 1; // One, two or three liberties.
    }
    global[b * 19 + 5] = komis[k % komis.length]! / 20; // Komi, from the side to move.
  }
  return { spatial, global };
}

/** Human-net metadata per row: a different rank for each distinct position. */
function selfCheckMetaRows(size: number, batch: number, distinct: number): Float32Array {
  const profiles = ['rank_20k', 'rank_1d', 'proyear_2023'];
  let out: Float32Array | null = null;
  for (let b = 0; b < batch; b++) {
    const k = b % Math.max(1, distinct);
    const row = humanSlMetadataRow({ profile: profiles[k % profiles.length]!, nextPlayer: k % 2 ? 'white' : 'black', boardArea: size * size });
    if (!row) throw new Error('no metadata row for the self-check');
    out ??= new Float32Array(batch * row.length);
    out.set(row, b * row.length);
  }
  return out!;
}

interface ForwardModel {
  /** Non-zero for a human SL net, which needs metadata alongside the board. */
  readonly metaEncoderVersion?: number;
  forward(spatial: tf.Tensor4D, global: tf.Tensor2D, meta?: tf.Tensor2D): {
    policy: tf.Tensor;
    policyPass: tf.Tensor;
    value: tf.Tensor;
    scoreValue: tf.Tensor;
    ownership: tf.Tensor;
  };
}

/** Runs the check positions through `model` on the active backend. */
export async function evaluateForSelfCheck(
  model: ForwardModel,
  args: { size: number; batch: number; distinct?: number },
): Promise<NetOutputs> {
  const { size, batch } = args;
  const distinct = args.distinct ?? batch;
  const { spatial, global } = selfCheckInputs(size, batch, distinct);
  const s = tf.tensor4d(spatial, [batch, size, size, 22]);
  const g = tf.tensor2d(global, [batch, 19]);
  let m: tf.Tensor2D | undefined;
  if (model.metaEncoderVersion) {
    const rows = selfCheckMetaRows(size, batch, distinct);
    m = tf.tensor2d(rows, [batch, rows.length / batch]);
  }
  let out: ReturnType<ForwardModel['forward']> | null = null;
  try {
    out = model.forward(s, g, m);
    // Every read settles before the finally block disposes its tensor, even
    // when one fails (a lost device, say).
    const reads = await Promise.allSettled(
      [out.policy, out.policyPass, out.value, out.scoreValue, out.ownership].map((t) => t.data() as Promise<Float32Array>),
    );
    const [policy, pass, value, score, ownership] = reads.map((read) => {
      if (read.status === 'rejected') throw read.reason;
      return read.value;
    });
    return {
      policy: Float32Array.from(policy!),
      pass: Float32Array.from(pass!),
      value: Float32Array.from(value!),
      score: Float32Array.from(score!),
      ownership: Float32Array.from(ownership!),
    };
  } finally {
    s.dispose();
    g.dispose();
    m?.dispose();
    if (out) for (const t of [out.policy, out.policyPass, out.value, out.scoreValue, out.ownership]) t.dispose();
  }
}

/**
 * The reference outputs for `distinct` positions, repeated to fill `batch`
 * rows the way selfCheckInputs repeats the inputs.
 */
export function tileNetOutputs(reference: NetOutputs, distinct: number, batch: number): NetOutputs {
  if (distinct === batch) return reference;
  const tile = (values: Float32Array): Float32Array => {
    const row = values.length / distinct;
    const out = new Float32Array(row * batch);
    for (let b = 0; b < batch; b++) {
      const k = b % distinct;
      out.set(values.subarray(k * row, (k + 1) * row), b * row);
    }
    return out;
  };
  return {
    policy: tile(reference.policy),
    pass: tile(reference.pass),
    value: tile(reference.value),
    score: tile(reference.score),
    ownership: tile(reference.ownership),
  };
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

/** The worst of several reports: largest differences, and a pass only if all passed. */
export function mergeSelfCheckReports(reports: readonly SelfCheckReport[]): SelfCheckReport {
  const merged: SelfCheckReport = { policy: 0, value: 0, ownership: 0, score: 0, finite: true, passed: true };
  for (const r of reports) {
    merged.policy = Math.max(merged.policy, r.policy);
    merged.value = Math.max(merged.value, r.value);
    merged.ownership = Math.max(merged.ownership, r.ownership);
    merged.score = Math.max(merged.score, r.score);
    merged.finite &&= r.finite;
    merged.passed &&= r.passed;
  }
  return merged;
}

/** Where verdicts are kept between loads. Both methods may fail; the check copes. */
export interface SelfCheckStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export interface SelfCheckOutcome {
  passed: boolean;
  /** True when the verdict came from the store instead of a comparison. */
  cached: boolean;
  plan: SelfCheckPlan;
  /** Set when a comparison ran. */
  report?: SelfCheckReport;
  /** Why it failed, for the engine notice; set for cached failures too. */
  failure?: string;
}

async function readVerdict(store: SelfCheckStore, key: string): Promise<SelfCheckVerdict | null> {
  try {
    return decodeSelfCheckVerdict(await store.get(key));
  } catch {
    return null;
  }
}

/**
 * Checks a backend against a reference, remembering the verdict.
 *
 * A stored verdict -- pass or fail -- is used without evaluating anything, so
 * a GPU that computes this network wrongly falls back straight away on every
 * later load instead of repeating the check. Otherwise the reference starts
 * (WASM, or the CPU where WASM cannot), both evaluate, and the verdict is
 * stored. A comparison that throws stores nothing: that says nothing about the
 * GPU's arithmetic, and the caller treats it as a failed warm-up.
 */
export async function runBackendSelfCheck(deps: {
  boardSize?: number | null;
  maxBatch?: number | null;
  store: SelfCheckStore;
  keyFor(plan: SelfCheckPlan): string;
  /** Which reference can run here; called only when no verdict is stored. */
  startReference(): Promise<SelfCheckReference>;
  evaluateReference(plan: SelfCheckPlan): Promise<NetOutputs>;
  evaluateCandidate(plan: SelfCheckPlan, batch: number): Promise<NetOutputs>;
}): Promise<SelfCheckOutcome> {
  let plan = selfCheckPlan({ boardSize: deps.boardSize, maxBatch: deps.maxBatch, reference: 'wasm' });
  let key = deps.keyFor(plan);
  let stored = await readVerdict(deps.store, key);
  if (!stored) {
    const reference = await deps.startReference();
    if (reference !== plan.reference) {
      plan = selfCheckPlan({ boardSize: deps.boardSize, maxBatch: deps.maxBatch, reference });
      key = deps.keyFor(plan);
      stored = await readVerdict(deps.store, key);
    }
  }
  if (stored) return { passed: stored.passed, cached: true, plan, ...(stored.passed ? {} : { failure: stored.failure }) };

  // The candidate first: a network that fails to run on the GPU at all fails
  // here, before the reference copy is built.
  const observed: NetOutputs[] = [];
  for (const batch of plan.batches) observed.push(await deps.evaluateCandidate(plan, batch));
  const expected = await deps.evaluateReference(plan);
  const area = plan.size * plan.size;
  const reports = plan.batches.map((batch, i) =>
    compareNetOutputs(tileNetOutputs(expected, plan.distinct, batch), observed[i]!, { batch, area }),
  );
  const report = mergeSelfCheckReports(reports);
  const verdict: SelfCheckVerdict = report.passed ? { passed: true } : { passed: false, failure: describeSelfCheckFailure(report) };
  try {
    await deps.store.put(key, encodeSelfCheckVerdict(verdict));
  } catch {
    // Storage refused (private mode, quota): the check just runs again next time.
  }
  return { passed: report.passed, cached: false, plan, report, ...(verdict.passed ? {} : { failure: verdict.failure }) };
}
