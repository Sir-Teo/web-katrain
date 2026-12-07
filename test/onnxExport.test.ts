import fs from 'node:fs';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import * as ort from 'onnxruntime-web';

import { MODEL_PATH, hasModel } from './helpers/engineHarness';
import { GOLDEN_SIZE, expectGoldenOutputs, goldenInputs } from './helpers/kataGoGolden';
import { compareNetOutputs, selfCheckInputs, type NetOutputs } from '../src/engine/katago/backendSelfCheck';
import type { ActivationKind, ParsedBatchNorm, ParsedConv2d, ParsedMatBias, ParsedMatMul } from '../src/engine/katago/binModelParser';
import { parseKataGoModelV8 } from '../src/engine/katago/loadModelV8';
import { KataGoModelV8Tf, type ParsedKataGoModelV8 } from '../src/engine/katago/modelV8';
import { exportKataGoOnnx, type OnnxExportOptions } from '../src/engine/katago/onnxExport';

/**
 * The ONNX export (src/engine/katago/onnxExport.ts) run by ONNX Runtime's WASM
 * backend must compute what the TensorFlow.js graph computes: on the shipped
 * network, KataGo's own recorded output for the golden position and the tfjs
 * CPU outputs on 19x19, 13x13 and 9x9 batches; on a small random network, every
 * block kind and head variant the exporter writes, b6c96 has only some of.
 */

ort.env.wasm.numThreads = 1;

type Inputs = { spatial: Float32Array; global: Float32Array; meta?: Float32Array; batch: number; size: number };

async function runOnnx(session: ort.InferenceSession, { spatial, global, meta, batch, size }: Inputs): Promise<NetOutputs> {
  const feeds: Record<string, ort.Tensor> = {
    spatial: new ort.Tensor('float32', spatial, [batch, size, size, 22]),
    global: new ort.Tensor('float32', global, [batch, 19]),
  };
  if (meta) feeds.meta = new ort.Tensor('float32', meta, [batch, meta.length / batch]);
  const out = await session.run(feeds);
  const read = (name: string) => Float32Array.from(out[name]!.data as Float32Array);
  return { policy: read('policy'), pass: read('policyPass'), value: read('value'), score: read('scoreValue'), ownership: read('ownership') };
}

async function runTfjs(model: KataGoModelV8Tf, { spatial, global, meta, batch, size }: Inputs): Promise<NetOutputs> {
  const s = tf.tensor4d(spatial, [batch, size, size, 22]);
  const g = tf.tensor2d(global, [batch, 19]);
  const m = meta ? tf.tensor2d(meta, [batch, meta.length / batch]) : undefined;
  const out = model.forward(s, g, m);
  try {
    const [policy, pass, value, score, ownership] = (await Promise.all(
      [out.policy, out.policyPass, out.value, out.scoreValue, out.ownership].map((t) => t.data()),
    )) as Float32Array[];
    return { policy: policy!, pass: pass!, value: value!, score: score!, ownership: ownership! };
  } finally {
    for (const t of [s, g, m, out.policy, out.policyPass, out.value, out.scoreValue, out.ownership]) t?.dispose();
  }
}

const maxAbsDiff = (a: Float32Array, b: Float32Array) => {
  expect(b.length).toBe(a.length);
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i]! - b[i]!));
  return max;
};

/** Float32 reassociation (folded batch norms, another conv algorithm) moves logits by about 1e-5. */
function expectSameOutputs(reference: NetOutputs, candidate: NetOutputs, batch: number, area: number, logitTolerance = 2e-4): void {
  for (const key of ['policy', 'pass', 'value', 'score', 'ownership'] as const) {
    expect(maxAbsDiff(reference[key], candidate[key]), key).toBeLessThanOrEqual(logitTolerance * (key === 'score' ? 10 : 1));
  }
  const report = compareNetOutputs(reference, candidate, { batch, area });
  expect(report.finite).toBe(true);
  expect(report.policy).toBeLessThanOrEqual(1e-5);
  expect(report.value).toBeLessThanOrEqual(1e-5);
  expect(report.ownership).toBeLessThanOrEqual(1e-5);
  expect(report.score).toBeLessThanOrEqual(1e-5);
}

