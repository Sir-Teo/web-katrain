/// <reference lib="webworker" />
/**
 * The browser side of scripts/bench-runtimes.mjs: a module worker, like the
 * engine's, that runs test/helpers/runtimeBench.ts on TensorFlow.js WASM and
 * ONNX Runtime WASM at one thread count. The script bundles this file with
 * esbuild and serves it cross-origin isolated, so both runtimes can start
 * their threads.
 */
import * as tf from '@tensorflow/tfjs-core';
import { getThreadsCount, setThreadsCount, setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import * as ort from 'onnxruntime-web/wasm';
import pako from 'pako';

import { parseKataGoModelV8 } from '../../src/engine/katago/loadModelV8';
import { runRuntimeBench, type RuntimeBenchCase, type RuntimeBenchRow } from './runtimeBench';

export interface RuntimeBenchWorkerRequest {
  threads: number;
  modelUrls: string[];
  cases: RuntimeBenchCase[];
  tfjsWasmPrefix: string;
  ortWasmPrefix: string;
  budgetMs?: number;
  minRounds?: number;
  maxRounds?: number;
}

export type RuntimeBenchWorkerMessage =
  | { type: 'log'; line: string }
  | { type: 'done'; rows: RuntimeBenchRow[]; crossOriginIsolated: boolean }
  | { type: 'error'; message: string };

const post = (message: RuntimeBenchWorkerMessage) => self.postMessage(message);

self.onmessage = async ({ data }: MessageEvent<RuntimeBenchWorkerRequest>) => {
  try {
    setWasmPaths(data.tfjsWasmPrefix);
    setThreadsCount(data.threads);
    if (!(await tf.setBackend('wasm'))) throw new Error('tfjs wasm backend did not start');
    ort.env.wasm.numThreads = data.threads;
    ort.env.wasm.wasmPaths = data.ortWasmPrefix;
    const tfjsThreads = getThreadsCount();
    post({ type: 'log', line: `crossOriginIsolated ${self.crossOriginIsolated}, tfjs threads ${tfjsThreads}, ort threads ${data.threads}` });

    const rows: RuntimeBenchRow[] = [];
    for (const url of data.modelUrls) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? pako.ungzip(bytes) : bytes;
      rows.push(
        ...(await runRuntimeBench({
          ort,
          parsed: parseKataGoModelV8(raw),
          threads: data.threads,
          tfjsThreads,
          cases: data.cases,
          budgetMs: data.budgetMs,
          minRounds: data.minRounds,
          maxRounds: data.maxRounds,
          log: (line) => post({ type: 'log', line }),
        })),
      );
    }
    post({ type: 'done', rows, crossOriginIsolated: self.crossOriginIsolated });
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? `${error.message}\n${error.stack}` : String(error) });
  }
};
