/**
 * Network outputs kept by their inputs, so a position the worker has already
 * evaluated is not evaluated again.
 *
 * The key is a hash of the input planes themselves, as the network saw them
 * before any symmetry, plus the symmetry and the board size. It therefore
 * covers everything the inputs encode (stones, the moves of history, ko, komi,
 * rules, ladders, the playout-doubling advantage, the side to move) without a
 * separate list to keep in step with them. What is stored is the network's raw
 * row of outputs, so a hit goes through exactly the post-processing a fresh
 * evaluation does, under whichever policy optimism the caller asks for.
 *
 * A leaf evaluated with a random symmetry is stored under "any symmetry" and
 * answers later random requests for the same inputs in the symmetry it drew,
 * as KataGo's NN cache does. A fixed symmetry (the root's views) only matches
 * that symmetry.
 *
 * Two independent 32-bit hashes are taken: one is the map key, the other is
 * stored and compared, so a false hit needs both to collide.
 *
 * The cache belongs to one network: `nnCacheFor` hands out one cache at a
 * time and empties it when the network changes. It is bounded by bytes, and
 * the least recently used entries go first.
 */

/** The symmetry key for a request that takes whichever symmetry the cache has. */
export const ANY_SYMMETRY = 8;

/** The default bound: some twenty thousand 19x19 evaluations. */
export const NN_CACHE_MAX_BYTES = 64 * 1024 * 1024;

/** The Map slot, the entry object and the typed array's own headers, roughly. */
const ENTRY_OVERHEAD_BYTES = 200;

export type NnCacheEntry = {
  readonly check: number;
  /** The symmetry the outputs are in. */
  readonly symmetry: number;
  readonly hasOwnership: boolean;
  /** The network's outputs for this position, laid out as one row of a batch's read-back. */
  readonly row: Float32Array;
};

export type NnCacheStats = {
  hits: number;
  misses: number;
  entries: number;
  bytes: number;
  evictions: number;
};

const entryBytes = (entry: NnCacheEntry): number => entry.row.byteLength + ENTRY_OVERHEAD_BYTES;

export class NnCache {
  readonly maxBytes: number;
  private readonly entries = new Map<number, NnCacheEntry>();
  private bytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxBytes: number = NN_CACHE_MAX_BYTES) {
    this.maxBytes = Math.max(0, maxBytes);
  }

  /** The outputs for these inputs, or null; with `needOwnership`, only outputs that include it. */
  get(key: number, check: number, needOwnership: boolean): NnCacheEntry | null {
    const entry = this.entries.get(key);
    if (!entry || entry.check !== check || (needOwnership && !entry.hasOwnership)) {
      this.misses++;
      return null;
    }
    // Map order is insertion order: moving the entry to the end marks it recently used.
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits++;
    return entry;
  }

  /** Keeps `row`, which must not be written to afterwards. */
  set(key: number, check: number, symmetry: number, hasOwnership: boolean, row: Float32Array): void {
    const previous = this.entries.get(key);
    if (previous) {
      this.entries.delete(key);
      this.bytes -= entryBytes(previous);
    }
    const entry: NnCacheEntry = { check, symmetry, hasOwnership, row };
    const size = entryBytes(entry);
    if (size > this.maxBytes) return;
    this.entries.set(key, entry);
    this.bytes += size;
    while (this.bytes > this.maxBytes) {
      const oldest = this.entries.entries().next().value;
      if (!oldest) break;
      this.entries.delete(oldest[0]);
      this.bytes -= entryBytes(oldest[1]);
      this.evictions++;
    }
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }

  stats(): NnCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      entries: this.entries.size,
      bytes: this.bytes,
      evictions: this.evictions,
    };
  }
}

let current: { model: object; cache: NnCache } | null = null;

/**
 * The cache for `model`. There is one at a time: asking for another network's
 * empties the previous one, so a model change invalidates it and the memory
 * bound holds across networks.
 */
export function nnCacheFor(model: object, maxBytes: number = NN_CACHE_MAX_BYTES): NnCache {
  if (current && current.model === model && current.cache.maxBytes === maxBytes) return current.cache;
  current?.cache.clear();
  current = { model, cache: new NnCache(maxBytes) };
  return current.cache;
}

const C1 = 0xcc9e2d51;
const C2 = 0x1b873593;

const rotl = (x: number, r: number): number => (x << r) | (x >>> (32 - r));

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return h ^ (h >>> 16);
}

/**
 * Hashes input planes into `out[0]` (the map key) and `out[1]` (the check), as
 * unsigned 32-bit values. `spatial` and `global` are the planes' bits. Most
 * spatial words are zero, so only the others are mixed in, each with its index.
 */
export function hashInputs(
  spatial: Uint32Array,
  global: Uint32Array,
  symmetryKey: number,
  boardArea: number,
  out: Uint32Array
): void {
  let h0 = 0x2545f491 ^ boardArea;
  let h1 = 0x9e3779b9 ^ Math.imul(boardArea, 0x27d4eb2d);
  for (let i = 0; i < spatial.length; i++) {
    const w = spatial[i]!;
    if (w === 0) continue;
    let k = Math.imul(rotl(Math.imul(w ^ i, C1), 15), C2);
    h0 = Math.imul(rotl(h0 ^ k, 13), 5) + 0xe6546b64;
    k = Math.imul(rotl(Math.imul(w + Math.imul(i, 0x9e3779b1), 0x85ebca6b), 17), 0xc2b2ae35);
    h1 = Math.imul(rotl(h1 ^ k, 15), 0x5bd1e995) + 0x7f4a7c15;
  }
  for (let i = 0; i < global.length; i++) {
    const w = global[i]!;
    let k = Math.imul(rotl(Math.imul(w ^ (i + 0x10000), C1), 15), C2);
    h0 = Math.imul(rotl(h0 ^ k, 13), 5) + 0xe6546b64;
    k = Math.imul(rotl(Math.imul(w + Math.imul(i + 0x10000, 0x9e3779b1), 0x85ebca6b), 17), 0xc2b2ae35);
    h1 = Math.imul(rotl(h1 ^ k, 15), 0x5bd1e995) + 0x7f4a7c15;
  }
  out[0] = fmix(h0 ^ Math.imul(symmetryKey + 1, 0x632be5ab) ^ spatial.length);
  out[1] = fmix(h1 ^ Math.imul(symmetryKey + 1, 0x85297a4d) ^ global.length);
}
