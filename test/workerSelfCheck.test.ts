import { afterEach, describe, expect, it, vi } from 'vitest';

import { hasModel } from './helpers/engineHarness';
import { fakeWebGpu } from './helpers/fakeWebGpu';
import { analyzeRequest, memoryCacheStorage, startWorker, type WorkerHarness } from './helpers/workerHarness';

/**
 * The worker's WebGPU self-check (backendSelfCheck.ts, issue #32), run against
 * a stand-in GPU: TF.js's CPU kernels under the WebGPU name, with a fault
 * that only a full-size board triggers. Real WebGPU picks its shaders by
 * tensor shape, which is how a GPU can be right at 9x9 and wrong at 19x19 --
 * and why a check on a small board proved nothing about the boards people
 * play on.
 */
describe.skipIf(!hasModel())('the WebGPU self-check in the worker', () => {
  let worker: WorkerHarness | null = null;
  afterEach(() => {
    worker?.stop();
    worker = null;
  });

  /** Every convolution over a 19x19 board twenty percent too large; smaller boards untouched. */
  const fullBoardFault = (shape: number[]) => (shape[1]! >= 19 ? 1.2 : null);

  const checks = (from = 0) => worker!.messages.slice(from).filter((msg) => msg.type === 'katago:backend_check');

  it('checks at the live board and batch, again when the board changes, and catches a fault only 19x19 shows', async () => {
    const gpu = fakeWebGpu();
    gpu.fault = fullBoardFault;
    worker = await startWorker({ caches: memoryCacheStorage(), backendModules: gpu.modules });

    worker.send(analyzeRequest({ id: 1, size: 9, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ id: 1, ok: true, backend: 'webgpu' });
    expect(checks()).toEqual([
      expect.objectContaining({ network: 'main', passed: true, cached: false, size: 9, batches: [1, 2], reference: 'wasm' }),
    ]);

    // The same board and batch: nothing to check.
    let from = worker.messages.length;
    worker.send(analyzeRequest({ id: 2, size: 9, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result', (msg) => msg.id === 2, from)).toMatchObject({ backend: 'webgpu' });
    expect(checks(from)).toEqual([]);

    // A full board runs the programs the small one never did.
    from = worker.messages.length;
    worker.send(analyzeRequest({ id: 3, size: 19, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result', (msg) => msg.id === 3, from)).toMatchObject({ ok: true, backend: 'wasm' });
    const [failed] = checks(from);
    expect(failed).toMatchObject({ passed: false, cached: false, size: 19, batches: [1, 2], reference: 'wasm' });
    expect(failed).toHaveProperty('failure', expect.stringMatching(/off by up to/));
    expect((await worker.waitFor('katago:notice', undefined, from)).message).toMatch(
      /^Model warm-up failed on webgpu \(WebGPU gave different results from WASM on a test position: .+\); switching to wasm$/,
    );
  }, 120_000);

  it('remembers a failure, and does not build the network on that GPU again', async () => {
    const caches = memoryCacheStorage();
    const gpu = fakeWebGpu();
    gpu.fault = fullBoardFault;
    worker = await startWorker({ caches, backendModules: gpu.modules });
    worker.send(analyzeRequest({ id: 1, size: 19, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'wasm' });
    expect(checks()).toEqual([expect.objectContaining({ passed: false, cached: false })]);
    worker.stop();

    // A new session on the same GPU.
    gpu.convCalls = 0;
    worker = await startWorker({ caches, backendModules: gpu.modules });
    worker.send(analyzeRequest({ id: 1, size: 19, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'wasm' });
    expect(checks()).toEqual([expect.objectContaining({ passed: false, cached: true, size: 19 })]);
    expect(checks()[0]).toHaveProperty('failure', expect.stringMatching(/off by up to/));
    expect(gpu.convCalls).toBe(0);
    expect((await worker.waitFor('katago:notice')).message).toMatch(/\(remembered from an earlier check\)/);
  }, 120_000);

  it('trusts a pass it remembers, without starting WASM for a reference', async () => {
    const caches = memoryCacheStorage();
    const gpu = fakeWebGpu();
    worker = await startWorker({ caches, backendModules: gpu.modules });
    worker.send(analyzeRequest({ id: 1, size: 9, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'webgpu' });
    expect(checks()).toEqual([expect.objectContaining({ passed: true, cached: false })]);
    expect(gpu.loaded).toContain('wasm');
    worker.stop();

    gpu.loaded = [];
    worker = await startWorker({ caches, backendModules: gpu.modules });
    worker.send(analyzeRequest({ id: 1, size: 9, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'webgpu' });
    expect(checks()).toEqual([expect.objectContaining({ passed: true, cached: true, size: 9 })]);
    expect(gpu.loaded).not.toContain('wasm');
  }, 120_000);

  it('stays on WebGPU when the weights for a new board size cannot be downloaded', async () => {
    const gpu = fakeWebGpu();
    worker = await startWorker({ caches: memoryCacheStorage(), backendModules: gpu.modules });
    worker.send(analyzeRequest({ id: 1, size: 9, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result')).toMatchObject({ ok: true, backend: 'webgpu' });

    // Checking 13x13 needs the weights again, for the WASM reference.
    vi.stubGlobal('fetch', async () => new Response('', { status: 503, statusText: 'Service Unavailable' }));
    let from = worker.messages.length;
    worker.send(analyzeRequest({ id: 2, size: 13, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result', (msg) => msg.id === 2, from)).toMatchObject({
      ok: false,
      error: 'Failed to fetch model: 503 Service Unavailable',
    });
    expect(worker.messages.slice(from).filter((msg) => msg.type === 'katago:notice')).toEqual([]);

    from = worker.messages.length;
    worker.send(analyzeRequest({ id: 3, size: 9, batchSize: 2 }));
    expect(await worker.waitFor('katago:analyze_result', (msg) => msg.id === 3, from)).toMatchObject({ ok: true, backend: 'webgpu' });
  }, 120_000);
});
