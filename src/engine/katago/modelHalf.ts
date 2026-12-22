import type { BinaryBlock } from './binModelParser';
import { parseKataGoModelV8 } from './loadModelV8';

/**
 * Rewrites a KataGo model's large weight arrays in half precision.
 *
 * A network's download is almost entirely its convolution and matrix weights,
 * stored as float32. Half precision keeps 11 significant bits, a relative error
 * of at most 2^-11 per weight, which moves the network's outputs far less than
 * one more visit of search does -- and halves the file: the b18 network goes
 * from 98 MB to about 49 MB.
 *
 * Small arrays stay float32. Batch-norm statistics and biases are a rounding
 * error of the file's size, and batch norm divides by `sqrt(variance + eps)`,
 * where a variance near zero is exactly where half precision is least exact.
 * So is any array with a value outside half's range, which would become
 * infinite.
 *
 * The output is only readable by this app's parser (`@HALF@` is not a KataGo
 * marker). Everything else in the file -- names, shapes, activation kinds, the
 * text between arrays -- is copied byte for byte.
 */

/** Arrays shorter than this stay float32. The smallest conv in b6c96 is 96x96x1. */
export const MIN_HALF_BLOCK_LENGTH = 4096;

/** The largest finite half-precision value. */
const HALF_MAX = 65504;

const scratch = new Float32Array(1);
const scratchBits = new Uint32Array(scratch.buffer);

/** float32 -> IEEE binary16 bits, rounding to nearest, ties to even. */
export function float32ToHalfBits(value: number): number {
  scratch[0] = value;
  const x = scratchBits[0]!;
  const sign = (x >>> 16) & 0x8000;
  const exponent = (x >>> 23) & 0xff;
  let mantissa = x & 0x7fffff;

  if (exponent === 0xff) return sign | 0x7c00 | (mantissa ? 0x200 : 0); // Inf, NaN
  // Unbias from float32 (127) and rebias for half (15).
  const e = exponent - 127 + 15;
  if (e >= 0x1f) return sign | 0x7c00; // Overflow: infinity.
  if (e <= 0) {
    // Subnormal half, or zero. Shift the implicit leading 1 in, then round.
    if (e < -10) return sign;
    mantissa |= 0x800000;
    const shift = 14 - e;
    const halfMantissa = mantissa >>> shift;
    const remainder = mantissa & ((1 << shift) - 1);
    const halfway = 1 << (shift - 1);
    const rounded = remainder > halfway || (remainder === halfway && (halfMantissa & 1))
      ? halfMantissa + 1
      : halfMantissa;
    return sign | rounded;
  }
  const halfMantissa = mantissa >>> 13;
  const remainder = mantissa & 0x1fff;
  let bits = (e << 10) | halfMantissa;
  if (remainder > 0x1000 || (remainder === 0x1000 && (halfMantissa & 1))) {
    bits += 1; // May carry into the exponent, which is still correct rounding.
    if ((bits & 0x7c00) === 0x7c00) return sign | 0x7c00;
  }
  return sign | bits;
}

const encoder = new TextEncoder();
const HALF_MARKER = encoder.encode('@HALF@');

function fitsHalf(values: Float32Array): boolean {
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v) || Math.abs(v) > HALF_MAX) return false;
  }
  return true;
}

export interface HalfConversion {
  readonly data: Uint8Array;
  readonly modelName: string;
  readonly halvedArrays: number;
  readonly keptArrays: number;
}

/**
 * Convert an uncompressed KataGo `.bin` model. Already-halved arrays are kept.
 * `newName` replaces the name the file opens with, for a network whose own
 * says only what kind of network it is.
 */
export function convertKataGoModelToHalf(data: Uint8Array, newName?: string): HalfConversion {
  const blocks: BinaryBlock[] = [];
  const parsed = parseKataGoModelV8(data, (block) => blocks.push(block));

  const parts: Uint8Array[] = [];
  let cursor = 0;
  if (newName !== undefined) {
    if (!/^[\w.-]+$/.test(newName)) throw new Error(`Not a model name: ${newName}`);
    parts.push(encoder.encode(newName));
    cursor = encoder.encode(parsed.modelName).length;
  }
  let halvedArrays = 0;
  let keptArrays = 0;
  for (const block of blocks) {
    if (block.half || block.count < MIN_HALF_BLOCK_LENGTH) {
      keptArrays++;
      continue;
    }
    const floats = new Float32Array(data.buffer.slice(data.byteOffset + block.dataStart, data.byteOffset + block.dataEnd));
    if (!fitsHalf(floats)) {
      keptArrays++;
      continue;
    }
    parts.push(data.subarray(cursor, block.markerStart));
    parts.push(HALF_MARKER);
    const bits = new Uint16Array(floats.length);
    for (let i = 0; i < floats.length; i++) bits[i] = float32ToHalfBits(floats[i]!);
    parts.push(new Uint8Array(bits.buffer));
    cursor = block.dataEnd;
    halvedArrays++;
  }
  parts.push(data.subarray(cursor));

  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return { data: out, modelName: parsed.modelName, halvedArrays, keptArrays };
}

/** Align the app's downloadable half-weight networks with KataGo's file
 * format. Recover the stored values exactly. The lost bits cannot be restored. */
export function expandHalfModel(data: Uint8Array): Uint8Array {
  // The arrays are written as the parser decodes them. Their lengths are known
  // only then, but doubling can at most double the file.
  let out: Uint8Array | undefined;
  const marker = encoder.encode('@BIN@');
  let src = 0;
  let dest = 0;
  parseKataGoModelV8(data, (b, values) => {
    if (!b.half) return;
    out ??= new Uint8Array(data.length * 2);
    out.set(data.subarray(src, b.markerStart), dest);
    dest += b.markerStart - src;
    out.set(marker, dest);
    dest += marker.length;
    out.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), dest);
    dest += values.byteLength;
    src = b.dataEnd;
  });
  if (!out) return data;
  out.set(data.subarray(src), dest);
  return out.subarray(0, dest + data.length - src);
}
