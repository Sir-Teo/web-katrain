type GpuLike = { requestAdapter?: (options?: object) => Promise<unknown> };

/**
 * Why WebGPU cannot start here, or null when an adapter is on offer.
 *
 * TF.js's WebGPU factory asks for an adapter and reads `adapter.features`
 * without checking it: with `navigator.gpu` present and no adapter (headless
 * Chrome, a blocklisted driver, a phone's WebView) it throws "Cannot read
 * properties of null (reading 'features')", and `tf.setBackend` logs that as
 * a warning on every engine start, ahead of the WASM fallback that was going
 * to happen anyway. Asking first keeps that out of the console and gives the
 * fallback note a reason a person can read.
 */
export async function getWebGpuUnavailableReason(gpu: GpuLike | null | undefined): Promise<string | null> {
  if (!gpu || typeof gpu.requestAdapter !== 'function') return 'this browser has no WebGPU';
  try {
    const adapter = await gpu.requestAdapter();
    return adapter ? null : 'no WebGPU adapter is available';
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
