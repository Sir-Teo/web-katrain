import * as tf from '@tensorflow/tfjs-core';
import { MathBackendCPU } from '@tensorflow/tfjs-backend-cpu';

type BackendModules = typeof import('../../src/engine/katago/backendModules');
type BackendName = Parameters<BackendModules['loadBackendModule']>[0];

/**
 * A stand-in "webgpu" backend for running the worker in Node: TF.js's CPU
 * kernels under the WebGPU name, with a hook on every convolution. Real
 * WebGPU picks a shader by tensor shape, so a driver bug can corrupt one board
 * size and leave another alone; `fault` reproduces that by scaling, or
 * failing, the convolutions whose input has a given shape.
 */
export interface FakeWebGpu {
  /** Convolutions run on the stand-in since the last reset. */
  convCalls: number;
  /** For a convolution input of shape [batch, height, width, channels]: a factor to scale its output by, or 'throw'. */
  fault: ((shape: number[]) => number | 'throw' | null) | null;
  /** Backends the worker loaded or activated, in order. */
  loaded: string[];
  /** A backendModules replacement for startWorker. */
  modules: () => Promise<BackendModules>;
}

const state: FakeWebGpu = {
  convCalls: 0,
  fault: null,
  loaded: [],
  modules: async () => {
    const real = await import('../../src/engine/katago/backendModules');
    const load = ((name: BackendName) => {
      state.loaded.push(name);
      if (name === 'webgpu') {
        registerFakeWebGpu();
        return Promise.resolve({});
      }
      return real.loadBackendModule(name);
    }) as BackendModules['loadBackendModule'];
    return {
      ...real,
      loadBackendModule: load,
      activateBackend: async (name: BackendName) => {
        await load(name);
        return tf.setBackend(name);
      },
    };
  },
};

let registered = false;

function registerFakeWebGpu(): void {
  if (registered) return;
  registered = true;
  tf.registerBackend('webgpu', () => new MathBackendCPU(), 3);
  for (const config of tf.getKernelsForBackend('cpu')) {
    if (config.kernelName !== tf.Conv2D) {
      tf.registerKernel({ ...config, backendName: 'webgpu' });
      continue;
    }
    const conv = config.kernelFunc;
    tf.registerKernel({
      ...config,
      backendName: 'webgpu',
      kernelFunc: (params) => {
        state.convCalls++;
        const x = params.inputs.x as tf.TensorInfo;
        const fault = state.fault?.(x.shape) ?? null;
        if (fault === 'throw') throw new Error(`stand-in GPU fault at ${x.shape.join('x')}`);
        const out = conv(params) as tf.TensorInfo;
        if (fault !== null && fault !== 1) {
          const values = (params.backend as MathBackendCPU).data.get(out.dataId).values as Float32Array;
          for (let i = 0; i < values.length; i++) values[i]! *= fault;
        }
        return out;
      },
    });
  }
}

/** The stand-in, with its counters and fault cleared. */
export function fakeWebGpu(): FakeWebGpu {
  state.convCalls = 0;
  state.fault = null;
  state.loaded = [];
  return state;
}
