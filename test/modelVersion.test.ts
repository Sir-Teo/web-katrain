import { describe, it, expect } from 'vitest';
import { parseKataGoModelV8 } from '../src/engine/katago/loadModelV8';
import {
  KataGoBinModelParser,
  parseActivationKind,
  parseRmsNorm,
  parseTransformerAttention,
  parseTransformerFfn,
} from '../src/engine/katago/binModelParser';

const encoder = new TextEncoder();

function makeMinimalModelBytes(modelVersion: number): Uint8Array {
  // Enough structure to reach past the modelVersion check for v13+ models, then fail due to EOF later.
  const modelExtras = modelVersion >= 15 ? ' 0 0 0 0 0 0 0 0' : '';
  const trunkExtras = modelVersion >= 15 ? ' 0 0 0 0 0 0' : '';
  const header = `model ${modelVersion} 22 19 20 20 20 20 40 0.25 150${modelExtras} trunk 0 0 0 0 0 0${trunkExtras} conv1 1 1 1 1 1 1 @BIN@`;
  const headerBytes = encoder.encode(header);
  const out = new Uint8Array(headerBytes.length + 4); // 1 float weight (4 bytes) after @BIN@
  out.set(headerBytes);
  return out;
}

describe('KataGo model version support', () => {
  it('accepts modelVersion 14', () => {
    const data = makeMinimalModelBytes(14);
    expect(() => parseKataGoModelV8(data)).toThrowError(/Unexpected EOF/);
  });

  it('accepts modelVersion 15', () => {
    const data = makeMinimalModelBytes(15);
    expect(() => parseKataGoModelV8(data)).toThrowError(/Unexpected EOF/);
  });

  it('accepts modelVersion 16', () => {
    const data = makeMinimalModelBytes(16);
    expect(() => parseKataGoModelV8(data)).toThrowError(/Unexpected EOF/);
  });

  it('accepts modelVersion 17, the transformer nets', () => {
    const data = makeMinimalModelBytes(17);
    expect(() => parseKataGoModelV8(data)).toThrowError(/Unexpected EOF/);
  });

  it('fails closed on unsupported scoring flags in the TypeScript evaluator', () => {
    const header = (flags: string) => encoder.encode('model 17 22 19 20 20 20 20 40 0.25 150 0 '+flags+' 0 0 0 0 0');
    expect(() => parseKataGoModelV8(header('1 0'))).toThrow('Built-in KataGo');
    expect(() => parseKataGoModelV8(header('0 1'))).toThrow('Built-in KataGo');
    expect(() => parseKataGoModelV8(header('2 0'))).toThrow('Invalid KataGo');
    expect(() => parseKataGoModelV8(header('0 2'))).toThrow('Invalid KataGo');
  });

  it('rejects modelVersion 18', () => {
    const data = makeMinimalModelBytes(18);
    expect(() => parseKataGoModelV8(data)).toThrowError(/Unsupported modelVersion 18/);
  });
});

/** A token stream in KataGo's .bin layout: text tokens, and float arrays after @BIN@. */
function binStream(parts: Array<string | number | Float32Array>): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    if (part instanceof Float32Array) {
      chunks.push(encoder.encode('@BIN@'), new Uint8Array(part.buffer.slice(0)), encoder.encode('\n'));
    } else {
      chunks.push(encoder.encode(`${part}\n`));
    }
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const floats = (n: number, start = 0) => Float32Array.from({ length: n }, (_, i) => start + i);
const matMulParts = (name: string, inC: number, outC: number) => [name, inC, outC, floats(inC * outC)];

describe('KataGo v17 transformer block layout', () => {
  it('reads an attention block with learnable RoPE in export order', () => {
    const data = binStream([
      'attn', 4, 2, 4, 3, 1, 1,
      'ln', 8, '1e-6', floats(8, 1),
      ...matMulParts('q', 8, 16),
      ...matMulParts('k', 8, 8),
      ...matMulParts('v', 8, 6),
      ...matMulParts('out', 12, 8),
      'rope', 2, 2, 2, floats(8, 100),
    ]);
    const block = parseTransformerAttention(new KataGoBinModelParser(data));
    expect(block).toMatchObject({ numHeads: 4, numKVHeads: 2, qHeadDim: 4, vHeadDim: 3, useRope: true, learnableRope: true });
    expect(block.preLN.epsilon).toBeCloseTo(1e-6);
    expect(Array.from(block.preLN.weights)).toEqual(Array.from(floats(8, 1)));
    expect([block.qProj.outChannels, block.kProj.outChannels, block.vProj.outChannels, block.outProj.inChannels]).toEqual([16, 8, 6, 12]);
    expect(Array.from(block.ropeFreqs!)).toEqual(Array.from(floats(8, 100)));
  });

  it('reads fixed RoPE as a theta', () => {
    const data = binStream(['attn', 2, 2, 4, 4, 1, 0, 'ln', 8, '1e-6', floats(8), ...matMulParts('q', 8, 8), ...matMulParts('k', 8, 8), ...matMulParts('v', 8, 8), ...matMulParts('out', 8, 8), 'rope', '10000']);
    const block = parseTransformerAttention(new KataGoBinModelParser(data));
    expect(block.ropeTheta).toBe(10000);
    expect(block.ropeFreqs).toBeUndefined();
  });

  it('refuses heads that do not share key/value heads evenly, or projections of the wrong size', () => {
    const block = (heads: number, kvHeads: number, qOut: number) =>
      binStream(['attn', heads, kvHeads, 4, 4, 0, 0, 'ln', 8, '1e-6', floats(8), ...matMulParts('q', 8, qOut), ...matMulParts('k', 8, kvHeads * 4), ...matMulParts('v', 8, kvHeads * 4), ...matMulParts('out', heads * 4, 8)]);
    expect(() => parseTransformerAttention(new KataGoBinModelParser(block(3, 2, 12)))).toThrow(/cannot share/);
    expect(() => parseTransformerAttention(new KataGoBinModelParser(block(2, 2, 12)))).toThrow(/do not match/);
  });

  it('reads a SwiGLU feed-forward block with its gate between the two linears', () => {
    const data = binStream(['ffn', 8, 5, 1, 'ln', 8, '1e-6', floats(8), ...matMulParts('l1', 8, 5), ...matMulParts('gate', 8, 5), ...matMulParts('l2', 5, 8)]);
    const block = parseTransformerFfn(new KataGoBinModelParser(data));
    expect([block.linear1.name, block.linearGate?.name, block.linear2.name]).toEqual(['l1', 'gate', 'l2']);
    expect(block.useSwiGLU).toBe(true);
  });

  it('reads the trunk tip RMS norm', () => {
    const norm = parseRmsNorm(new KataGoBinModelParser(binStream(['tip', 4, '1e-6', 1, 0, floats(4, 1), floats(4, 10)])));
    expect(norm).toMatchObject({ channels: 4, spatial: true, cgroupSize: 0 });
    expect(Array.from(norm.beta)).toEqual([10, 11, 12, 13]);
  });

  it('reads SiLU activations', () => {
    expect(parseActivationKind(new KataGoBinModelParser(binStream(['act', 'ACTIVATION_SILU'])), 17)).toBe('silu');
  });
});
