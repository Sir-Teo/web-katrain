/// <reference lib="webworker" />
/**
 * The GPU half of the benchmark: TensorFlow.js WebGPU, which the app ships,
 * against ONNX Runtime WebGPU, which it might (docs/runtime-decision.md). Both
 * run the network the app parses, on the self-check's positions, and read every
 * output back as a search does; both are held to the CPU's outputs.
 */
import * as tf from '@tensorflow/tfjs-core';
import * as ort from 'onnxruntime-web/webgpu';
import { compareNetOutputs, describeSelfCheckFailure, evaluateForSelfCheck, selfCheckInputs, type NetOutputs } from '../engine/katago/backendSelfCheck';
import { activateBackend, loadBackendModule } from '../engine/katago/backendModules';
import { readMaybeGzip } from '../engine/katago/gunzip';
import { parseKataGoModelV8 } from '../engine/katago/loadModelV8';
import { expandHalfModel } from '../engine/katago/modelHalf';
import { KataGoModelV8Tf } from '../engine/katago/modelV8';
import { exportKataGoOnnx } from '../engine/katago/onnxExport';
import type { BenchmarkRow } from './results';

export interface GpuBenchmarkRequest {
  runtime: 'tfjs-webgpu' | 'ort-webgpu';
  network: string;
  modelUrl: string;
  tfjsWasmPath: string;
  batches: number[];
  budgetMs: number;
}
export type GpuBenchmarkMessage = { row: BenchmarkRow } | { done: true } | { error: string };

const SIZE = 19;
const AREA = SIZE * SIZE;
const CHECKED = 3;
const post = (message: GpuBenchmarkMessage) => self.postMessage(message);

type Evaluate = (batch: number) => Promise<NetOutputs>;

/** The CPU's answers to the check positions. WASM runs the same network code tfjs uses on the GPU. */
async function cpuOutputs(raw: Uint8Array, wasmPath: string): Promise<NetOutputs> {
  const { setWasmPaths } = await loadBackendModule('wasm');
  setWasmPaths(wasmPath);
  if (!(await activateBackend('wasm'))) throw new Error('The WASM reference did not start.');
  const model = new KataGoModelV8Tf(parseKataGoModelV8(raw));
  try {
    return await evaluateForSelfCheck(model, { size: SIZE, batch: CHECKED });
  } finally {
    model.dispose();
  }
}

async function tfjsEvaluator(raw: Uint8Array): Promise<Evaluate> {
  if (!(await activateBackend('webgpu'))) throw new Error('TensorFlow.js could not start WebGPU.');
  await tf.ready();
  const model = new KataGoModelV8Tf(parseKataGoModelV8(raw));
  return (batch) => evaluateForSelfCheck(model, { size: SIZE, batch });
}

async function ortEvaluator(raw: Uint8Array): Promise<Evaluate> {
  ort.env.wasm.wasmPaths = new URL('./', self.location.href).href;
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(exportKataGoOnnx(parseKataGoModelV8(raw)), {
    executionProviders: ['webgpu'],
    graphOptimizationLevel: 'all',
  });
  return async (batch) => {
    const { spatial, global } = selfCheckInputs(SIZE, batch);
    const out = await session.run({
      spatial: new ort.Tensor('float32', spatial, [batch, SIZE, SIZE, 22]),
      global: new ort.Tensor('float32', global, [batch, 19]),
    });
    const read = (key: string) => Float32Array.from(out[key]!.data as Float32Array);
    const outputs = {
      policy: read('policy'), pass: read('policyPass'), value: read('value'), score: read('scoreValue'), ownership: read('ownership'),
    };
    for (const tensor of Object.values(out)) tensor.dispose();
    return outputs;
  };
}

self.onmessage = async ({ data }: MessageEvent<GpuBenchmarkRequest>) => {
  const { runtime, network } = data;
  try {
    const response = await fetch(data.modelUrl);
    if (!response.ok) throw new Error(`Could not load the network (HTTP ${response.status}).`);
    const bytes = await readMaybeGzip(response, () => fetch(data.modelUrl));
    const raw = data.modelUrl.includes('.half.bin') ? expandHalfModel(bytes) : bytes;
    const reference = await cpuOutputs(raw, data.tfjsWasmPath);

    const startedAt = performance.now();
    const evaluate = await (runtime === 'tfjs-webgpu' ? tfjsEvaluator : ortEvaluator)(raw);
    const checked = await evaluate(CHECKED);
    const startupMs = performance.now() - startedAt;
    const report = compareNetOutputs(reference, checked, { batch: CHECKED, area: AREA });
    const outputs = report.passed ? 'match' : describeSelfCheckFailure(report);

    for (const batch of data.batches) {
      // The first run of a shape compiles its shaders.
      await evaluate(batch);
      const times: number[] = [];
      const until = performance.now() + data.budgetMs;
      while (times.length < 3 || performance.now() < until) {
        const t0 = performance.now();
        await evaluate(batch);
        times.push(performance.now() - t0);
      }
      const median = times.sort((a, b) => a - b)[times.length >> 1]!;
      post({ row: { runtime, network, batch, perSecond: (batch * 1000) / median, startupMs, outputs } });
    }
    post({ done: true });
  } catch (error) {
    post({ error: error instanceof Error ? error.message : String(error) });
  }
};
