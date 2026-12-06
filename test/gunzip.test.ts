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
    // Two gzip members back to back: pako reads both, which the stream need not.
    const twice = new Uint8Array([...packed, ...packed]);
    const unpacked = await gunzipBytes(twice);
    expect(unpacked.length).toBe(original.length * 2);
    expect(unpacked.subarray(original.length)).toEqual(original);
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
