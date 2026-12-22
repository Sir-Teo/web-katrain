/**
 * Where one weight array sits in a model file: from its marker to the end of
 * its data. Reported to an observer so a tool can rewrite the arrays -- to half
 * precision, say -- without its own copy of the model's layout, which only the
 * parser knows: the file gives each array's length nowhere but in the shapes
 * that precede it.
 */
export interface BinaryBlock {
  readonly markerStart: number;
  readonly dataStart: number;
  readonly dataEnd: number;
  readonly count: number;
  readonly half: boolean;
}

/** `values` is the array the parser goes on to use: read it, do not keep or change it. */
export type BinaryBlockObserver = (block: BinaryBlock, values: Float32Array) => void;

const FLOAT_MARKER = [0x40, 0x42, 0x49, 0x4e, 0x40] as const; // @BIN@
/**
 * This app's own marker: IEEE half-precision little-endian values follow. Not
 * a KataGo format -- KataGo writes `@BIN@` float32 only. Halving the large
 * convolution and matrix weights halves a network's download, and the error it
 * adds is far below what changes a search (see modelHalf.ts).
 */
const HALF_MARKER = [0x40, 0x48, 0x41, 0x4c, 0x46, 0x40] as const; // @HALF@

let halfToFloatTable: Float32Array | null = null;

/** Every half-precision bit pattern as a float32, built once on first use. */
function halfTable(): Float32Array {
  if (halfToFloatTable) return halfToFloatTable;
  const table = new Float32Array(65536);
  for (let bits = 0; bits < 65536; bits++) {
    const sign = bits & 0x8000 ? -1 : 1;
    const exponent = (bits >> 10) & 0x1f;
    const mantissa = bits & 0x3ff;
    let value: number;
    if (exponent === 0) value = mantissa * 2 ** -24;
    else if (exponent === 31) value = mantissa === 0 ? Infinity : Number.NaN;
    else value = (1 + mantissa / 1024) * 2 ** (exponent - 15);
    table[bits] = sign * value;
  }
  halfToFloatTable = table;
  return table;
}

export class KataGoBinModelParser {
  private readonly data: Uint8Array;
  private idx = 0;
  private readonly decoder = new TextDecoder('utf-8');
  private readonly observer: BinaryBlockObserver | null;

  constructor(data: Uint8Array, observer?: BinaryBlockObserver) {
    this.data = data;
    this.observer = observer ?? null;
  }

  private markerAt(marker: readonly number[]): boolean {
    if (this.idx + marker.length > this.data.length) return false;
    for (let i = 0; i < marker.length; i++) {
      if (this.data[this.idx + i] !== marker[i]) return false;
    }
    return true;
  }

  private skipWhitespace(): void {
    while (this.idx < this.data.length) {
      const b = this.data[this.idx];
      if (b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09) {
        this.idx++;
        continue;
      }
      break;
    }
  }

  readToken(): string {
    this.skipWhitespace();
    const start = this.idx;
    while (this.idx < this.data.length) {
      const b = this.data[this.idx];
      if (b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09) break;
      this.idx++;
    }
    if (this.idx <= start) {
      throw new Error('Unexpected EOF while reading token');
    }
    return this.decoder.decode(this.data.subarray(start, this.idx));
  }

  readInt(): number {
    const tok = this.readToken();
    const value = Number.parseInt(tok, 10);
    if (!Number.isFinite(value)) throw new Error(`Invalid int token: ${tok}`);
    return value;
  }

  readFloatAscii(): number {
    const tok = this.readToken();
    const value = Number(tok);
    if (!Number.isFinite(value)) throw new Error(`Invalid float token: ${tok}`);
    return value;
  }

  readBinaryFloats(count: number): Float32Array {
    this.skipWhitespace();
    const markerStart = this.idx;
    const half = this.markerAt(HALF_MARKER);
    if (!half && !this.markerAt(FLOAT_MARKER)) {
      // KataGo text exports use the same tensor shapes, one whitespace-
      // separated decimal token per weight. Bound allocation before parsing.
      const first = this.data[this.idx];
      if (first === undefined || !/[+0-9.-]/.test(String.fromCharCode(first))) throw new Error('Expected @BIN@ marker or a text weight');
      if (!Number.isSafeInteger(count) || count < 0 || count > this.data.length - this.idx) throw new Error('Invalid text tensor size');
      const values = new Float32Array(count);
      for (let i = 0; i < count; i++) values[i] = this.readFloatAscii();
      return values;
    }
    this.idx += half ? HALF_MARKER.length : FLOAT_MARKER.length;

    const dataStart = this.idx;
    const byteLen = count * (half ? 2 : 4);
    const absStart = this.data.byteOffset + this.idx;
    const absEnd = absStart + byteLen;
    if (absEnd > this.data.byteOffset + this.data.length) throw new Error('Unexpected EOF while reading binary floats');

    // slice() copies, which also aligns the view for the typed array.
    const buf = this.data.buffer.slice(absStart, absEnd);
    this.idx += byteLen;
    const dataEnd = this.idx;
    this.skipWhitespace();

    let out: Float32Array;
    if (half) {
      const bits = new Uint16Array(buf);
      const table = halfTable();
      out = new Float32Array(count);
      for (let i = 0; i < count; i++) out[i] = table[bits[i]!]!;
    } else {
      out = new Float32Array(buf);
    }
    this.observer?.({ markerStart, dataStart, dataEnd, count, half }, out);
    return out;
  }
}

