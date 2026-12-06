import {
  MODEL_TIERS_MANIFEST_PATH,
  parseModelTierManifest,
  type ModelTierManifest,
  type ModelTierManifestEntry,
} from '../engine/katago/modelTiers';
import { publicUrl } from './publicUrl';

/**
 * Downloads a model tier where the reader can see it happen.
 *
 * The engine worker fetches its network itself, silently, and a 49 MB fetch
 * with nothing on screen looks exactly like a hang. So the model picker fetches
 * the file first, from the page, with a progress bar, and checks it against the
 * manifest's SHA-256 before switching to it. The service worker caches the
 * response on the way through (models are cache-first there), so the worker's
 * own fetch afterwards is answered from the cache, and so is every later
 * session, offline included.
 *
 * A download that fails or does not match is evicted from every cache, so the
 * next attempt starts clean instead of being served the bad copy.
 */

export async function fetchModelTierManifest(fetcher: typeof fetch = fetch): Promise<ModelTierManifest | null> {
  try {
    const response = await fetcher(publicUrl(MODEL_TIERS_MANIFEST_PATH), { cache: 'no-cache' });
    if (!response.ok) return null;
    return parseModelTierManifest(await response.json());
  } catch {
    return null;
  }
}

export function modelTierUrl(entry: Pick<ModelTierManifestEntry, 'path'>): string {
  return publicUrl(entry.path);
}

function cacheStorage(): CacheStorage | null {
  try {
    return typeof caches === 'undefined' ? null : caches;
  } catch {
    return null;
  }
}

/** Whether a tier's file is already in this browser's caches. */
export async function isModelTierCached(entry: Pick<ModelTierManifestEntry, 'path'>): Promise<boolean> {
  const storage = cacheStorage();
  if (!storage) return false;
  try {
    return (await storage.match(modelTierUrl(entry), { ignoreVary: true })) !== undefined;
  } catch {
    return false;
  }
}

async function evictModel(url: string): Promise<void> {
  const storage = cacheStorage();
  if (!storage) return;
  try {
    const names = await storage.keys();
    await Promise.all(names.map(async (name) => (await storage.open(name)).delete(url, { ignoreVary: true })));
  } catch {
    // Best effort: a stale entry only costs the next attempt a mismatch.
  }
}

/**
 * Ask the browser not to evict this site's storage under pressure. A 49 MB
 * network is exactly what a browser clears first, and losing it offline means
 * no strong analysis until the next connection. Granted silently by most
 * browsers for an installed or frequently used site; refused harmlessly
 * otherwise.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
    if (!storage?.persist) return false;
    if (await storage.persisted?.()) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class ModelDownloadError extends Error {
  readonly kind: 'network' | 'checksum' | 'aborted';
  constructor(kind: 'network' | 'checksum' | 'aborted', message: string) {
    super(message);
    this.kind = kind;
    this.name = 'ModelDownloadError';
  }
}

export async function downloadModelTier(
  entry: ModelTierManifestEntry,
  options: {
    onProgress?: (loaded: number, total: number) => void;
    signal?: AbortSignal;
    fetcher?: typeof fetch;
    digest?: (data: Uint8Array) => Promise<ArrayBuffer>;
  } = {},
): Promise<void> {
  const url = modelTierUrl(entry);
  const fetcher = options.fetcher ?? fetch;
  const digest = options.digest ?? ((data: Uint8Array) => crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  let response: Response;
  try {
    response = await fetcher(url, { signal: options.signal });
  } catch (error) {
    if (options.signal?.aborted) throw new ModelDownloadError('aborted', 'Download canceled.');
    throw new ModelDownloadError('network', `Could not download the network: ${error instanceof Error ? error.message : String(error)}.`);
  }
  if (!response.ok) {
    throw new ModelDownloadError('network', `Could not download the network (HTTP ${response.status}).`);
  }

  // Gzip as served, or already decompressed by the browser: the first two
  // bytes say which, and with it which size and hash to hold the file to.
  let total = 0;
  let expectedSha256 = '';
  let data = new Uint8Array(0);
  let loaded = 0;
  const accept = (chunk: Uint8Array) => {
    if (loaded === 0 && total === 0) {
      const gzip = chunk.length >= 2 && chunk[0] === 0x1f && chunk[1] === 0x8b;
      total = gzip ? entry.bytes : entry.rawBytes;
      expectedSha256 = gzip ? entry.sha256 : entry.rawSha256;
      data = new Uint8Array(total);
    }
    if (loaded + chunk.length > total) {
      throw new ModelDownloadError('checksum', 'The download was larger than the network it should be.');
    }
    data.set(chunk, loaded);
    loaded += chunk.length;
    options.onProgress?.(loaded, total);
  };
  try {
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.length > 0) accept(value);
      }
    } else {
      accept(new Uint8Array(await response.arrayBuffer()));
    }
  } catch (error) {
    await evictModel(url);
    if (error instanceof ModelDownloadError) throw error;
    if (options.signal?.aborted) throw new ModelDownloadError('aborted', 'Download canceled.');
    throw new ModelDownloadError('network', `The download stopped partway: ${error instanceof Error ? error.message : String(error)}.`);
  }

  if (total === 0 || loaded !== total || toHex(await digest(data)) !== expectedSha256) {
    await evictModel(url);
    throw new ModelDownloadError('checksum', 'The downloaded network did not match its checksum. Try again.');
  }
}
