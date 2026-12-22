import React from 'react';
import {
  MODEL_TIERS,
  estimateTierVisitsPerSecond,
  modelTierFor,
  recommendModelTier,
  type ModelTierId,
  type ModelTierManifest,
} from '../engine/katago/modelTiers';
import { readEngineSpeed, type EngineSpeedSample } from '../utils/engineSpeed';
import {
  ModelDownloadError,
  downloadModelTier,
  fetchModelTierManifest,
  isModelTierCached,
  modelTierUrl,
  requestPersistentStorage,
} from '../utils/modelTierDownload';
import { publicUrl } from '../utils/publicUrl';
import { useT } from '../i18n/useT';

/**
 * Quick / Balanced / Compact / Strong: the networks this deployment serves, with what
 * each costs to download and how fast it is expected to run here.
 *
 * The estimate starts from a measurement, never from a guess about the
 * hardware: every finished analysis records the network's speed on its
 * backend (utils/engineSpeed), and the tiers' relative work turns one tier's
 * speed into the others'. Until an analysis has run there is no estimate and
 * no recommendation beyond Quick, which is honest -- and the first analysis
 * anyone runs is on Quick, the default.
 */

type TierDownloadState = { id: ModelTierId; loaded: number; total: number } | null;

export interface ModelTierPickerViewProps {
  activeTier: ModelTierId | null;
  /** null while loading; a manifest with no tiers when the deployment has none. */
  manifest: ModelTierManifest | null | 'loading';
  cached: ReadonlySet<ModelTierId>;
  speed: (EngineSpeedSample & { backend: string }) | null;
  download: TierDownloadState;
  error: string | null;
  onChoose: (id: ModelTierId) => void;
  onCancel: () => void;
}

const formatMb = (bytes: number) => `${(bytes / 1e6).toFixed(bytes < 10e6 ? 1 : 0)} MB`;

const formatSpeed = (visitsPerSecond: number) =>
  visitsPerSecond >= 100 ? `~${Math.round(visitsPerSecond / 10) * 10}` : `~${Math.max(1, Math.round(visitsPerSecond))}`;

const BACKEND_LABEL: Record<string, string> = { webgpu: 'WebGPU', wasm: 'WASM', cpu: 'CPU' };

