import fs from 'node:fs';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import { getThreadsCount, setThreadsCount } from '@tensorflow/tfjs-backend-wasm';
import * as ort from 'onnxruntime-web';

import { MODEL_PATH, hasModel } from './helpers/engineHarness';
import { runRuntimeBench, type RuntimeBenchRow } from './helpers/runtimeBench';
import { parseKataGoModelV8 } from '../src/engine/katago/loadModelV8';

/**
 * TensorFlow.js WASM against ONNX Runtime WASM in Node, for the runtime
 * decision (docs/runtime-decision.md). Off by default: minutes of wall clock.
 *
 *   RUNTIME_BENCH=1 npx vitest run test/runtimeBench.test.ts --reporter=verbose
 *
 * RUNTIME_BENCH_MODELS   comma-separated .bin.gz paths (default: the bundled b6c96)
 * RUNTIME_BENCH_THREADS  WASM threads for both runtimes (default 1; tfjs has one in Node)
 * RUNTIME_BENCH_SIZES    board sizes (default 19,9)
 * RUNTIME_BENCH_BATCHES  batch sizes (default 1,8,16)
 * RUNTIME_BENCH_STATIC   1: fix the board and batch size in each exported model
 * RUNTIME_BENCH_MISH     exp (default) or softplus: how the export writes Mish
 * RUNTIME_BENCH_OUT      write the rows as JSON here
 *
 * The same comparison in Chrome, threaded: scripts/bench-runtimes.mjs.
 */
const enabled = Boolean(process.env.RUNTIME_BENCH) && hasModel();
const list = (value: string | undefined, fallback: string) => (value || fallback).split(',').map((v) => v.trim()).filter(Boolean);

describe.skipIf(!enabled)('runtime benchmark', () => {
  it('times tfjs-wasm against onnxruntime-web wasm', async () => {
    const threads = Number(process.env.RUNTIME_BENCH_THREADS ?? 1);
    setThreadsCount(threads);
    expect(await tf.setBackend('wasm')).toBe(true);
    ort.env.wasm.numThreads = threads;
    // Node's build of the tfjs WASM backend has no threads: past 1 the
    // comparison is no longer at equal threads, and the rows say so.
    const tfjsThreads = getThreadsCount();

    const sizes = list(process.env.RUNTIME_BENCH_SIZES, '19,9').map(Number);
    const batches = list(process.env.RUNTIME_BENCH_BATCHES, '1,8,16').map(Number);
    const cases = sizes.flatMap((size) => batches.map((batch) => ({ size, batch })));
    const rows: RuntimeBenchRow[] = [];
    for (const path of list(process.env.RUNTIME_BENCH_MODELS, MODEL_PATH)) {
      const parsed = parseKataGoModelV8(new Uint8Array(zlib.gunzipSync(fs.readFileSync(path))));
      rows.push(...(await runRuntimeBench({
        ort,
        parsed,
        threads,
        tfjsThreads,
        cases,
        staticShapes: process.env.RUNTIME_BENCH_STATIC === '1',
        exportOptions: { mish: process.env.RUNTIME_BENCH_MISH === 'softplus' ? 'softplus' : 'exp' },
        log: (line) => console.log(line),
      })));
    }
    if (process.env.RUNTIME_BENCH_OUT) fs.writeFileSync(process.env.RUNTIME_BENCH_OUT, `${JSON.stringify(rows, null, 2)}\n`);
    expect(rows.length).toBe(cases.length * list(process.env.RUNTIME_BENCH_MODELS, MODEL_PATH).length);
  }, 3_600_000);
});
