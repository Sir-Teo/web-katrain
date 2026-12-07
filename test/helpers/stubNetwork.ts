import * as tf from '@tensorflow/tfjs-core';

import type { KataGoModelV8Tf } from '../../src/engine/katago/modelV8';

/**
 * A network that answers instantly: fixed policy, value and score outputs of
 * the shapes a version-14 net (the shipped b18) returns, built without reading
 * the inputs. What a search costs with it is the search's own cost -- input
 * encoding, tensor plumbing, tree walking, backup -- with the network taken out.
 *
 * The outputs are deterministic and lightly varied so the tree is not
 * degenerate: the policy prefers some points to others, and the value is not
 * an exact draw.
 */
export function createStubNetwork(): KataGoModelV8Tf {
  const policyOutChannels = 2;
  const scoreValueChannels = 6;
  const rows = new Map<string, { policy: Float32Array; pass: Float32Array; value: Float32Array; score: Float32Array; ownership: Float32Array }>();

  const outputsFor = (batch: number, area: number) => {
    const key = `${batch}x${area}`;
    let cached = rows.get(key);
    if (!cached) {
      const policy = new Float32Array(batch * area * policyOutChannels);
      const ownership = new Float32Array(batch * area);
      for (let b = 0; b < batch; b++) {
        for (let p = 0; p < area; p++) {
          const h = (Math.imul(p + 1, 2654435761) >>> 0) / 0xffffffff;
          for (let c = 0; c < policyOutChannels; c++) policy[(b * area + p) * policyOutChannels + c] = 3 * h;
          ownership[b * area + p] = h - 0.5;
        }
      }
      const pass = new Float32Array(batch * policyOutChannels).fill(-4);
      const value = new Float32Array(batch * 3);
      const score = new Float32Array(batch * scoreValueChannels);
      for (let b = 0; b < batch; b++) {
        value.set([0.2, -0.2, -6], b * 3);
        // Score mean, stdev, lead, time left, short-term value and score errors.
        score.set([0.1, 1, 0.1, 1, 0.5, 0.5], b * scoreValueChannels);
      }
      cached = { policy, pass, value, score, ownership };
      rows.set(key, cached);
    }
    return cached;
  };

  const run = (spatial: tf.Tensor4D, includeOwnership: boolean) => {
    const [batch, height, width] = spatial.shape;
    const out = outputsFor(batch, height * width);
    return {
      policy: tf.tensor4d(out.policy, [batch, height, width, policyOutChannels]),
      policyPass: tf.tensor2d(out.pass, [batch, policyOutChannels]),
      value: tf.tensor2d(out.value, [batch, 3]),
      scoreValue: tf.tensor2d(out.score, [batch, scoreValueChannels]),
      ...(includeOwnership ? { ownership: tf.tensor4d(out.ownership, [batch, height, width, 1]) } : {}),
    };
  };

  const stub = {
    modelName: 'stub',
    modelVersion: 14,
    postProcessParams: undefined,
    policyOutChannels,
    scoreValueChannels,
    metaEncoderVersion: 0,
    forward: (spatial: tf.Tensor4D) => run(spatial, true),
    forwardPolicyValue: (spatial: tf.Tensor4D) => run(spatial, false),
    forwardValueOnly: (spatial: tf.Tensor4D) => {
      const { value, scoreValue, policy, policyPass } = run(spatial, false);
      policy.dispose();
      policyPass.dispose();
      return { value, scoreValue };
    },
    dispose: () => {},
  };
  return stub as unknown as KataGoModelV8Tf;
}
