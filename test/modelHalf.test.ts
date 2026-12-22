import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';

import { MODEL_PATH, hasModel } from './helpers/engineHarness';
import { KataGoBinModelParser } from '../src/engine/katago/binModelParser';
import { parseKataGoModelV8 } from '../src/engine/katago/loadModelV8';
import { MIN_HALF_BLOCK_LENGTH, convertKataGoModelToHalf, expandHalfModel, float32ToHalfBits } from '../src/engine/katago/modelHalf';
import { KataGoModelV8Tf } from '../src/engine/katago/modelV8';
import { BOARD_AREA, setBoardSize } from '../src/engine/katago/fastBoard';

/** Decode half bits the way the app does: through the parser. */
function decodeHalf(bits: Uint16Array): Float32Array {
  const marker = new TextEncoder().encode('@HALF@');
  const data = new Uint8Array(marker.length + bits.byteLength);
  data.set(marker);
  data.set(new Uint8Array(bits.buffer, bits.byteOffset, bits.byteLength), marker.length);
  return new KataGoBinModelParser(data).readBinaryFloats(bits.length);
}

describe('half-precision encoding', () => {
  it('encodes the values whose bits are fixed by the standard', () => {
    expect(float32ToHalfBits(0)).toBe(0x0000);
    expect(float32ToHalfBits(-0)).toBe(0x8000);
    expect(float32ToHalfBits(1)).toBe(0x3c00);
    expect(float32ToHalfBits(-2)).toBe(0xc000);
    expect(float32ToHalfBits(0.5)).toBe(0x3800);
    expect(float32ToHalfBits(65504)).toBe(0x7bff);
    expect(float32ToHalfBits(2 ** -24)).toBe(0x0001); // Smallest subnormal.
    expect(float32ToHalfBits(2 ** -14)).toBe(0x0400); // Smallest normal.
    expect(float32ToHalfBits(Infinity)).toBe(0x7c00);
    expect(float32ToHalfBits(-Infinity)).toBe(0xfc00);
    expect(float32ToHalfBits(Number.NaN) & 0x7c00).toBe(0x7c00);
  });

  it('rounds to nearest, ties to even', () => {
    // 1 + 2^-11 is exactly between 1 and the next half, 1 + 2^-10.
    expect(float32ToHalfBits(1 + 2 ** -11)).toBe(0x3c00);
    expect(float32ToHalfBits(1 + 3 * 2 ** -11)).toBe(0x3c02);
    expect(float32ToHalfBits(1 + 2 ** -11 + 2 ** -20)).toBe(0x3c01);
    // Past the largest finite half, and rounding up into the next exponent.
    expect(float32ToHalfBits(65520)).toBe(0x7c00);
    expect(float32ToHalfBits(2047.9)).toBe(0x6800);
    // Below half of the smallest subnormal rounds to zero.
    expect(float32ToHalfBits(2 ** -26)).toBe(0x0000);
  });

  it('round-trips every finite half through the parser', () => {
    const bits = new Uint16Array(65536);
    for (let i = 0; i < bits.length; i++) bits[i] = i;
    const floats = decodeHalf(bits);
    for (let i = 0; i < bits.length; i++) {
      if ((i & 0x7c00) === 0x7c00 && (i & 0x3ff) !== 0) {
        expect(Number.isNaN(floats[i])).toBe(true);
        continue;
      }
      expect(float32ToHalfBits(floats[i]!)).toBe(i);
    }
  });

  it('still reads float32 arrays, and rejects anything else', () => {
    const text = new TextEncoder().encode('@BIN@');
    const data = new Uint8Array(text.length + 8);
    data.set(text);
    new DataView(data.buffer).setFloat32(text.length, 1.5, true);
    new DataView(data.buffer).setFloat32(text.length + 4, -3, true);
    expect([...new KataGoBinModelParser(data).readBinaryFloats(2)]).toEqual([1.5, -3]);
    expect(() => new KataGoBinModelParser(new TextEncoder().encode('@NOPE@abcd')).readBinaryFloats(1)).toThrow(/@BIN@/);
  });
});

