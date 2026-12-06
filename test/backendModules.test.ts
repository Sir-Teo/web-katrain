import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { activateBackend, loadBackendModule, releaseBackend } from '../src/engine/katago/backendModules';

const sum = async () => {
  const t = tf.conv2d(tf.ones([1, 5, 5, 3]) as tf.Tensor4D, tf.ones([3, 3, 3, 2]) as tf.Tensor4D, 1, 'same');
  const values = Array.from(await t.data());
  t.dispose();
  return values.reduce((a, b) => a + b, 0);
};

describe('loading backends on demand', () => {
  it('registers a backend only once its module is loaded', async () => {
    // Nothing in this file imports a backend statically.
    expect(tf.findBackendFactory('cpu')).toBeNull();
    expect(await activateBackend('cpu')).toBe(true);
    expect(tf.getBackend()).toBe('cpu');
    expect(loadBackendModule('cpu')).toBe(loadBackendModule('cpu'));
  });

  it('frees an idle backend and starts it afresh when it is selected again', async () => {
    const { setWasmPaths } = await loadBackendModule('wasm');
    setWasmPaths(`${path.resolve(__dirname, '../node_modules/@tensorflow/tfjs-backend-wasm/dist')}${path.sep}`);
    expect(await activateBackend('wasm')).toBe(true);
    const before = await sum();
    const firstInstance = tf.backend();

    // Releasing the active backend would pull it out from under the engine.
    releaseBackend('wasm');
    expect(tf.backend()).toBe(firstInstance);

    await activateBackend('cpu');
    releaseBackend('wasm');
    expect(tf.findBackend('wasm')).toBeNull();
    expect(tf.findBackendFactory('wasm')).not.toBeNull();

    expect(await activateBackend('wasm')).toBe(true);
    expect(tf.backend()).not.toBe(firstInstance);
    expect(await sum()).toBe(before);
  });
});
