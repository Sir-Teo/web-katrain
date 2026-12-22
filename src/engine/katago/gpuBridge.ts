import * as tf from '@tensorflow/tfjs-core';
import type { KataGoModelV8Tf } from './modelV8';

/**
 * The page's side of native/gpu.cpp: a batch of positions the C++ search asks
 * the GPU about, described by 15 words in the module's shared memory. The
 * network layers use the same layout on both sides (channels fastest, then x,
 * y and the position), so nothing is rearranged on the way.
 */
const STATE = { pending: 0, taken: 1, done: 2, failed: 3 } as const;
const Word = {
  rows: 1, xLen: 2, yLen: 3, spatialChannels: 4, policyChannels: 5, scoreChannels: 6,
  spatial: 7, global: 8, meta: 9, policy: 10, pass: 11, value: 12, score: 13, ownership: 14,
} as const;
const GLOBAL_CHANNELS = 19;
const META_CHANNELS = 192;

/** Shorter than the time after which gpu.cpp gives this worker up. */
export const GPU_BATCH_LIMIT_MS = 15_000;

export interface GpuBatch {
  /** Rows the search asked for; the arrays may hold more (gpuBatchSize). */
  rows: number;
  size: number;
  boardSize: number;
  spatial: Float32Array;
  global: Float32Array;
  meta: Float32Array | null;
}

/** One row per position: policy, pass, value, score, then ownership. */
export type GpuEvaluate = (batch: GpuBatch) => Promise<Float32Array>;

/**
 * The batch the GPU runs for `rows` positions: the next power of two, up to
 * the largest. TensorFlow.js builds programs for the shapes it is given, and a
 * search asks for every size there is.
 */
export function gpuBatchSize(rows: number, maxBatch: number): number {
  let size = 1;
  while (size < rows) size *= 2;
  return Math.max(rows, Math.min(size, maxBatch));
}

/** The first `rows` rows of the network's input, and its last one again up to `size`. */
function paddedRows(memory: ArrayBufferLike, address: number, rows: number, size: number, rowLength: number): Float32Array {
  const out = new Float32Array(size * rowLength);
  // A copy: WebGPU will not upload from shared memory everywhere, and the
  // memory can grow, or be reused, while the batch is on its way.
  out.set(new Float32Array(memory, address, rows * rowLength));
  for (let row = rows; row < size; row++) out.copyWithin(row * rowLength, (rows - 1) * rowLength, rows * rowLength);
  return out;
}

/**
 * Answers the request at `address`. Whatever happens, a request that was taken
 * is finished, because a thread of the search sleeps until it is.
 */
export async function answerGpuRequest(
  memory: { readonly buffer: ArrayBufferLike },
  address: number,
  options: { maxBatch: number; limitMs?: number; evaluate: (hasMeta: boolean) => GpuEvaluate | undefined },
): Promise<boolean> {
  const at = address >>> 2;
  const state = new Int32Array(memory.buffer, address, 1);
  if (Atomics.compareExchange(state, 0, STATE.pending, STATE.taken) !== STATE.pending) return false;
  let ok = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const words = new Uint32Array(memory.buffer).slice(at, at + 15);
    const rows = words[Word.rows]!;
    const boardSize = words[Word.xLen]!;
    const evaluate = options.evaluate(words[Word.meta]! !== 0);
    if (!evaluate || boardSize !== words[Word.yLen]) throw new Error('No GPU network for this batch');
    const size = gpuBatchSize(rows, options.maxBatch);
    const area = boardSize * boardSize;
    const input = (word: number, rowLength: number) => paddedRows(memory.buffer, words[word]!, rows, size, rowLength);
    const answer = evaluate({
      rows, size, boardSize,
      spatial: input(Word.spatial, area * words[Word.spatialChannels]!),
      global: input(Word.global, GLOBAL_CHANNELS),
      meta: words[Word.meta] ? input(Word.meta, META_CHANNELS) : null,
    });
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The GPU did not answer in time')), options.limitMs ?? GPU_BATCH_LIMIT_MS);
    });
    const packed = await Promise.race([answer, late]);
    const policyChannels = words[Word.policyChannels]!;
    const outputs: Array<[word: number, length: number]> = [
      [Word.policy, area * policyChannels], [Word.pass, policyChannels], [Word.value, 3],
      [Word.score, words[Word.scoreChannels]!], [Word.ownership, area],
    ];
    const rowLength = outputs.reduce((sum, [, length]) => sum + length, 0);
    if (packed.length !== size * rowLength) throw new Error(`The GPU returned ${packed.length} values, not ${size * rowLength}`);
    let from = 0;
    for (const [word, length] of outputs) {
      // The buffer is asked for again: the memory may have grown meanwhile.
      const out = new Float32Array(memory.buffer, words[word]!, rows * length);
      for (let row = 0; row < rows; row++) {
        const start = row * rowLength + from;
        out.set(packed.subarray(start, start + length), row * length);
      }
      from += length;
    }
    ok = true;
  } catch (error) {
    console.warn('KataGo GPU batch failed:', error);
  } finally {
    clearTimeout(timer);
    Atomics.store(state, 0, ok ? STATE.done : STATE.failed);
    Atomics.notify(state, 0);
  }
  return ok;
}

/** Runs a batch on the active TensorFlow.js backend and reads it back in one transfer. */
export function tensorflowEvaluate(model: KataGoModelV8Tf): GpuEvaluate {
  return async ({ size, boardSize, spatial, global, meta }) => {
    const channels = spatial.length / (size * boardSize * boardSize);
    const packed = tf.tidy(() => {
      const out = model.forward(
        tf.tensor4d(spatial, [size, boardSize, boardSize, channels]),
        tf.tensor2d(global, [size, GLOBAL_CHANNELS]),
        meta ? tf.tensor2d(meta, [size, META_CHANNELS]) : undefined,
      );
      return tf.concat([out.policy, out.policyPass, out.value, out.scoreValue, out.ownership].map((t) => tf.reshape(t, [size, -1])), 1);
    });
    try {
      return (await packed.data()) as Float32Array;
    } finally {
      packed.dispose();
    }
  };
}
