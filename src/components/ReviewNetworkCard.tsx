import React from 'react';
import { FaTimes } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { useT } from '../i18n/useT';
import {
  cancelStrongDownload,
  closeReviewNetworkQuestion,
  downloadStrongAndReview,
  reviewWithCurrentNetwork,
  useReviewNetwork,
  type ReviewNetworkPhase,
} from '../store/reviewNetworkStore';
import { ACTION_CLASS, CLOSE_CLASS, PRIMARY_CLASS } from './guidedReviewStyles';

const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

/**
 * The question before the first review on a small network: download Strong, or
 * take a rough preview now (store/reviewNetworkStore).
 */
export const ReviewNetworkCardView: React.FC<{
  phase: Exclude<ReviewNetworkPhase, 'idle' | 'checking'>;
  bytes: number;
  cached: boolean;
  loaded: number;
  onDownload: () => void;
  onCancel: () => void;
  onPreview: () => void;
  onClose: () => void;
}> = ({ phase, bytes, cached, loaded, onDownload, onCancel, onPreview, onClose }) => {
  const t = useT();
  const size = megabytes(bytes);
  return (
    <section
      className="guided-review ui-panel border rounded-lg shadow-xl flex flex-col gap-2 p-3 guided-review--card"
      aria-label={t('review.network.title')}
      data-review-network={phase}
    >
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-[var(--ui-text)]">{t('review.network.title')}</h2>
        <button type="button" className={CLOSE_CLASS} onClick={onClose} aria-label={t('review.close')} title={t('review.close')}>
          <FaTimes size={11} aria-hidden="true" />
        </button>
      </div>
      <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">{t('review.network.body')}</p>
      {phase === 'downloading' ? (
        <>
          <div
            className="h-2 overflow-hidden rounded bg-[var(--ui-surface-2)]"
            role="progressbar"
            aria-label={t('models.downloadingNamed', { name: t('modelTier.strong') })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((loaded / bytes) * 100)}
          >
            <div className="h-full bg-[var(--ui-accent)]" style={{ width: `${Math.min(100, (loaded / bytes) * 100)}%` }} />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--ui-text-muted)]">
            <span>{t('modelTier.progress', { loaded: megabytes(loaded), total: size })}</span>
            <button type="button" className={ACTION_CLASS} onClick={onCancel}>{t('modelTier.cancel')}</button>
          </div>
        </>
      ) : (
        <>
          {phase === 'failed' && (
            <p className="text-xs text-[var(--ui-danger)]" role="alert">{t('review.network.failed')}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={PRIMARY_CLASS} onClick={onDownload} data-review-network-strong="true">
              {cached ? t('review.network.useStrong') : t('review.network.download', { size })}
            </button>
            <button type="button" className={ACTION_CLASS} onClick={onPreview} data-review-network-preview="true">
              {t('review.network.preview')}
            </button>
          </div>
        </>
      )}
    </section>
  );
};

export const ReviewNetworkCard: React.FC = () => {
  const { phase, entry, cached, loaded } = useReviewNetwork(
    (s) => ({ phase: s.phase, entry: s.entry, cached: s.cached, loaded: s.loaded }),
    shallow
  );
  if (!entry || phase === 'idle' || phase === 'checking') return null;
  return (
    <ReviewNetworkCardView
      phase={phase}
      bytes={entry.bytes}
      cached={cached}
      loaded={loaded}
      onDownload={() => void downloadStrongAndReview()}
      onCancel={cancelStrongDownload}
      onPreview={reviewWithCurrentNetwork}
      onClose={closeReviewNetworkQuestion}
    />
  );
};
