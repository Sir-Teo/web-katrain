/**
 * Unpacks a `.gz` network file.
 *
 * Every browser the engine runs in has `DecompressionStream('gzip')`, which
 * inflates natively and kept 46 KB of pako out of the worker chunk. pako is
 * still there, loaded on demand, for a browser without the stream and for a
 * file the stream refuses (zero padding after the gzip member, for one, which
 * pako skips). pako 2.1 does not reliably read a second gzip member: it fails
 * with "invalid distance too far back" for most encoder settings.
 */
export function isGzip(data: Uint8Array): boolean {
  // gzip magic bytes 0x1f8b
  return data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b;
}

type StreamGlobals = {
  DecompressionStream?: typeof DecompressionStream;
};

async function gunzipWithStream(data: Uint8Array, Stream: typeof DecompressionStream): Promise<Uint8Array> {
  const source = new Blob([data as BlobPart]).stream().pipeThrough(new Stream('gzip'));
  return new Uint8Array(await new Response(source).arrayBuffer());
}

export async function gunzipBytes(data: Uint8Array, globals: StreamGlobals = globalThis as StreamGlobals): Promise<Uint8Array> {
  const Stream = globals.DecompressionStream;
  if (typeof Stream === 'function') {
    try {
      return await gunzipWithStream(data, Stream);
    } catch {
      // Fall through to pako, which gives the real error if the file is bad.
    }
  }
  const { ungzip } = await import('pako');
  let out: Uint8Array | undefined;
  try {
    // pako returns nothing, rather than throwing, for a stream that stops short.
    out = ungzip(data) as Uint8Array | undefined;
  } catch (error) {
    // And it throws its message as a bare string for a corrupt one.
    throw error instanceof Error ? error : new Error(`The gzip file is corrupt: ${String(error)}`);
  }
  if (!(out instanceof Uint8Array)) throw new Error('The gzip file is truncated or corrupt');
  return out;
}

/** `data` unpacked when it is gzip, else `data` itself. */
export async function maybeGunzip(data: Uint8Array, globals?: StreamGlobals): Promise<Uint8Array> {
  return isGzip(data) ? gunzipBytes(data, globals) : data;
}
