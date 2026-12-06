import { afterEach, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { hasModel } from './helpers/engineHarness';
import { analyzeRequest, startWorker, type WorkerHarness } from './helpers/workerHarness';
import { getWebGpuUnavailableReason } from '../src/engine/katago/webgpuAvailability';

type BackendModules = typeof import('../src/engine/katago/backendModules');

/**
 * The worker loads each TensorFlow.js backend when it selects it, and falls
 * back WebGPU -> WASM -> CPU. These run the real worker module in Node, where
 * WebGPU is never available and WASM runs from the package's binaries.
 *
 * `tf.setBackend` resolves `false` when a backend fails to initialise; it does
 * not throw. The worker once awaited it bare, so a browser without a usable
 * WebGPU adapter sailed past the WebGPU branch as if it had succeeded and ended
 * up on TensorFlow.js's plain CPU backend -- roughly ten times slower than
 * WASM -- with nothing recorded about why.
 */
describe.skipIf(!hasModel())('worker backend initialisation', () => {
  let worker: WorkerHarness | null = null;
  afterEach(() => {
    worker?.stop();
    worker = null;
  });

  /** The real loader, recording which backends the worker loads. */
  const recordingLoader = (loaded: string[], override: Partial<BackendModules> = {}) => async () => {
    const real = await import('../src/engine/katago/backendModules');
    return {
      ...real,
      loadBackendModule: (name: Parameters<BackendModules['loadBackendModule']>[0]) => {
        loaded.push(name);
        return real.loadBackendModule(name);
      },
      activateBackend: (name: Parameters<BackendModules['activateBackend']>[0]) => {
        loaded.push(name);
        return real.activateBackend(name);
      },
      ...override,
    };
  };

  it('falls back from WebGPU to WASM, loading only the backends it tried', async () => {
    const loaded: string[] = [];
    worker = await startWorker({ backendModules: recordingLoader(loaded) });
    worker.send(analyzeRequest({ id: 1, size: 9 }));
    const result = await worker.waitFor('katago:analyze_result');
    expect(result).toMatchObject({ ok: true, backend: 'wasm' });
    expect(new Set(loaded)).toEqual(new Set(['webgpu', 'wasm']));
    const notice = await worker.waitFor('katago:notice');
    expect(notice.message).toMatch(/^WebGPU backend failed \(.+\); trying WASM$/);
  }, 60_000);

  it('treats a false setBackend result as a failure, and says so', async () => {
    worker = await startWorker({
      backendModules: recordingLoader([], {
        activateBackend: async (name) => {
          const real = await import('../src/engine/katago/backendModules');
          return name === 'webgpu' ? false : real.activateBackend(name);
        },
      }),
    });
    worker.send(analyzeRequest({ id: 1, size: 9 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'wasm' });
    expect((await worker.waitFor('katago:notice')).message).toBe(
      "WebGPU backend failed (tf.setBackend('webgpu') returned false); trying WASM",
    );
  }, 60_000);

  it('uses the CPU when WASM cannot start either, and records both reasons', async () => {
    // Earlier tests in this file started the real WASM backend; take it out of
    // the registry, and hand the worker a WASM module that registers nothing.
    const wasmFactory = tf.findBackendFactory('wasm') as Parameters<typeof tf.registerBackend>[1] | null;
    if (wasmFactory) tf.removeBackend('wasm');
    try {
      worker = await startWorker({
        backendModules: recordingLoader([], {
          loadBackendModule: (async (name: 'webgpu' | 'wasm' | 'cpu') => {
            const real = await import('../src/engine/katago/backendModules');
            if (name !== 'wasm') return real.loadBackendModule(name);
            return { setWasmPaths: () => {}, setThreadsCount: () => {} };
          }) as BackendModules['loadBackendModule'],
        }),
      });
      worker.send(analyzeRequest({ id: 1, size: 9 }));
      expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'cpu' });
      const notice = await worker.waitFor('katago:notice');
      expect(notice.message).toMatch(/^WebGPU backend failed \(.+\); trying WASM\. WASM backend failed \(.+\); using the CPU backend$/);
    } finally {
      if (wasmFactory) tf.registerBackend('wasm', wasmFactory, 2);
    }
  }, 120_000);

  it('asks for a WebGPU adapter before TF.js does, so no adapter is a note, not a TypeError', async () => {
    // TF.js reads `adapter.features` off a null adapter and logged the
    // TypeError as a warning on every engine start.
    const loaded: string[] = [];
    worker = await startWorker({ backendModules: recordingLoader(loaded), gpu: { requestAdapter: async () => null } });
    worker.send(analyzeRequest({ id: 1, size: 9 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'wasm' });
    expect(loaded).not.toContain('webgpu');
    expect((await worker.waitFor('katago:notice')).message).toBe('WebGPU unavailable (no WebGPU adapter is available); trying WASM');
  }, 60_000);

  it('names why WebGPU is unavailable', async () => {
    expect(await getWebGpuUnavailableReason(undefined)).toBe('this browser has no WebGPU');
    expect(await getWebGpuUnavailableReason({})).toBe('this browser has no WebGPU');
    expect(await getWebGpuUnavailableReason({ requestAdapter: async () => null })).toBe('no WebGPU adapter is available');
    expect(await getWebGpuUnavailableReason({ requestAdapter: async () => { throw new Error('GPU process crashed'); } })).toBe('GPU process crashed');
    expect(await getWebGpuUnavailableReason({ requestAdapter: async () => ({ features: new Set() }) })).toBeNull();
  });
});
