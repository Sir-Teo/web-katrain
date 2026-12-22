import React from 'react';
import { FaCopy, FaExternalLinkAlt, FaTimes } from 'react-icons/fa';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { useT } from '../i18n/useT';
import { useGameStore } from '../store/gameStore';
import { getEngineModelLabel } from '../utils/engineLabel';
import { feedbackDetails, feedbackIssueUrl, formatFeedback } from '../utils/feedback';

const FIELD_CLASS =
  'mt-1 block w-full rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] p-2 text-base text-[var(--ui-text)] desktop-shell:text-sm';
const BUTTON_CLASS =
  'inline-flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm font-semibold';

/** Two questions, and the answers as text to copy or to open as a GitHub issue. */
export const FeedbackDialog: React.FC<{ onClose: () => void; returnFocus?: HTMLElement | null }> = ({ onClose, returnFocus }) => {
  const t = useT();
  const network = useGameStore((s) => getEngineModelLabel(s.engineModelName, s.settings.engineSource === 'local' ? null : s.settings.katagoModelUrl));
  const [doing, setDoing] = React.useState('');
  const [problem, setProblem] = React.useState('');
  const [withDetails, setWithDetails] = React.useState(true);
  const [copied, setCopied] = React.useState<'yes' | 'failed' | null>(null);
  useEscapeToClose(onClose);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { returnFocus });
  const details = feedbackDetails(network);
  const text = formatFeedback({ doing, problem }, withDetails ? details : null);
  const empty = !doing.trim() && !problem.trim();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };
  const edit = (set: (value: string) => void) => (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    set(event.target.value);
    setCopied(null);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-title"
        className="ui-panel relative flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-xl border shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="ui-bar flex items-center justify-between gap-3 border-b border-[var(--ui-border)] px-4 py-2">
          <h2 id="feedback-title" className="text-lg font-semibold text-[var(--ui-text)]">{t('feedback.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('feedback.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm text-[var(--ui-text)]">
          <p className="text-[var(--ui-text-muted)]">{t('feedback.privacy')}</p>
          <label className="block font-semibold">
            {t('feedback.doing')}
            <textarea rows={2} className={`${FIELD_CLASS} font-normal`} value={doing} onChange={edit(setDoing)} />
          </label>
          <label className="block font-semibold">
            {t('feedback.problem')}
            <textarea rows={4} className={`${FIELD_CLASS} font-normal`} value={problem} onChange={edit(setProblem)} />
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={withDetails} onChange={(event) => { setWithDetails(event.target.checked); setCopied(null); }} />
            {t('feedback.details')}
          </label>
          {withDetails && (
            <pre className="whitespace-pre-wrap break-words rounded-md bg-[var(--ui-surface-2)] p-2 text-xs text-[var(--ui-text-muted)]" data-feedback-details="true">{details}</pre>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={empty}
              onClick={() => void copy()}
              className={`${BUTTON_CLASS} border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)] disabled:cursor-not-allowed disabled:opacity-45`}
            >
              <FaCopy aria-hidden="true" /> {t('feedback.copy')}
            </button>
            {!empty && (
              <a
                href={feedbackIssueUrl(text)}
                target="_blank"
                rel="noopener noreferrer"
                className={`${BUTTON_CLASS} border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]`}
              >
                {t('feedback.github')} <FaExternalLinkAlt className="text-[0.625rem]" aria-hidden="true" />
              </a>
            )}
          </div>
          <p role="status" className="min-h-5 text-xs text-[var(--ui-text-muted)]">
            {copied === 'yes' ? t('feedback.copied') : copied === 'failed' ? t('feedback.copyFailed') : ''}
          </p>
        </div>
      </div>
    </div>
  );
};
