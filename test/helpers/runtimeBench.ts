import * as tf from '@tensorflow/tfjs-core';
import type * as Ort from 'onnxruntime-web';

import { selfCheckInputs } from '../../src/engine/katago/backendSelfCheck';
import { KataGoModelV8Tf, type ParsedKataGoModelV8 } from '../../src/engine/katago/modelV8';
import { exportKataGoOnnx, type OnnxExportOptions } from '../../src/engine/katago/onnxExport';

/**
 * TensorFlow.js against ONNX Runtime on one network, the same inputs and the
 * same thread count, shared by the Node benchmark (test/runtimeBench.test.ts)
 * and the Chrome one (scripts/bench-runtimes.mjs).
 *
 * Both sides do what a search's batch does: build the input tensors, run the
 * whole network (every head, ownership included) and read every output back
 * to a typed array. Runs alternate between the runtimes, so a neighbour that
 * loads the machine for a while slows both, and the medians are reported.
 */

export interface RuntimeBenchCase {
  readonly size: number;
  readonly batch: number;
}

export interface RuntimeBenchRow {
  readonly network: string;
  /** ONNX Runtime's WASM threads, and the threads TensorFlow.js actually started (Node's tfjs WASM has one). */
  readonly threads: number;
  readonly tfjsThreads: number;
  readonly size: number;
  readonly batch: number;
  readonly rounds: number;
  /** Median milliseconds for one batch. */
  readonly tfjsMs: number;
  readonly ortMs: number;
  /** The fastest batch of each: on a contended machine, the closest to what the runtime can do. */
  readonly tfjsMinMs: number;
  readonly ortMinMs: number;
  /** tfjsMs / ortMs: above 1, ONNX Runtime is faster. */
  readonly speedup: number;
}

export interface RuntimeBenchOptions {
  readonly ort: typeof Ort;
  readonly parsed: ParsedKataGoModelV8;
  readonly threads: number;
  /** What getThreadsCount() reports, when it differs from `threads`. */
  readonly tfjsThreads?: number;
  readonly cases: readonly RuntimeBenchCase[];
  /** Rounds per case at least, and at most. */
  readonly minRounds?: number;
  readonly maxRounds?: number;
  /** Stop adding rounds to a case once both runtimes have spent this long on it. */
  readonly budgetMs?: number;
  readonly exportOptions?: OnnxExportOptions;
  /** Export a model per case with the board and batch size fixed, instead of one with symbolic dimensions. */
  readonly staticShapes?: boolean;
  readonly log?: (line: string) => void;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** The tfjs backend must already be selected; ort.env must already carry its thread count and paths. */
export async function runRuntimeBench(options: RuntimeBenchOptions): Promise<RuntimeBenchRow[]> {
  const { ort, parsed, threads, cases } = options;
  const minRounds = options.minRounds ?? 3;
  const maxRounds = options.maxRounds ?? 15;
  const budgetMs = options.budgetMs ?? 20_000;
  const log = options.log ?? (() => {});

  const tfModel = new KataGoModelV8Tf(parsed);
  const createSession = (shape?: RuntimeBenchCase) =>
    ort.InferenceSession.create(
      exportKataGoOnnx(parsed, { ...options.exportOptions, boardSize: shape?.size, batchSize: shape?.batch }),
      { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
    );
  let session = await createSession();

  const runTfjs = async (spatial: Float32Array, global: Float32Array, batch: number, size: number) => {
    const s = tf.tensor4d(spatial, [batch, size, size, 22]);
    const g = tf.tensor2d(global, [batch, 19]);
    const out = tfModel.forward(s, g);
    try {
      await Promise.all([out.policy, out.policyPass, out.value, out.scoreValue, out.ownership].map((t) => t.data()));
    } finally {
      for (const t of [s, g, out.policy, out.policyPass, out.value, out.scoreValue, out.ownership]) t.dispose();
    }
  };
  const runOrt = async (spatial: Float32Array, global: Float32Array, batch: number, size: number) => {
    const out = await session.run({
      spatial: new ort.Tensor('float32', spatial, [batch, size, size, 22]),
      global: new ort.Tensor('float32', global, [batch, 19]),
    });
    for (const t of Object.values(out)) {
      void t.data;
      t.dispose();
    }
  };

  const rows: RuntimeBenchRow[] = [];
  try {
    for (const { size, batch } of cases) {
      if (options.staticShapes) {
        await session.release();
        session = await createSession({ size, batch });
      }
      const { spatial, global } = selfCheckInputs(size, batch);
      // The first run of a shape pays for kernel and buffer setup on both sides.
      await runTfjs(spatial, global, batch, size);
      await runOrt(spatial, global, batch, size);
      const tfjsTimes: number[] = [];
      const ortTimes: number[] = [];
      let spent = 0;
      for (let round = 0; round < maxRounds && (round < minRounds || spent < budgetMs); round++) {
        const order = round % 2 === 0 ? (['tfjs', 'ort'] as const) : (['ort', 'tfjs'] as const);
        for (const which of order) {
          const t0 = performance.now();
          if (which === 'tfjs') await runTfjs(spatial, global, batch, size);
          else await runOrt(spatial, global, batch, size);
          const ms = performance.now() - t0;
          spent += ms;
          (which === 'tfjs' ? tfjsTimes : ortTimes).push(ms);
        }
      }
      const tfjsMs = median(tfjsTimes);
      const ortMs = median(ortTimes);
      const row: RuntimeBenchRow = {
        network: parsed.modelName,
        threads,
        tfjsThreads: options.tfjsThreads ?? threads,
        size,
        batch,
        rounds: tfjsTimes.length,
        tfjsMs,
        ortMs,
        tfjsMinMs: Math.min(...tfjsTimes),
        ortMinMs: Math.min(...ortTimes),
        speedup: tfjsMs / ortMs,
      };
      rows.push(row);
      log(formatRuntimeBenchRow(row));
    }
  } finally {
    tfModel.dispose();
    await session.release();
  }
  return rows;
}

const threadLabel = (row: RuntimeBenchRow) =>
  row.tfjsThreads === row.threads ? `${row.threads} thread(s)` : `tfjs ${row.tfjsThreads} / ort ${row.threads} threads`;

export function formatRuntimeBenchRow(row: RuntimeBenchRow): string {
  const perPosition = (ms: number) => (ms / row.batch).toFixed(1);
  return [
    `${row.network} ${row.size}x${row.size} batch ${row.batch}, ${threadLabel(row)}, ${row.rounds} rounds:`,
    `tfjs ${row.tfjsMs.toFixed(1)} ms (${perPosition(row.tfjsMs)}/pos),`,
    `ort ${row.ortMs.toFixed(1)} ms (${perPosition(row.ortMs)}/pos),`,
    `x${row.speedup.toFixed(2)};`,
    `fastest tfjs ${row.tfjsMinMs.toFixed(1)} ms, ort ${row.ortMinMs.toFixed(1)} ms, x${(row.tfjsMinMs / row.ortMinMs).toFixed(2)}`,
  ].join(' ');
}