export interface ParsedBatchNorm {
  readonly channels: number;
  readonly mergedScale: Float32Array;
  readonly mergedBias: Float32Array;
}

export interface ParsedConv2d {
  readonly name: string;
  readonly kernelY: number;
  readonly kernelX: number;
  readonly inChannels: number;
  readonly outChannels: number;
  readonly dilationY: number;
  readonly dilationX: number;
  readonly weights: Float32Array; // [kY,kX,inC,outC] (NHWC filter order)
}

export interface ParsedMatMul {
  readonly name: string;
  readonly inChannels: number;
  readonly outChannels: number;
  readonly weights: Float32Array; // [inC,outC]
}

export interface ParsedMatBias {
  readonly name: string;
  readonly channels: number;
  readonly weights: Float32Array; // [channels]
}

export type ActivationKind = 'identity' | 'relu' | 'mish' | 'silu';

export function parseBatchNormV8(p: KataGoBinModelParser): ParsedBatchNorm {
  p.readToken();
  const channels = p.readInt();
  const epsilon = p.readFloatAscii();
  const hasScale = p.readInt() !== 0;
  const hasBias = p.readInt() !== 0;

  const mean = p.readBinaryFloats(channels);
  const variance = p.readBinaryFloats(channels);
  const scale = hasScale ? p.readBinaryFloats(channels) : new Float32Array(channels).fill(1);
  const bias = hasBias ? p.readBinaryFloats(channels) : new Float32Array(channels).fill(0);

  const mergedScale = new Float32Array(channels);
  const mergedBias = new Float32Array(channels);
  for (let i = 0; i < channels; i++) {
    const ms = scale[i] / Math.sqrt(variance[i] + epsilon);
    mergedScale[i] = ms;
    mergedBias[i] = bias[i] - ms * mean[i];
  }

  return { channels, mergedScale, mergedBias };
}

export function parseActivationKind(p: KataGoBinModelParser, modelVersion: number): ActivationKind {
  // ActivationLayerDesc: always stores a name token. For modelVersion >= 11, stores an additional "kind" token.
  p.readToken(); // name
  if (modelVersion < 11) return 'relu';

  const kindTok = p.readToken();
  if (kindTok === 'ACTIVATION_IDENTITY') return 'identity';
  if (kindTok === 'ACTIVATION_RELU') return 'relu';
  if (kindTok === 'ACTIVATION_MISH') return 'mish';
  // Version 17's transformer nets use SiLU.
  if (kindTok === 'ACTIVATION_SILU') return 'silu';
  throw new Error(`Unsupported activation kind token: ${kindTok}`);
}

export function parseConv2d(p: KataGoBinModelParser): ParsedConv2d {
  const name = p.readToken();
  const kernelY = p.readInt();
  const kernelX = p.readInt();
  const inChannels = p.readInt();
  const outChannels = p.readInt();
  const dilationY = p.readInt();
  const dilationX = p.readInt();
  const weights = p.readBinaryFloats(kernelY * kernelX * inChannels * outChannels);
  return { name, kernelY, kernelX, inChannels, outChannels, dilationY, dilationX, weights };
}

export function parseMatMul(p: KataGoBinModelParser): ParsedMatMul {
  const name = p.readToken();
  const inChannels = p.readInt();
  const outChannels = p.readInt();
  const weights = p.readBinaryFloats(inChannels * outChannels);
  return { name, inChannels, outChannels, weights };
}

export function parseMatBias(p: KataGoBinModelParser): ParsedMatBias {
  const name = p.readToken();
  const channels = p.readInt();
  const weights = p.readBinaryFloats(channels);
  return { name, channels, weights };
}

/**
 * KataGo's model version 17 adds transformer blocks. The field order below is
 * that of the v17 .bin export (KataGo v1.17+). katago-web (MIT, Junwoo Kim;
 * see THIRD_PARTY_NOTICES.md) was the reference for it, and its outputs are
 * what the port was checked against.
 */

/** RMS norm over channels, or over the whole board and channels when `spatial`. */
export interface ParsedRmsNorm {
  readonly channels: number;
  readonly epsilon: number;
  readonly spatial: boolean;
  /** Channel groups normalized apart; 0 means one group. */
  readonly cgroupSize: number;
  readonly gamma: Float32Array;
  readonly beta: Float32Array;
}

