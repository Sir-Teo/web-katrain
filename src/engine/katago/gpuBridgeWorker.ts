/// <reference lib="webworker" />
/**
 * Evaluates the built-in engine's network batches on the GPU. The engine's own
 * worker starts this one and passes on requests (gpuBridge.ts); answers go
 * straight into the engine's memory.
 */
import * as tf from '@tensorflow/tfjs-core';
import { activateBackend } from './backendModules';
import { setBoardSize } from './fastBoard';
import { answerGpuRequest, gpuBatchSize, tensorflowEvaluate, type GpuEvaluate } from './gpuBridge';
import { parseKataGoModelV8 } from './loadModelV8';
import { KataGoModelV8Tf } from './modelV8';

export type GpuBridgeStart = { models: Uint8Array[]; boardSize: number; maxBatch: number };
export type GpuBridgeMessage = GpuBridgeStart | { memory: WebAssembly.Memory } | number;
export type GpuBridgeReply = { ready: true } | { unavailable: string };

const networks = new Map<boolean, GpuEvaluate>();
let memory: WebAssembly.Memory | undefined;
let maxBatch = 1;
/** Requests from before the memory they are in was handed over. */
const early: number[] = [];

async function start({ models, boardSize, maxBatch: largest }: GpuBridgeStart): Promise<void> {
  if (!(await activateBackend('webgpu'))) throw new Error('WebGPU did not start');
  await tf.ready();
  setBoardSize(boardSize);
  maxBatch = largest;
  for (const [index, bytes] of models.entries()) {
    const model = new KataGoModelV8Tf(parseKataGoModelV8(bytes));
    models[index] = new Uint8Array();
    const hasMeta = model.metaEncoderVersion > 0;
    if (networks.has(hasMeta)) throw new Error('The two networks cannot be told apart');
    const evaluate = tensorflowEvaluate(model);
    networks.set(hasMeta, evaluate);
    // Compiles the shaders, which can take longer than a search should wait.
    for (let rows = 1; ; rows *= 2) {
      const size = gpuBatchSize(rows, maxBatch);
      await evaluate({
        rows: size, size, boardSize,
        spatial: new Float32Array(size * boardSize * boardSize * 22),
        global: new Float32Array(size * 19),
        meta: hasMeta ? new Float32Array(size * 192) : null,
      });
      if (size >= maxBatch) break;
    }
  }
}

const answer = (from: WebAssembly.Memory, request: number) =>
  void answerGpuRequest(from, request, { maxBatch, evaluate: (hasMeta) => networks.get(hasMeta) });

const post = (reply: GpuBridgeReply) => self.postMessage(reply);

self.onmessage = ({ data }: MessageEvent<GpuBridgeMessage>) => {
  if (typeof data === 'number') {
    if (memory) answer(memory, data);
    else early.push(data);
  } else if ('memory' in data) {
    memory = data.memory;
    for (const request of early.splice(0)) answer(memory, request);
  } else {
    start(data).then(() => post({ ready: true }), (error: unknown) => post({ unavailable: error instanceof Error ? error.message : String(error) }));
  }
};
