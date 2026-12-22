/**
 * The networks this app offers by name, smallest download first.
 *
 * The strong network used to be a link to katagotraining.org, which sends no
 * CORS headers, so the browser could not load it from there at all: "Download &
 * load" failed for everyone, and the only way to use it was to download the
 * file by hand and upload it each session. The deployment now fetches the
 * larger networks at build time, rewrites their big weight arrays in half
 * precision (modelHalf.ts) and serves them from this site, listed with their
 * sizes and checksums in `model-tiers.json`.
 *
 * `relativeCost` is how many times slower than the bundled b6c96 a network
 * evaluates a position, as measured in Chromium on threaded WASM (4 cores):
 * b6c96 74 evaluations a second, b10c128 28, b18c384nbt 1.8. Counting
 * multiply-accumulates alone said 3 and 27; the larger networks lose more to
 * memory traffic than that. It is what turns one measured speed into an
 * estimate for the others. A GPU narrows the gaps, so there the estimate for
 * the larger networks is the pessimistic one. Compact's is Strong's times
 * 4.1, their ratio on TensorFlow.js WASM (docs/engine.md, "Transformer nets"),
 * because the speeds it scales are only ever measured on TensorFlow.js. Built-in
 * KataGo runs it at about three quarters of Strong's speed.
 */

export type ModelTierId = 'quick' | 'balanced' | 'compact' | 'strong';

interface ModelTierSource {
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly license: 'kata1' | 'cc0';
  /**
   * The name inside the file, when it is not `modelName`. Transformer networks
   * carry only their architecture there, which names no one network, so the
   * build writes `modelName` in its place.
   */
  readonly nameInFile?: string;
}

interface ModelTier {
  readonly id: ModelTierId;
  readonly label: string;
  readonly summary: string;
  readonly modelName: string;
  /**
   * Served path of the network shipped in the repository. The others are
   * named by the build after their content (see `modelTierPath`).
   */
  readonly bundledPath?: string;
  readonly relativeCost: number;
  /** For display before the manifest arrives, and for the bundled network. */
  readonly approxBytes: number;
  /** Absent for the network shipped in the repository. */
  readonly source?: ModelTierSource;
}

export const MODEL_TIERS: readonly ModelTier[] = [
  {
    id: 'quick',
    label: 'Quick',
    summary: 'Bundled and always offline. Weakest, but fast on any device.',
    modelName: 'g170-b6c96-s175395328-d26788732',
    bundledPath: 'models/katago-small.bin.gz',
    relativeCost: 1,
    approxBytes: 3_827_339,
  },
  {
    id: 'balanced',
    label: 'Balanced',
    summary: 'A 10-block network: much stronger, under three times the work.',
    modelName: 'g170-b10c128-s1141046784-d204142634',
    relativeCost: 2.6,
    approxBytes: 5_600_000,
    source: {
      url: 'https://katagoarchive.org/g170/neuralnets/g170e-b10c128-s1141046784-d204142634.bin.gz',
      sha256: '1a8e05a4ea3fca20dab79410cbb566c760767fcdd2fa0b701cfe259a84cc8b04',
      bytes: 11_138_361,
      license: 'cc0',
    },
  },
  {
    id: 'compact',
    label: 'Compact',
    summary: 'A transformer network that reviews about as well as Strong, with a smaller download and less memory, but slower without a GPU.',
    modelName: 'kata1-tf2-b10c384-s2941M-d5872M',
    relativeCost: 172,
    approxBytes: 19_150_000,
    source: {
      url: 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-tf2-b10c384-s2941M-d5872M.bin.gz',
      sha256: '8015d49bdf45854c94e5f9e22b2b70e8738d3e56a6edca730e5b82509998a5b5',
      bytes: 38_245_507,
      license: 'kata1',
      nameInFile: 'b10c384h6nbttflrs',
    },
  },
  {
    id: 'strong',
    label: 'Strong',
    summary: 'KataGo’s b18 network: near top strength. Wants a GPU or patience.',
    modelName: 'kata1-b18c384nbt-s9996604416-d4316597426',
    relativeCost: 42,
    approxBytes: 49_000_000,
    source: {
      url: 'https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz',
      sha256: '9d7a6afed8ff5b74894727e156f04f0cd36060a24824892008fbb6e0cba51f1d',
      bytes: 97_898_094,
      license: 'kata1',
    },
  },
];

/**
 * Outside `models/` on purpose: the service worker answers `models/` from its
 * cache first, which suits files that never change under one name and would
 * pin a manifest to the first deployment a reader saw.
 */
export const MODEL_TIERS_MANIFEST_PATH = 'model-tiers.json';