const createSession = (parsed: ParsedKataGoModelV8, options?: OnnxExportOptions) =>
  ort.InferenceSession.create(exportKataGoOnnx(parsed, options), { executionProviders: ['wasm'] });

describe.skipIf(!hasModel())('ONNX export of the shipped network', () => {
  const parsed = hasModel() ? parseKataGoModelV8(new Uint8Array(zlib.gunzipSync(fs.readFileSync(MODEL_PATH)))) : null;

  it('reproduces KataGo raw NN output on the golden position', async () => {
    const session = await createSession(parsed!);
    const { spatial, global } = goldenInputs();
    expectGoldenOutputs(await runOnnx(session, { spatial, global, batch: 1, size: GOLDEN_SIZE }), parsed!);
    await session.release();
  }, 60_000);

  it('matches TensorFlow.js on 19x19, 13x13 and 9x9 batches', async () => {
    await tf.setBackend('cpu');
    const session = await createSession(parsed!);
    const tfModel = new KataGoModelV8Tf(parsed!);
    try {
      for (const [size, batch] of [[19, 2], [13, 1], [9, 3]] as const) {
        const inputs = { ...selfCheckInputs(size, batch), batch, size };
        expectSameOutputs(await runTfjs(tfModel, inputs), await runOnnx(session, inputs), batch, size * size);
      }
    } finally {
      tfModel.dispose();
      await session.release();
    }
  }, 120_000);

  it('gives the same outputs with the board and batch size fixed', async () => {
    const inputs = { ...selfCheckInputs(9, 2), batch: 2, size: 9 };
    const dynamic = await createSession(parsed!);
    const fixed = await createSession(parsed!, { boardSize: 9, batchSize: 2 });
    expectSameOutputs(await runOnnx(dynamic, inputs), await runOnnx(fixed, inputs), 2, 81, 1e-5);
    await dynamic.release();
    await fixed.release();
  }, 60_000);
});

/** A deterministic generator, so a failure reproduces. */
function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * A network of a few channels with every block kind and head variant the
 * exporter writes: nested bottlenecks, Mish, a dilated convolution, the SGF
 * metadata encoder, the version-15 pass MLP, two policy channels.
 */
