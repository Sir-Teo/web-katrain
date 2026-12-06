import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { activateBackend, loadBackendModule } from '../src/engine/katago/backendModules';

describe('loading backends on demand', () => {
  it('registers a backend only once its module is loaded', async () => {
    // Nothing in this file imports a backend statically.
    expect(tf.findBackendFactory('cpu')).toBeNull();
    expect(await activateBackend('cpu')).toBe(true);
    expect(tf.getBackend()).toBe('cpu');
    expect(loadBackendModule('cpu')).toBe(loadBackendModule('cpu'));
  });
});
