import { describe, expect, it } from 'vitest';
import {
  getKataGoWarmupFallbackBackend,
  normalizeKataGoBackendPreference,
  shouldCacheKataGoFallbackForRequest,
} from '../src/engine/katago/backendFallback';
import { hasModel } from './helpers/engineHarness';
import { fakeWebGpu } from './helpers/fakeWebGpu';
import { analyzeRequest, startWorker } from './helpers/workerHarness';

describe('KataGo backend fallback policy', () => {
  it('defaults to WebGPU while preserving explicit CPU/WASM choices', () => {
    expect(normalizeKataGoBackendPreference()).toBe('webgpu');
    expect(normalizeKataGoBackendPreference('webgpu')).toBe('webgpu');
    expect(normalizeKataGoBackendPreference('wasm')).toBe('wasm');
    expect(normalizeKataGoBackendPreference('cpu')).toBe('cpu');
  });

  it('selects the next fallback backend only for warm-up failures', () => {
    expect(getKataGoWarmupFallbackBackend({
      requestedBackend: 'webgpu',
      activeBackend: 'webgpu',
      stage: 'warmup',
    })).toBe('wasm');
    expect(getKataGoWarmupFallbackBackend({
      requestedBackend: 'webgpu',
      activeBackend: 'WebGPU',
      stage: 'warmup',
    })).toBe('wasm');
    expect(getKataGoWarmupFallbackBackend({
      requestedBackend: 'webgpu',
      activeBackend: 'wasm',
      stage: 'warmup',
    })).toBe('cpu');
    expect(getKataGoWarmupFallbackBackend({
      requestedBackend: 'wasm',
      activeBackend: 'wasm',
      stage: 'warmup',
    })).toBe('cpu');
    expect(getKataGoWarmupFallbackBackend({
      requestedBackend: 'webgpu',
      activeBackend: 'webgpu',
      stage: 'fetch',
    })).toBeNull();
    expect(getKataGoWarmupFallbackBackend({
      requestedBackend: 'cpu',
      activeBackend: 'cpu',
      stage: 'warmup',
    })).toBeNull();
  });

  it('caches a successful fallback backend under the original request', () => {
    expect(shouldCacheKataGoFallbackForRequest({
      requestedBackend: 'webgpu',
      fallbackBackend: 'wasm',
    })).toBe(true);
    expect(shouldCacheKataGoFallbackForRequest({
      requestedBackend: 'webgpu',
      fallbackBackend: 'cpu',
    })).toBe(true);
    expect(shouldCacheKataGoFallbackForRequest({
      requestedBackend: 'webgpu',
      fallbackBackend: 'webgpu',
    })).toBe(false);
    expect(shouldCacheKataGoFallbackForRequest({
      requestedBackend: 'wasm',
      fallbackBackend: 'cpu',
    })).toBe(true);
    expect(shouldCacheKataGoFallbackForRequest({
      requestedBackend: 'cpu',
      fallbackBackend: 'cpu',
    })).toBe(false);
  });

});

describe.skipIf(!hasModel())('the worker falling back when a model fails to warm up', () => {
  it('moves a WebGPU request to WASM, says why, and stays there for later WebGPU requests', async () => {
    const gpu = fakeWebGpu();
    gpu.fault = () => 'throw';
    const worker = await startWorker({ backendModules: gpu.modules });
    try {
      worker.send(analyzeRequest({ id: 1, size: 9 }));
      expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ id: 1, ok: true, backend: 'wasm' });
      expect((await worker.waitFor('katago:notice')).message).toMatch(
        /^Model warm-up failed on webgpu \(stand-in GPU fault at [\dx]+\); switching to wasm$/,
      );

      // The fallback is kept under the WebGPU request: the next one does not
      // try the GPU again.
      const webgpuLoads = gpu.loaded.filter((name) => name === 'webgpu').length;
      worker.send(analyzeRequest({ id: 2, size: 9 }));
      expect(await worker.waitFor('katago:analyze_result', (msg) => msg.id === 2)).toMatchObject({ ok: true, backend: 'wasm' });
      expect(gpu.loaded.filter((name) => name === 'webgpu').length).toBe(webgpuLoads);
    } finally {
      worker.stop();
    }
  }, 60_000);
});