/** The weight-only RMS norm in front of each transformer block. */
export interface ParsedTransformerNorm {
  readonly channels: number;
  readonly epsilon: number;
  readonly weights: Float32Array;
}

export interface ParsedTransformerAttention {
  readonly kind: 'transformer_attention';
  readonly numHeads: number;
  readonly numKVHeads: number;
  readonly qHeadDim: number;
  readonly vHeadDim: number;
  readonly useRope: boolean;
  readonly learnableRope: boolean;
  readonly preLN: ParsedTransformerNorm;
  readonly qProj: ParsedMatMul;
  readonly kProj: ParsedMatMul;
  readonly vProj: ParsedMatMul;
  readonly outProj: ParsedMatMul;
  /** Learnable RoPE: per KV head and pair, an (x, y) frequency. */
  readonly ropeFreqs?: Float32Array;
  /** Fixed RoPE: the base of the frequencies. */
  readonly ropeTheta?: number;
}

export interface ParsedTransformerFfn {
  readonly kind: 'transformer_ffn';
  readonly inChannels: number;
  readonly ffnChannels: number;
  readonly useSwiGLU: boolean;
  readonly preLN: ParsedTransformerNorm;
  readonly linear1: ParsedMatMul;
  readonly linearGate?: ParsedMatMul;
  readonly linear2: ParsedMatMul;
}

export function parseRmsNorm(p: KataGoBinModelParser): ParsedRmsNorm {
  p.readToken(); // name
  const channels = p.readInt();
  const epsilon = p.readFloatAscii();
  const spatial = p.readInt() !== 0;
  const cgroupSize = p.readInt();
  const gamma = p.readBinaryFloats(channels);
  const beta = p.readBinaryFloats(channels);
  return { channels, epsilon, spatial, cgroupSize, gamma, beta };
}

function parseTransformerNorm(p: KataGoBinModelParser): ParsedTransformerNorm {
  p.readToken(); // name
  const channels = p.readInt();
  const epsilon = p.readFloatAscii();
  const weights = p.readBinaryFloats(channels);
  return { channels, epsilon, weights };
}

export function parseTransformerAttention(p: KataGoBinModelParser): ParsedTransformerAttention {
  p.readToken(); // name
  const numHeads = p.readInt();
  const numKVHeads = p.readInt();
  const qHeadDim = p.readInt();
  const vHeadDim = p.readInt();
  const useRope = p.readInt() !== 0;
  const learnableRope = p.readInt() !== 0;
  const preLN = parseTransformerNorm(p);
  const qProj = parseMatMul(p);
  const kProj = parseMatMul(p);
  const vProj = parseMatMul(p);
  const outProj = parseMatMul(p);
  if (numKVHeads <= 0 || numHeads % numKVHeads !== 0) {
    throw new Error(`Attention with ${numHeads} heads cannot share ${numKVHeads} key/value heads`);
  }
  if (qProj.outChannels !== numHeads * qHeadDim || kProj.outChannels !== numKVHeads * qHeadDim || vProj.outChannels !== numKVHeads * vHeadDim) {
    throw new Error('Attention projections do not match the head sizes');
  }
  let ropeFreqs: Float32Array | undefined;
  let ropeTheta: number | undefined;
  if (useRope) {
    if (qHeadDim % 2 !== 0) throw new Error(`RoPE needs an even head size, not ${qHeadDim}`);
    p.readToken(); // name
    if (learnableRope) {
      const kvHeads = p.readInt();
      const pairs = p.readInt();
      const axes = p.readInt();
      if (kvHeads !== numKVHeads || pairs !== qHeadDim / 2 || axes !== 2) {
        throw new Error('Learnable RoPE table does not match the attention heads');
      }
      ropeFreqs = p.readBinaryFloats(kvHeads * pairs * axes);
    } else {
      ropeTheta = p.readFloatAscii();
    }
  }
  return { kind: 'transformer_attention', numHeads, numKVHeads, qHeadDim, vHeadDim, useRope, learnableRope, preLN, qProj, kProj, vProj, outProj, ropeFreqs, ropeTheta };
}

export function parseTransformerFfn(p: KataGoBinModelParser): ParsedTransformerFfn {
  p.readToken(); // name
  const inChannels = p.readInt();
  const ffnChannels = p.readInt();
  const useSwiGLU = p.readInt() !== 0;
  const preLN = parseTransformerNorm(p);
  const linear1 = parseMatMul(p);
  const linearGate = useSwiGLU ? parseMatMul(p) : undefined;
  const linear2 = parseMatMul(p);
  return { kind: 'transformer_ffn', inChannels, ffnChannels, useSwiGLU, preLN, linear1, linearGate, linear2 };
}
