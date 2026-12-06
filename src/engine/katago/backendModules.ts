import * as tf from '@tensorflow/tfjs-core';

/**
 * The three TensorFlow.js backends the engine can run on, each loaded only
 * when it is first selected.
 *
 * The worker used to import all three up front: WebGPU (282 KB), WASM (137 KB)
 * and CPU (117 KB) of an 839 KB chunk, when any one session uses one -- two
 * when WebGPU is checked against WASM, three only when both fail. Each is now
 * its own chunk, fetched by the dynamic import below the first time it is
 * needed. Importing a backend registers it with tfjs-core, so a backend's
 * module must be loaded before `tf.setBackend` can select it; activateBackend
 * does both. The fallback order (WebGPU, then WASM, then CPU) is the worker's,
 * unchanged.
 */
export type EngineBackendName = 'webgpu' | 'wasm' | 'cpu';

type WasmBackendModule = typeof import('@tensorflow/tfjs-backend-wasm');

const importers: Record<EngineBackendName, () => Promise<unknown>> = {
  webgpu: () => import('@tensorflow/tfjs-backend-webgpu'),
  wasm: () => import('@tensorflow/tfjs-backend-wasm'),
  cpu: () => import('@tensorflow/tfjs-backend-cpu'),
};

const loading = new Map<EngineBackendName, Promise<unknown>>();

/** Loads (once) the module that registers `name`. A failed load can be retried. */
export function loadBackendModule(name: 'wasm'): Promise<WasmBackendModule>;
export function loadBackendModule(name: EngineBackendName): Promise<unknown>;
export function loadBackendModule(name: EngineBackendName): Promise<unknown> {
  let pending = loading.get(name);
  if (!pending) {
    pending = importers[name]();
    loading.set(name, pending);
    // Offline with the chunk uncached, say: let the next attempt fetch again.
    pending.catch(() => {
      if (loading.get(name) === pending) loading.delete(name);
    });
  }
  return pending;
}

/**
 * Loads `name` and makes it the active backend. Like `tf.setBackend`, resolves
 * false when the backend fails to start; a module that fails to load rejects.
 */
export async function activateBackend(name: EngineBackendName): Promise<boolean> {
  await loadBackendModule(name);
  return tf.setBackend(name);
}

/**
 * Frees a backend that is not the active one, keeping it selectable.
 *
 * The WebGPU self-check builds its reference network on WASM, and a WASM
 * instance never returns memory it has grown into: left alone, a WebGPU
 * session would carry an idle copy of the network's weights (about 100 MB
 * for the 18-block net) in the WASM heap for as long as the worker lived.
 * Removing the backend drops that instance; registering its factory again
 * means a later fallback to it starts a fresh one.
 */
export function releaseBackend(name: EngineBackendName): void {
  const engine = tf.engine() as unknown as {
    backendName: string | null;
    registryFactory: Record<string, { priority?: number } | undefined>;
  };
  if (engine.backendName === name) return;
  const factory = tf.findBackendFactory(name);
  if (!factory) return;
  const priority = engine.registryFactory[name]?.priority ?? 1;
  tf.removeBackend(name);
  tf.registerBackend(name, factory, priority);
}