describe.skipIf(!hasModel())('a half-precision network', () => {
  const raw = new Uint8Array(zlib.gunzipSync(fs.readFileSync(MODEL_PATH)));
  const converted = convertKataGoModelToHalf(raw);

  it('expands mixed blocks to upstream binary format without changing stored weights', () => {
    const expanded = expandHalfModel(converted.data);
    expect(expanded.length).toBe(raw.length);
    let blocks = 0;
    parseKataGoModelV8(expanded, b => { expect(b.half).toBe(false); blocks++; });
    expect(blocks).toBe(converted.halvedArrays + converted.keptArrays);
    expect(Buffer.from(convertKataGoModelToHalf(expanded).data).equals(converted.data)).toBe(true);
  });

  it('can give the network another name, changing nothing else', () => {
    const plain = convertKataGoModelToHalf(raw);
    const renamed = convertKataGoModelToHalf(raw, 'kata1-new.name_1');
    expect(renamed.modelName).toBe(plain.modelName);
    expect(parseKataGoModelV8(renamed.data).modelName).toBe('kata1-new.name_1');
    expect(Buffer.from(renamed.data.subarray('kata1-new.name_1'.length)).equals(Buffer.from(plain.data.subarray(plain.modelName.length)))).toBe(true);
    expect(() => convertKataGoModelToHalf(raw, 'two names')).toThrow('Not a model name');
  });

  it('is about half the size, compressed or not', () => {
    expect(converted.modelName).toBe('g170-b6c96-s175395328-d26788732');
    expect(converted.halvedArrays).toBeGreaterThan(0);
    expect(converted.data.length / raw.length).toBeLessThan(0.55);
    const gz = (bytes: Uint8Array) => zlib.gzipSync(bytes, { level: 9 }).length;
    expect(gz(converted.data) / gz(raw)).toBeLessThan(0.6);
  });

  it('keeps small arrays exact and moves large ones by at most half an ulp', () => {
    const original = parseKataGoModelV8(raw);
    const halved = parseKataGoModelV8(converted.data);
    const before: Float32Array[] = [];
    const after: Float32Array[] = [];
    // Walk both with the parser's own observer and compare array by array.
    parseKataGoModelV8(raw, (block) => before.push(new Float32Array(raw.buffer.slice(block.dataStart, block.dataEnd))));
    parseKataGoModelV8(converted.data, (block) => {
      const p = new KataGoBinModelParser(converted.data.subarray(block.markerStart, block.dataEnd));
      after.push(p.readBinaryFloats(block.count));
    });
    expect(after).toHaveLength(before.length);
    for (let i = 0; i < before.length; i++) {
      const a = before[i]!;
      const b = after[i]!;
      if (a.length < MIN_HALF_BLOCK_LENGTH) {
        expect(b).toEqual(a);
        continue;
      }
      for (let j = 0; j < a.length; j++) {
        const tolerance = Math.max(Math.abs(a[j]!) * 2 ** -11, 2 ** -25);
        expect(Math.abs(b[j]! - a[j]!)).toBeLessThanOrEqual(tolerance);
      }
    }
    // The structure the engine builds from is identical.
    expect(halved.trunk.numBlocks).toBe(original.trunk.numBlocks);
    expect(halved.trunk.trunkNumChannels).toBe(original.trunk.trunkNumChannels);
  }, 60_000);
});

/**
 * The networks the deployment converts, when a local run of
 * scripts/fetch-model-tiers.mjs has left their sources in the cache. CI has
 * not, so there these cases skip and only the bundled network is checked.
 */
const TIER_CACHE = path.resolve(__dirname, '../node_modules/.cache/web-katrain-models');
const PARITY_MODELS = [
  { name: 'b6c96 (bundled)', file: MODEL_PATH },
  { name: 'b10c128 (Balanced)', file: path.join(TIER_CACHE, 'g170e-b10c128-s1141046784-d204142634.bin.gz') },
  { name: 'b18c384nbt (Strong)', file: path.join(TIER_CACHE, 'kata1-b18c384nbt-s9996604416-d4316597426.bin.gz') },
];

describe.each(PARITY_MODELS)('half-precision $name', ({ file }) => {
  it.skipIf(!fs.existsSync(file))('gives the same evaluation to within what search could notice', async () => {
    const raw = new Uint8Array(zlib.gunzipSync(fs.readFileSync(file)));
    const converted = convertKataGoModelToHalf(raw);
    await tf.setBackend('cpu');
    await tf.ready();
    setBoardSize(19);
    const full = new KataGoModelV8Tf(parseKataGoModelV8(raw));
    const half = new KataGoModelV8Tf(parseKataGoModelV8(converted.data));
    // A middle-game-like scatter of stones, fixed so the run is repeatable.
    const spatial = new Float32Array(BOARD_AREA * 22);
    for (let p = 0; p < BOARD_AREA; p++) {
      spatial[p * 22] = 1;
      const h = Math.imul(p + 1, 2654435761) >>> 0;
      if (h % 7 === 0) spatial[p * 22 + 1] = 1;
      else if (h % 7 === 1) spatial[p * 22 + 2] = 1;
    }
    const global = new Float32Array(19);
    global[5] = -7.5 / 20;
    const run = async (model: KataGoModelV8Tf) => {
      const s = tf.tensor4d(spatial, [1, 19, 19, 22]);
      const g = tf.tensor2d(global, [1, 19]);
      const out = model.forward(s, g);
      const [policy, value, score] = await Promise.all([out.policy.data(), out.value.data(), out.scoreValue.data()]);
      for (const t of [s, g, out.policy, out.policyPass, out.value, out.scoreValue, out.ownership]) t.dispose();
      return { policy: Float32Array.from(policy), value: Float32Array.from(value), score: Float32Array.from(score) };
    };
    const a = await run(full);
    const b = await run(half);
    full.dispose();
    half.dispose();

    const softmax = (logits: Float32Array) => {
      let max = -Infinity;
      for (const v of logits) max = Math.max(max, v);
      const exp = logits.map((v) => Math.exp(v - max));
      const sum = exp.reduce((x, y) => x + y, 0);
      return exp.map((v) => v / sum);
    };
    const pa = softmax(a.policy.subarray(0, BOARD_AREA));
    const pb = softmax(b.policy.subarray(0, BOARD_AREA));
    let worst = 0;
    for (let i = 0; i < BOARD_AREA; i++) worst = Math.max(worst, Math.abs(pa[i]! - pb[i]!));
    // Policy priors move by well under a tenth of a percentage point.
    expect(worst).toBeLessThan(1e-3);
    const top = (p: Float32Array) => p.indexOf(Math.max(...p));
    expect(top(pb)).toBe(top(pa));
    // Win/loss/no-result logits, and the score head's mean.
    for (let i = 0; i < a.value.length; i++) expect(Math.abs(b.value[i]! - a.value[i]!)).toBeLessThan(5e-3);
    expect(Math.abs(b.score[0]! - a.score[0]!)).toBeLessThan(5e-2);
  }, 300_000);
});
