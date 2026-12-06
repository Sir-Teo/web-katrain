import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getWebGpuUnavailableReason } from '../src/engine/katago/webgpuAvailability';

/**
 * `tf.setBackend` resolves `false` when a backend fails to initialise; it does
 * not throw. The worker awaited it bare, so a browser without a usable WebGPU
 * adapter sailed past the WebGPU branch as if it had succeeded and ended up on
 * TensorFlow.js's plain CPU backend -- roughly ten times slower than WASM --
 * with nothing recorded about why. Headless Chrome reproduced it exactly.
 */
describe('worker backend initialisation', () => {
  const source = readFileSync('src/engine/katago/worker.ts', 'utf8');

  it('treats a false setBackend result as a failure for every accelerated backend', () => {
    expect(source).toContain("if (!(await tf.setBackend('webgpu'))) throw new Error");
    expect(source).toContain("if (!(await tf.setBackend('wasm'))) throw new Error");
    expect(source).not.toMatch(/^\s*await tf\.setBackend\('(webgpu|wasm)'\);/m);
  });

  it('records why it fell back and posts the reason as a notice', () => {
    expect(source).toContain('WebGPU backend failed (');
    expect(source).toContain('WASM backend failed (');
    expect(source).toContain('Model warm-up failed on ');
    expect(source).toContain("post({ type: 'katago:notice', level: 'warn', message: backendNote });");
  });

  it('asks for a WebGPU adapter before TF.js does, so no adapter is a note, not a TypeError', async () => {
    // TF.js reads `adapter.features` off a null adapter and logs the TypeError
    // as a warning on every engine start.
    expect(source).toContain('const unavailable = await getWebGpuUnavailableReason(');
    expect(source.indexOf('getWebGpuUnavailableReason(')).toBeLessThan(source.indexOf("tf.setBackend('webgpu')"));
    expect(source).toContain('WebGPU unavailable (${unavailable}); trying WASM');

    expect(await getWebGpuUnavailableReason(undefined)).toBe('this browser has no WebGPU');
    expect(await getWebGpuUnavailableReason({})).toBe('this browser has no WebGPU');
    expect(await getWebGpuUnavailableReason({ requestAdapter: async () => null })).toBe('no WebGPU adapter is available');
    expect(await getWebGpuUnavailableReason({ requestAdapter: async () => { throw new Error('GPU process crashed'); } })).toBe('GPU process crashed');
    expect(await getWebGpuUnavailableReason({ requestAdapter: async () => ({ features: new Set() }) })).toBeNull();
  });
});
