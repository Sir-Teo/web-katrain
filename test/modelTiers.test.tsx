import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMFORTABLE_VISITS_PER_SECOND,
  MODEL_TIERS,
  estimateTierVisitsPerSecond,
  modelTierById,
  modelTierFor,
  modelTierPath,
  parseModelTierManifest,
  recommendModelTier,
} from '../src/engine/katago/modelTiers';
import { ENGINE_SPEED_STORAGE_KEY, readEngineSpeed, recordEngineSpeed } from '../src/utils/engineSpeed';
import { ModelDownloadError, downloadModelTier } from '../src/utils/modelTierDownload';
import { ModelTierPickerView, type ModelTierPickerViewProps } from '../src/components/ModelTierPicker';

const SHA = 'a'.repeat(64);
const RAW_SHA = 'c'.repeat(64);
const strong = modelTierById('strong');
const balanced = modelTierById('balanced');

describe('model tiers', () => {
  it('runs from the bundled network to the strong one, smallest download first', () => {
    expect(MODEL_TIERS.map((tier) => tier.id)).toEqual(['quick', 'balanced', 'compact', 'strong']);
    const sizes = MODEL_TIERS.map((tier) => tier.approxBytes);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    // Slower than Strong, so it is the pick only where Strong is not served.
    expect(modelTierById('compact').relativeCost).toBeGreaterThan(strong.relativeCost);
    const fast = { tier: 'quick' as const, visitsPerSecond: 1e6 };
    expect(recommendModelTier(fast, new Set(['balanced', 'compact', 'strong'] as const))).toBe('strong');
    expect(recommendModelTier(fast, new Set(['balanced', 'compact'] as const))).toBe('compact');
    expect(modelTierById('quick').source).toBeUndefined();
    for (const tier of [balanced, strong]) expect(tier.source?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('names converted networks after their content', () => {
    expect(modelTierPath(strong, SHA)).toBe(`models/${strong.modelName}.aaaaaaaaaaaa.half.bin.gz`);
  });

  it('recognizes a tier by its served file or the name the worker reports', () => {
    expect(modelTierFor('https://example.test/web-katrain/models/katago-small.bin.gz')?.id).toBe('quick');
    expect(modelTierFor(`https://example.test/${modelTierPath(strong, SHA)}`)?.id).toBe('strong');
    expect(modelTierFor(null, balanced.modelName)?.id).toBe('balanced');
    expect(modelTierFor('https://example.test/models/custom.bin.gz', 'custom')).toBeNull();
  });
});

describe('the tier manifest', () => {
  it('accepts entries at their content-addressed paths', () => {
    const manifest = parseModelTierManifest({
      version: 1,
      tiers: [{ id: 'strong', path: modelTierPath(strong, SHA), bytes: 48_960_480, sha256: SHA, rawBytes: 52_980_767, rawSha256: RAW_SHA }],
    });
    expect(manifest?.tiers).toEqual([
      { id: 'strong', path: modelTierPath(strong, SHA), bytes: 48_960_480, sha256: SHA, rawBytes: 52_980_767, rawSha256: RAW_SHA },
    ]);
  });

  it('drops anything that could point elsewhere or lie about itself', () => {
    const manifest = parseModelTierManifest({
      version: 1,
      tiers: [
        { id: 'strong', path: 'https://evil.example/strong.bin.gz', bytes: 1, sha256: SHA, rawBytes: 1, rawSha256: RAW_SHA },
        { id: 'strong', path: '../../strong.bin.gz', bytes: 1, sha256: SHA, rawBytes: 1, rawSha256: RAW_SHA },
        { id: 'strong', path: modelTierPath(strong, 'b'.repeat(64)), bytes: 1, sha256: SHA, rawBytes: 1, rawSha256: RAW_SHA },
        { id: 'balanced', path: modelTierPath(balanced, SHA), bytes: -5, sha256: SHA, rawBytes: 1, rawSha256: RAW_SHA },
        { id: 'balanced', path: modelTierPath(balanced, SHA), bytes: 5, sha256: 'not-a-hash', rawBytes: 1, rawSha256: RAW_SHA },
        { id: 'balanced', path: modelTierPath(balanced, SHA), bytes: 5, sha256: SHA },
        { id: 'quick', path: 'models/katago-small.bin.gz', bytes: 5, sha256: SHA, rawBytes: 1, rawSha256: RAW_SHA },
        { id: 'enormous', path: 'models/x', bytes: 5, sha256: SHA, rawBytes: 1, rawSha256: RAW_SHA },
        null,
      ],
    });
    expect(manifest?.tiers).toEqual([]);
    expect(parseModelTierManifest({ version: 2, tiers: [] })).toBeNull();
    expect(parseModelTierManifest('nonsense')).toBeNull();
  });
});

describe('the device recommendation', () => {
  const all = new Set(['balanced', 'strong'] as const);

  it('scales one measured speed to the other tiers by their work', () => {
    const cost = strong.relativeCost;
    expect(estimateTierVisitsPerSecond({ tier: 'quick', visitsPerSecond: 10 * cost }, 'strong')).toBeCloseTo(10);
    expect(estimateTierVisitsPerSecond({ tier: 'strong', visitsPerSecond: 10 }, 'quick')).toBeCloseTo(10 * cost);
  });

  it('recommends the strongest tier that stays comfortable', () => {
    const fast = COMFORTABLE_VISITS_PER_SECOND * strong.relativeCost;
    expect(recommendModelTier({ tier: 'quick', visitsPerSecond: fast }, all)).toBe('strong');
    expect(recommendModelTier({ tier: 'quick', visitsPerSecond: COMFORTABLE_VISITS_PER_SECOND * balanced.relativeCost * 1.01 }, all)).toBe('balanced');
    expect(recommendModelTier({ tier: 'quick', visitsPerSecond: 120 }, all)).toBe('quick');
  });

  it('never recommends a tier this deployment does not serve, or one it has not measured', () => {
    const fast = COMFORTABLE_VISITS_PER_SECOND * strong.relativeCost * 2;
    expect(recommendModelTier({ tier: 'quick', visitsPerSecond: fast }, new Set(['balanced'] as const))).toBe('balanced');
    expect(recommendModelTier({ tier: 'quick', visitsPerSecond: fast }, new Set())).toBe('quick');
    expect(recommendModelTier(null, all)).toBe('quick');
  });
});

describe('measured engine speed', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the latest speed per backend, scaled to a full board', () => {
    recordEngineSpeed({ modelName: modelTierById('quick').modelName, backend: 'wasm', evalsPerSecond: 400, boardArea: 81, now: 1 });
    // 81 points take 81/361 of the work, so 400 there is about 90 on 19x19.
    expect(readEngineSpeed('wasm')?.visitsPerSecond).toBeCloseTo((400 * 81) / 361);
    recordEngineSpeed({ modelName: strong.modelName, backend: 'webgpu', evalsPerSecond: 50, boardArea: 361, now: 2 });
    expect(readEngineSpeed('webgpu')).toMatchObject({ tier: 'strong', visitsPerSecond: 50, backend: 'webgpu' });
    // No measurement on this backend: the most recent from any.
    expect(readEngineSpeed('cpu')?.backend).toBe('webgpu');
  });

  it('ignores networks it cannot place, and junk in storage', () => {
    recordEngineSpeed({ modelName: 'someone-elses-net', backend: 'wasm', evalsPerSecond: 400, boardArea: 361 });
    expect(readEngineSpeed('wasm')).toBeNull();
    store.set(ENGINE_SPEED_STORAGE_KEY, '{"wasm":{"tier":"huge","visitsPerSecond":-1}}');
    expect(readEngineSpeed('wasm')).toBeNull();
    store.set(ENGINE_SPEED_STORAGE_KEY, 'not json');
    expect(readEngineSpeed()).toBeNull();
  });
});