export function ModelTierPickerView({
  activeTier,
  manifest,
  cached,
  speed,
  download,
  error,
  onChoose,
  onCancel,
}: ModelTierPickerViewProps) {
const t = useT();
  const entries = manifest && manifest !== 'loading' ? manifest.tiers : [];
  const available = new Set<ModelTierId>(entries.map((entry) => entry.id));
  const recommended = speed ? recommendModelTier(speed, available) : null;

  return (
    <div className="space-y-2" data-model-tier-picker="true">
      <div className="text-[var(--ui-text-muted)]" id="model-tier-label">{t('modelTier.heading')}</div>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby="model-tier-label">
        {MODEL_TIERS.map((tier) => {
          const entry = entries.find((e) => e.id === tier.id);
          const bundled = !tier.source;
          const offered = bundled || Boolean(entry);
          const isActive = activeTier === tier.id;
          const isDownloading = download?.id === tier.id;
          const busy = download !== null && !isDownloading;
          const isCached = bundled || cached.has(tier.id);
          const estimate = speed ? estimateTierVisitsPerSecond(speed, tier.id) : null;
          const sizeLabel = bundled
            ? t('modelTier.bundled', { size: formatMb(tier.approxBytes) })
            : entry
              ? isCached ? t('modelTier.downloaded', { size: formatMb(entry.bytes) }) : t('modelTier.download', { size: formatMb(entry.bytes) })
              : manifest === 'loading' ? t('modelTier.checking') : t('modelTier.notOffered');
          return (
            <div key={tier.id} className="relative">
              <button
                type="button"
                role="radio"
                aria-checked={isActive}
                disabled={!offered || busy || isDownloading}
                onClick={() => onChoose(tier.id)}
                data-model-tier={tier.id}
                className={[
                  'flex min-h-24 w-full flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left transition-colors',
                  isActive
                    ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                    : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
                  !offered ? 'cursor-not-allowed opacity-60' : '',
                ].join(' ')}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--ui-text)]">{t(`modelTier.${tier.id}`)}</span>
                  {recommended === tier.id ? (
                    <span className="rounded border border-[var(--ui-border)] bg-[var(--ui-surface-2)] px-1.5 py-0.5 text-[0.625rem] uppercase tracking-wide">
                      {t('modelTier.recommended')}
                    </span>
                  ) : null}
                </span>
                <span className="text-xs leading-snug">{t(`modelTier.${tier.id}.summary`)}</span>
                <span className="mt-auto text-xs text-[var(--ui-text-faint)]">
                  {sizeLabel}
                  {estimate !== null && offered ? ` · ${t('modelTier.speedHere', { speed: formatSpeed(estimate) })}` : ''}
                </span>
              </button>
              {isDownloading ? (
                <div className="mt-1 space-y-1" aria-live="polite">
                  <div
                    className="h-1.5 w-full overflow-hidden rounded bg-[var(--ui-surface-2)]"
                    role="progressbar"
                    aria-label={t('models.downloadingNamed', { name: t(`modelTier.${tier.id}`) })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round((download.loaded / download.total) * 100)}
                  >
                    <div
                      className="h-full bg-[var(--ui-accent)]"
                      style={{ width: `${Math.min(100, (download.loaded / download.total) * 100)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-[var(--ui-text-faint)]">
                    <span>{t('modelTier.progress', { loaded: formatMb(download.loaded), total: formatMb(download.total) })}</span>
                    <button type="button" className="min-h-8 px-2 text-[var(--ui-accent)]" onClick={onCancel}>
                      {t('modelTier.cancel')}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {error ? <p className="text-xs text-[var(--ui-danger)] leading-relaxed" role="alert">{error}</p> : null}
      <p className="text-xs ui-text-faint leading-relaxed">
        {speed
          ? t.sentences(
              t('modelTier.measured', {
                speed: formatSpeed(speed.visitsPerSecond),
                backend: BACKEND_LABEL[speed.backend] ?? speed.backend,
                tier: t(`modelTier.${speed.tier}`),
              }),
              t('modelTier.gpuNote'),
              t('modelTier.offline')
            )
          : t.sentences(t('modelTier.unmeasured'), t('modelTier.offline'))}
        {t.sentenceGap}
        <a className="inline-flex min-h-6 items-center underline" href={publicUrl('models/NETWORK-LICENSES.txt')} target="_blank" rel="noopener noreferrer">
          {t('modelTier.licenses')}
        </a>
      </p>
    </div>
  );
}

export function ModelTierPicker({
  modelUrl,
  modelName,
  backend,
  onSelect,
}: {
  modelUrl: string;
  modelName: string | null;
  backend: string | null;
  onSelect: (url: string) => void;
}) {
  const [manifest, setManifest] = React.useState<ModelTierManifest | null | 'loading'>('loading');
  const t = useT();
  const [cached, setCached] = React.useState<ReadonlySet<ModelTierId>>(() => new Set());
  const [download, setDownload] = React.useState<TierDownloadState>(null);
  const [error, setError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const speed = React.useMemo(() => readEngineSpeed(backend), [backend]);

  React.useEffect(() => {
    let live = true;
    void fetchModelTierManifest().then(async (next) => {
      if (!live) return;
      setManifest(next ?? { version: 1, tiers: [] });
      const present = new Set<ModelTierId>();
      for (const entry of next?.tiers ?? []) {
        if (await isModelTierCached(entry)) present.add(entry.id);
      }
      if (live) setCached(present);
    });
    return () => {
      live = false;
      abortRef.current?.abort();
    };
  }, []);

  const activeTier = modelTierFor(modelUrl, modelName)?.id ?? null;

  const choose = async (id: ModelTierId) => {
    setError(null);
    const tier = MODEL_TIERS.find((t) => t.id === id)!;
    if (tier.bundledPath) {
      onSelect(publicUrl(tier.bundledPath));
      return;
    }
    const entry = manifest && manifest !== 'loading' ? manifest.tiers.find((e) => e.id === id) : undefined;
    if (!entry || download) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setDownload({ id, loaded: 0, total: entry.bytes });
    try {
      void requestPersistentStorage();
      await downloadModelTier(entry, {
        signal: controller.signal,
        onProgress: (loaded, total) => setDownload({ id, loaded, total }),
      });
      setCached((prev) => new Set(prev).add(id));
      onSelect(modelTierUrl(entry));
    } catch (caught) {
      if (!(caught instanceof ModelDownloadError && caught.kind === 'aborted')) {
        setError(caught instanceof Error ? caught.message : t('modelTier.downloadFailed'));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setDownload(null);
    }
  };

  return (
    <ModelTierPickerView
      activeTier={activeTier}
      manifest={manifest}
      cached={cached}
      speed={speed}
      download={download}
      error={error}
      onChoose={(id) => void choose(id)}
      onCancel={() => abortRef.current?.abort()}
    />
  );
}