function randomNetwork(activation: ActivationKind): ParsedKataGoModelV8 {
  const rand = lcg(17);
  const uniform = (n: number, scale: number, offset = 0) => Float32Array.from({ length: n }, () => offset + (rand() * 2 - 1) * scale);
  const conv = (k: number, inC: number, outC: number, dilation = 1): ParsedConv2d => ({
    name: 'conv', kernelY: k, kernelX: k, inChannels: inC, outChannels: outC, dilationY: dilation, dilationX: dilation,
    weights: uniform(k * k * inC * outC, 1 / Math.sqrt(k * k * inC)),
  });
  const bn = (c: number): ParsedBatchNorm => ({ channels: c, mergedScale: uniform(c, 0.5, 1), mergedBias: uniform(c, 0.5) });
  const mm = (inC: number, outC: number): ParsedMatMul => ({ name: 'mm', inChannels: inC, outChannels: outC, weights: uniform(inC * outC, 1 / Math.sqrt(inC)) });
  const bias = (c: number): ParsedMatBias => ({ name: 'bias', channels: c, weights: uniform(c, 0.5) });
  const C = 8;
  const M = 6;
  const ordinary = (c: number, dilation = 1) => ({
    kind: 'ordinary' as const, preBN: bn(c), preActivation: activation, w1: conv(3, c, c), midBN: bn(c), midActivation: activation, w2: conv(3, c, c, dilation),
  });
  const gpool = (c: number) => ({
    kind: 'gpool' as const, preBN: bn(c), preActivation: activation, w1a: conv(3, c, 4), w1b: conv(3, c, 3), gpoolBN: bn(3),
    gpoolActivation: activation, w1r: mm(9, 4), midBN: bn(4), midActivation: activation, w2: conv(3, 4, c),
  });
  return {
    modelName: `random-${activation}`,
    modelVersion: 15,
    numInputChannels: 22,
    numInputGlobalChannels: 19,
    metaEncoderVersion: 1,
    metaEncoder: { numInputMetaChannels: 192, mul1: mm(192, 5), bias1: bias(5), act1: activation, mul2: mm(5, 5), bias2: bias(5), act2: activation, mul3: mm(5, C) },
    postProcessParams: {
      tdScoreMultiplier: 20, scoreMeanMultiplier: 20, scoreStdevMultiplier: 20, leadMultiplier: 20, varianceTimeMultiplier: 40,
      shorttermValueErrorMultiplier: 0.25, shorttermScoreErrorMultiplier: 30, outputScaleMultiplier: 1,
    },
    policyOutChannels: 2,
    scoreValueChannels: 6,
    trunk: {
      numBlocks: 3, trunkNumChannels: C, midNumChannels: C, regularNumChannels: 4, gpoolNumChannels: 3,
      conv1: conv(5, 22, C),
      ginput: mm(19, C),
      blocks: [
        ordinary(C, 2),
        gpool(C),
        {
          kind: 'nested_bottleneck', numBlocks: 2, preBN: bn(C), preActivation: activation, preConv: conv(1, C, M),
          blocks: [ordinary(M), gpool(M)], postBN: bn(M), postActivation: activation, postConv: conv(1, M, C),
        },
      ],
      tipBN: bn(C),
      tipActivation: activation,
    },
    policy: {
      p1: conv(1, C, 4), g1: conv(1, C, 3), g1BN: bn(3), g1Activation: activation, gpoolToBias: mm(9, 4), p1BN: bn(4),
      p1Activation: activation, p2: conv(1, 4, 2), passMul: mm(9, 5), passBias: bias(5), passActivation: activation, passMul2: mm(5, 2),
    },
    value: {
      v1: conv(1, C, 4), v1BN: bn(4), v1Activation: activation, v2: mm(12, 6), v2Bias: bias(6), v2Activation: activation,
      v3: mm(6, 3), v3Bias: bias(3), sv3: mm(6, 6), sv3Bias: bias(6), ownership: conv(1, 4, 1),
    },
  };
}

describe('ONNX export of every block kind', () => {
  for (const [activation, mish] of [['mish', 'exp'], ['mish', 'softplus'], ['relu', 'exp']] as const) {
    it(`matches TensorFlow.js with ${activation}${activation === 'mish' ? ` written as ${mish}` : ''}`, async () => {
      await tf.setBackend('cpu');
      const parsed = randomNetwork(activation);
      const session = await createSession(parsed, { mish });
      const tfModel = new KataGoModelV8Tf(parsed);
      try {
        for (const [size, batch] of [[9, 2], [7, 1]] as const) {
          const rand = lcg(size);
          const meta = Float32Array.from({ length: batch * 192 }, () => (rand() < 0.1 ? 1 : 0));
          const inputs = { ...selfCheckInputs(size, batch), meta, batch, size };
          expectSameOutputs(await runTfjs(tfModel, inputs), await runOnnx(session, inputs), batch, size * size);
        }
      } finally {
        tfModel.dispose();
        await session.release();
      }
    }, 60_000);
  }

  it('refuses a transformer trunk rather than export it wrong', () => {
    const parsed = randomNetwork('relu');
    const withRmsTip = { ...parsed, trunk: { ...parsed.trunk, tipBN: undefined, tipRmsNorm: { channels: 8, epsilon: 1e-6, spatial: false, cgroupSize: 0, gamma: new Float32Array(8), beta: new Float32Array(8) } } };
    expect(() => exportKataGoOnnx(withRmsTip)).toThrow(/Transformer/);
  });
});