describe('downloading a tier', () => {
  // Gzip magic first, as the file is served; a decoded body starts otherwise.
  const body = new Uint8Array([0x1f, 0x8b, 3, 4, 5, 6]);
  const decoded = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1]);
  const entry = {
    id: 'balanced' as const, path: modelTierPath(balanced, SHA), bytes: body.length, sha256: SHA,
    rawBytes: decoded.length, rawSha256: RAW_SHA,
  };
  const streamed = (chunks: Uint8Array[]) =>
    new Response(new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(chunk); c.close(); } }));
  const digestOf = (hex: string) => async () => Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16))).buffer;

  afterEach(() => vi.unstubAllGlobals());

  it('reports progress and accepts a file that matches', async () => {
    const progress: number[] = [];
    await downloadModelTier(entry, {
      fetcher: async () => streamed([body.subarray(0, 2), body.subarray(2)]),
      digest: digestOf(SHA),
      onProgress: (loaded) => progress.push(loaded),
    });
    expect(progress).toEqual([2, 6]);
  });

  it('accepts the file a server sent with Content-Encoding: gzip, decoded by the browser', async () => {
    const progress: Array<[number, number]> = [];
    await downloadModelTier(entry, {
      fetcher: async () => streamed([decoded]),
      digest: digestOf(RAW_SHA),
      onProgress: (loaded, total) => progress.push([loaded, total]),
    });
    expect(progress).toEqual([[decoded.length, decoded.length]]);
    // The gzip hash does not pass for decoded bytes.
    await expect(downloadModelTier(entry, { fetcher: async () => streamed([decoded]), digest: digestOf(SHA) }))
      .rejects.toMatchObject({ kind: 'checksum' });
  });

  it('rejects a mismatch and evicts it so the next try starts clean', async () => {
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      keys: async () => ['web-katrain-v3:shell'],
      open: async () => ({ delete: async (url: string) => { deleted.push(url); return true; } }),
    });
    const attempt = downloadModelTier(entry, { fetcher: async () => streamed([body]), digest: digestOf('b'.repeat(64)) });
    await expect(attempt).rejects.toMatchObject({ kind: 'checksum' });
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toContain(entry.path);
  });

  it('rejects a file longer than the manifest says, without reading it all', async () => {
    const attempt = downloadModelTier(entry, { fetcher: async () => streamed([body, body]), digest: digestOf(SHA) });
    await expect(attempt).rejects.toBeInstanceOf(ModelDownloadError);
  });

  it('says so when the server refuses', async () => {
    const attempt = downloadModelTier(entry, { fetcher: async () => new Response('', { status: 404 }), digest: digestOf(SHA) });
    await expect(attempt).rejects.toMatchObject({ kind: 'network', message: expect.stringContaining('404') });
  });

  it('treats a cancel as a cancel, not a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    const attempt = downloadModelTier(entry, {
      signal: controller.signal,
      fetcher: async () => { throw new DOMException('aborted', 'AbortError'); },
      digest: digestOf(SHA),
    });
    await expect(attempt).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('the tier picker', () => {
  const manifest = {
    version: 1 as const,
    tiers: [
      { id: 'balanced' as const, path: modelTierPath(balanced, SHA), bytes: 5_585_851, sha256: SHA, rawBytes: 6_000_000, rawSha256: RAW_SHA },
      { id: 'strong' as const, path: modelTierPath(strong, SHA), bytes: 48_960_480, sha256: SHA, rawBytes: 52_980_767, rawSha256: RAW_SHA },
    ],
  };
  const render = (overrides: Partial<ModelTierPickerViewProps> = {}) =>
    renderToStaticMarkup(
      <ModelTierPickerView
        activeTier="quick"
        manifest={manifest}
        cached={new Set()}
        speed={null}
        download={null}
        error={null}
        onChoose={() => undefined}
        onCancel={() => undefined}
        {...overrides}
      />,
    );

  it('shows sizes, and asks for a measurement before recommending', () => {
    const html = render();
    expect(html).toContain('Bundled, 3.8 MB');
    expect(html).toContain('5.6 MB download');
    expect(html).toContain('49 MB download');
    expect(html).toContain('Run an analysis to measure this device');
    expect(html).not.toContain('Recommended here');
    expect(html).toMatch(/data-model-tier="quick"[^>]*>|aria-checked="true"/);
  });

  it('estimates each tier from the measured speed and recommends one', () => {
    // Fast enough for Balanced to be comfortable, not Strong.
    const measured = COMFORTABLE_VISITS_PER_SECOND * balanced.relativeCost * 2;
    const html = render({ speed: { tier: 'quick', visitsPerSecond: measured, measuredAt: 0, backend: 'wasm' }, cached: new Set(['balanced']) });
    expect(html).toContain('~520 visits/s here');
    expect(html).toContain('~200 visits/s here');
    expect(html).toContain('~12 visits/s here');
    expect(html).toContain('Downloaded, 5.6 MB');
    expect(html.match(/Recommended here/g)).toHaveLength(1);
    expect(html.indexOf('Recommended here')).toBeGreaterThan(html.indexOf('data-model-tier="balanced"'));
    expect(html.indexOf('Recommended here')).toBeLessThan(html.indexOf('data-model-tier="strong"'));
    expect(html).toContain('measured on WASM with Quick');
  });

  it('shows a download in progress and keeps the others from starting', () => {
    const html = render({ download: { id: 'strong', loaded: 24_480_240, total: 48_960_480 } });
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain('24 MB of 49 MB');
    expect(html).toMatch(/data-model-tier="balanced"[^>]*disabled|disabled=""[^>]*data-model-tier="balanced"/);
  });

  it('marks tiers this deployment does not serve', () => {
    const html = render({ manifest: { version: 1, tiers: [] } });
    expect(html.match(/Not on this site/g)).toHaveLength(3);
  });
});
