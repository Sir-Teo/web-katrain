import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { gunzipBytes, isGzip, maybeGunzip, readMaybeGzip } from '../src/engine/katago/gunzip';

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

  describe('while it downloads', () => {
    /** A response whose body arrives in chunks of `size` bytes. */
    const arriving = (data: Uint8Array, size: number) => {
      let at = 0;
      return new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          if (at >= data.length) controller.close();
          else controller.enqueue(data.slice(at, (at += size)));
        },
      }));
    };
    const never = () => Promise.reject(new Error('fetched twice'));

    it('unpacks a gzipped body, however it is cut up', async () => {
      // One byte at a time, the first chunk is too short to tell what it is.
      for (const size of [1, 2, 1000, packed.length]) {
        expect(await readMaybeGzip(arriving(packed, size), never)).toEqual(original);
      }
    });

    it('passes a body that is not gzip through', async () => {
      expect(await readMaybeGzip(arriving(original, 4096), never)).toEqual(original);
      expect(await readMaybeGzip(new Response(new Uint8Array()), never)).toHaveLength(0);
    });

    it('works without the stream', async () => {
      expect(await readMaybeGzip(arriving(packed, 1000), never, {})).toEqual(original);
    });

    it('fetches a file the stream refuses again, for pako', async () => {
      class RefusingStream extends TransformStream<Uint8Array, Uint8Array> {
        constructor() {
          super({ transform: (_chunk, controller) => controller.error(new TypeError('Junk found after end of compressed data.')) });
        }
      }
      const globals = { DecompressionStream: RefusingStream as unknown as typeof DecompressionStream };
      let fetched = 0;
      const refetch = async () => { fetched++; return arriving(packed, 1000); };
      expect(await readMaybeGzip(arriving(packed, 1000), refetch, globals)).toEqual(original);
      expect(fetched).toBe(1);
    });
  });

  it('passes an unpacked file through', async () => {
    expect(await maybeGunzip(original)).toBe(original);
    expect(await maybeGunzip(packed)).toEqual(original);
  });
});