/**
 * Where the build puts a converted network: named after its content, so a
 * cached copy can never disagree with the manifest that names it. A redeploy
 * that changes the file changes the name, and the old one is simply unused.
 */
export function modelTierPath(tier: ModelTier, sha256: string): string {
  return `models/${tier.modelName}.${sha256.slice(0, 12)}.half.bin.gz`;
}

export interface ModelTierManifestEntry {
  readonly id: ModelTierId;
  readonly path: string;
  /** The file as served: gzip. */
  readonly bytes: number;
  readonly sha256: string;
  /**
   * The same file decompressed. Some servers send `.gz` files with
   * `Content-Encoding: gzip` (vite preview does), and the browser then hands
   * over the decompressed bytes; the engine reads either, so the check must too.
   */
  readonly rawBytes: number;
  readonly rawSha256: string;
}

export interface ModelTierManifest {
  readonly version: 1;
  readonly tiers: readonly ModelTierManifestEntry[];
}

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const isSha256 = (value: unknown): value is string => typeof value === 'string' && SHA256_PATTERN.test(value);
const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Validate a fetched manifest. Anything malformed is dropped, not trusted. */
export function parseModelTierManifest(value: unknown): ModelTierManifest | null {
  if (!value || typeof value !== 'object') return null;
  const { version, tiers } = value as { version?: unknown; tiers?: unknown };
  if (version !== 1 || !Array.isArray(tiers)) return null;
  const entries: ModelTierManifestEntry[] = [];
  for (const entry of tiers) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, path, bytes, sha256, rawBytes, rawSha256 } = entry as Record<string, unknown>;
    const tier = MODEL_TIERS.find((t) => t.id === id);
    if (!tier?.source) continue;
    if (!isPositiveInteger(bytes) || !isPositiveInteger(rawBytes)) continue;
    if (!isSha256(sha256) || !isSha256(rawSha256)) continue;
    // The path is derived, never taken from the file: a manifest can only
    // point at this site's own models directory.
    if (path !== modelTierPath(tier, sha256)) continue;
    if (entries.some((e) => e.id === tier.id)) continue;
    entries.push({ id: tier.id, path, bytes, sha256, rawBytes, rawSha256 });
  }
  return { version: 1, tiers: entries };
}

export function modelTierById(id: ModelTierId): ModelTier {
  return MODEL_TIERS.find((tier) => tier.id === id)!;
}

/** Which tier a model URL or loaded model name is, if any. */
export function modelTierFor(modelUrl?: string | null, modelName?: string | null): ModelTier | null {
  for (const tier of MODEL_TIERS) {
    if (modelName && modelName === tier.modelName) return tier;
    if (!modelUrl) continue;
    const pathname = (() => {
      try {
        return new URL(modelUrl, 'https://web-katrain.invalid/').pathname;
      } catch {
        return modelUrl;
      }
    })();
    const file = pathname.split('/').pop() ?? '';
    if (tier.bundledPath && pathname.endsWith(`/${tier.bundledPath}`)) return tier;
    if (file.startsWith(`${tier.modelName}.`) && file.endsWith('.half.bin.gz')) return tier;
  }
  return null;
}

/**
 * Visits a second the search is expected to reach with `tier`, from a speed
 * measured on another tier. Search overhead is ignored, which flatters the
 * small networks slightly; the network dominates for every tier but Quick.
 */
export function estimateTierVisitsPerSecond(
  measured: { tier: ModelTierId; visitsPerSecond: number },
  tier: ModelTierId,
): number {
  const from = modelTierById(measured.tier);
  const to = modelTierById(tier);
  return measured.visitsPerSecond * (from.relativeCost / to.relativeCost);
}

/**
 * Speed at which a tier is pleasant for review: a 200-visit look at a position
 * in about two seconds. Below it, the stronger network's better judgement is
 * outweighed by having to wait for it.
 */
export const COMFORTABLE_VISITS_PER_SECOND = 100;

/** The strongest available tier this device can run comfortably. */
export function recommendModelTier(
  measured: { tier: ModelTierId; visitsPerSecond: number } | null,
  available: ReadonlySet<ModelTierId>,
): ModelTierId {
  if (!measured || !(measured.visitsPerSecond > 0)) return 'quick';
  let best: ModelTierId = 'quick';
  for (const tier of MODEL_TIERS) {
    if (tier.id !== 'quick' && !available.has(tier.id)) continue;
    if (estimateTierVisitsPerSecond(measured, tier.id) >= COMFORTABLE_VISITS_PER_SECOND) best = tier.id;
  }
  return best;
}
