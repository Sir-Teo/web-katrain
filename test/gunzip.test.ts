import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { gunzipBytes, isGzip, maybeGunzip } from '../src/engine/katago/gunzip';

const original = new Uint8Array(Array.from({ length: 70_000 }, (_, i) => (i * 31 + (i >> 7)) & 0xff));
const packed = new Uint8Array(zlib.gzipSync(original));

describe('unpacking a gzipped network', () => {
  it('recognizes gzip by its magic bytes', () => {
    expect(isGzip(packed)).toBe(true);
    expect(isGzip(original)).toBe(false);
    expect(isGzip(new Uint8Array([0x1f]))).toBe(false);
  });

  it('unpacks with the native DecompressionStream', async () => {
    let used = 0;
    class CountingStream extends DecompressionStream {
      constructor(format: CompressionFormat) {
        super(format);
        used++;
      }
    }
    expect(await gunzipBytes(packed, { DecompressionStream: CountingStream })).toEqual(original);
    expect(used).toBe(1);
  });

  it('falls back to pako where the stream is missing', async () => {
    expect(await gunzipBytes(packed, {})).toEqual(original);
  });

  it('falls back to pako for a file the stream refuses', async () => {
    // As Chrome refuses anything after the gzip member.
    class RefusingStream extends TransformStream<Uint8Array, Uint8Array> {
      constructor() {
        super({ transform: (_chunk, controller) => controller.error(new TypeError('Junk found after end of compressed data.')) });
      }
    }
    const globals = { DecompressionStream: RefusingStream as unknown as typeof DecompressionStream };
    expect(await gunzipBytes(packed, globals)).toEqual(original);
  });

  it('reads a file padded with zeros after the gzip member', async () => {
    // The stream may refuse the padding or not, depending on the runtime;
    // either way the network comes out whole.
    const padded = new Uint8Array([...packed, 0, 0, 0, 0]);
    expect(await gunzipBytes(padded)).toEqual(original);
    expect(await gunzipBytes(padded, {})).toEqual(original);
  });

  it("gives an Error, not pako's bare string, for a corrupt file", async () => {
    const corrupt = packed.slice();
    corrupt.fill(0xff, 20, 60);
    await expect(gunzipBytes(corrupt, {})).rejects.toBeInstanceOf(Error);
    await expect(gunzipBytes(corrupt, {})).rejects.toThrow(/gzip file is corrupt/);
  });

  it('rejects a file that is not gzip after all', async () => {
    const broken = packed.slice(0, 40);
    await expect(gunzipBytes(broken)).rejects.toThrow();
  });

  it('passes an unpacked file through', async () => {
    expect(await maybeGunzip(original)).toBe(original);
    expect(await maybeGunzip(packed)).toEqual(original);
  });
});
