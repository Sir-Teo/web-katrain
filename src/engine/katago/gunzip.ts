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

/**
 * The body of `response`, unpacked when it is gzip. The stream unpacks it as it
 * arrives, so a download ends with its network ready instead of starting to
 * unpack, and the packed copy is never held. A file the stream refuses is
 * fetched again (from cache, as a rule) for `gunzipBytes` to try.
 */
export async function readMaybeGzip(
  response: Response,
  refetch: () => Promise<Response>,
  globals: StreamGlobals = globalThis as StreamGlobals,
): Promise<Uint8Array> {
  const Stream = globals.DecompressionStream;
  if (typeof Stream !== 'function' || !response.body) {
    return maybeGunzip(new Uint8Array(await response.arrayBuffer()), globals);
  }
  const reader = response.body.getReader();
  const first = await reader.read();
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      if (first.done) controller.close();
      else controller.enqueue(first.value);
    },
    async pull(controller) {
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  if (first.done || !isGzip(first.value)) {
    return maybeGunzip(new Uint8Array(await new Response(body).arrayBuffer()), globals);
  }
  try {
    return new Uint8Array(await new Response(body.pipeThrough(new Stream('gzip'))).arrayBuffer());
  } catch {
    return maybeGunzip(new Uint8Array(await (await refetch()).arrayBuffer()), globals);
  }
}

/** `data` unpacked when it is gzip, else `data` itself. */
export async function maybeGunzip(data: Uint8Array, globals?: StreamGlobals): Promise<Uint8Array> {
  return isGzip(data) ? gunzipBytes(data, globals) : data;
}
