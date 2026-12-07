import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';

import { loadHarnessModel, runsEngineSuites } from './helpers/engineHarness';
import { GOLDEN_SIZE, expectGoldenOutputs, goldenInputs } from './helpers/kataGoGolden';

// The reference is KataGo's own recorded output for the shipped network on a
// 5x5 position; see test/helpers/kataGoGolden.ts. test/onnxExport.test.ts
// holds the ONNX export of the same network to the same numbers.

describe.skipIf(!runsEngineSuites())('KataGo golden reference', () => {
  it('reproduces KataGo raw NN output for the shipped model', async () => {
    const model = await loadHarnessModel();
    expect(model.modelVersion).toBe(8);

    const { spatial, global } = goldenInputs();
    const spatialTensor = tf.tensor4d(spatial, [1, GOLDEN_SIZE, GOLDEN_SIZE, 22]);
    const globalTensor = tf.tensor2d(global, [1, 19]);
    const out = model.forward(spatialTensor, globalTensor);
    const [policy, pass, value, score, ownership] = (await Promise.all([
      out.policy.data(),
      out.policyPass.data(),
      out.value.data(),
      out.scoreValue.data(),
      out.ownership.data(),
    ])) as Float32Array[];
    for (const t of [spatialTensor, globalTensor, out.policy, out.policyPass, out.value, out.scoreValue, out.ownership]) t.dispose();

    expectGoldenOutputs({ policy: policy!, pass: pass!, value: value!, score: score!, ownership: ownership! }, model);
  }, 300000);
});
