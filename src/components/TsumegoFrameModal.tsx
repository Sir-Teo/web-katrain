import React from 'react';
import { FaBorderAll, FaTimes } from 'react-icons/fa';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { useT } from '../i18n/useT';
import {
  TSUMEGO_FRAME_MAX_MARGIN,
  TSUMEGO_FRAME_MIN_MARGIN,
  clampTsumegoFrameMargin,
} from '../utils/tsumegoFrameOptions';

interface TsumegoFrameModalProps {
  defaultMargin: number;
  defaultKoAllowed: boolean;
  onClose: () => void;
  onApply: (opts: { margin: number; koAllowed: boolean }) => void;
  returnFocus?: HTMLElement | null;
}

export const TsumegoFrameModal: React.FC<TsumegoFrameModalProps> = ({
  defaultMargin,
  defaultKoAllowed,
  onClose,
  onApply,
  returnFocus,
}) => {
  // The field keeps what was typed and clamps on blur or Apply. Clamping each
  // keystroke turned Backspace into "1" and a following 3 into "13", clamped
  // to 8, where the player meant 3.
  const t = useT();
  const [marginDraft, setMarginDraft] = React.useState(() => String(clampTsumegoFrameMargin(defaultMargin)));
  const [koAllowed, setKoAllowed] = React.useState(defaultKoAllowed);
  useEscapeToClose(onClose);
  // Nothing in the dialog takes focus itself, so the container does: with it
  // skipped, focus stayed behind the scrim and Tab walked the page's header.
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { returnFocus });
  const commitMargin = () => {
    const margin = clampTsumegoFrameMargin(Number.parseInt(marginDraft, 10));
    setMarginDraft(String(margin));
    return margin;
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="tsumego-frame-modal ui-panel flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tsumego-frame-title"
        aria-describedby="tsumego-frame-description"
      >
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="tsumego-frame-title" className="text-lg font-semibold text-[var(--ui-text)]">
            {t('tsumego.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('tsumego.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <p id="tsumego-frame-description" className="text-sm leading-6 text-[var(--ui-text-muted)]">
            {t('tsumego.description')}
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="tsumego-frame-margin" className="block text-sm text-[var(--ui-text-muted)]">
                {t('tsumego.margin')}
              </label>
              <input
                id="tsumego-frame-margin"
                type="number"
                min={TSUMEGO_FRAME_MIN_MARGIN}
                max={TSUMEGO_FRAME_MAX_MARGIN}
                step={1}
                value={marginDraft}
                aria-invalid={(() => {
                  const parsed = Number.parseInt(marginDraft, 10);
                  return !Number.isFinite(parsed) || parsed < TSUMEGO_FRAME_MIN_MARGIN || parsed > TSUMEGO_FRAME_MAX_MARGIN;
                })()}
                onChange={(e) => setMarginDraft(e.target.value)}
                onBlur={commitMargin}
                className="w-full rounded border ui-input px-2 py-2 text-sm text-[var(--ui-text)]"
              />
              <p className="text-xs ui-text-faint">{t('tsumego.marginHint')}</p>
            </div>

            <div className="space-y-1">
              <span className="block text-sm text-[var(--ui-text-muted)]">{t('tsumego.ko')}</span>
              <label
                htmlFor="tsumego-frame-ko"
                className="flex min-h-11 items-center gap-2 rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 text-sm text-[var(--ui-text)]"
              >
                <input
                  id="tsumego-frame-ko"
                  type="checkbox"
                  checked={koAllowed}
                  onChange={(e) => setKoAllowed(e.target.checked)}
                  className="toggle"
                />
                <span>{t('tsumego.koAllowed')}</span>
              </label>
              <p className="text-xs ui-text-faint">{t('tsumego.koHint')}</p>
            </div>
          </div>
        </div>

        <div className="ui-bar grid grid-cols-2 gap-2 border-t border-[var(--ui-border)] px-4 py-3 sm:flex sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => onApply({ margin: commitMargin(), koAllowed })}
            className="min-h-11 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent)] px-4 py-2 text-sm font-semibold text-[var(--ui-accent-contrast)] hover:brightness-110"
          >
            <span className="inline-flex items-center gap-2">
              <FaBorderAll aria-hidden="true" /> {t('tsumego.apply')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

TsumegoFrameModal.displayName = 'TsumegoFrameModal';
