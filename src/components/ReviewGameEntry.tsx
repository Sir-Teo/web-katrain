import React from 'react';
import { FaChevronDown, FaEyeSlash, FaGraduationCap } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { useT } from '../i18n/useT';
import type { Translator } from '../i18n/translate';
import { useGameStore } from '../store/gameStore';
import type { GameReviewPhase } from '../utils/progressiveReview';

/**
 * "Review game": the one prominent way into analysis for someone who has just
 * finished a game and does not know which of the dozen engine tools to reach
 * for. It runs the guided review (analysing first if it has to); the tools it
 * stands in front of -- fast review, quick graph, the report and the rest --
 * are one click further, under More, for whoever wants them.
 *
 * The same control in both shells: the desktop dashboard's analysis section
 * (`variant="dashboard"`, in that shell's button language) and the classic
 * layout's analysis panel, which is also the phone's Review tab.
 */

type ReviewGameEntryStatus = 'idle' | 'analyzing' | 'active';

export interface ReviewGameEntryViewProps {
  variant: 'panel' | 'dashboard';
  status: ReviewGameEntryStatus;
  /** The review's analysis progress; `phase` names "Review game"'s current pass. */
  progress?: { done: number; total: number; phase?: GameReviewPhase | null } | null;
  readFirst: boolean;
  onReview: () => void;
  onToggleReadFirst: () => void;
  onEndReview: () => void;
  /** The secondary actions, shown under More. */
  more?: React.ReactNode;
  /** Start with More open (tests, and a caller restoring state). */
  defaultMoreOpen?: boolean;
}

function primaryLabel(
  status: ReviewGameEntryStatus,
  progress: ReviewGameEntryViewProps['progress'],
  t: Translator,
): string {
  if (status === 'active') return t('reviewEntry.continue');
  if (status === 'analyzing') {
    const total = progress?.total ?? 0;
    const label = t(
      progress?.phase === 'pass'
        ? 'reviewEntry.phase.pass'
        : progress?.phase === 'keyMoves'
          ? 'reviewEntry.phase.keyMoves'
          : 'reviewEntry.phase.analyzing',
    );
    return total > 0
      ? t('reviewEntry.progress', { label, percent: Math.round(((progress?.done ?? 0) / total) * 100) })
      : t('reviewEntry.progressPending', { label });
  }
  return t('review.offer.start');
}

export const ReviewGameEntryView: React.FC<ReviewGameEntryViewProps> = ({
  variant,
  status,
  progress = null,
  readFirst,
  onReview,
  onToggleReadFirst,
  onEndReview,
  more,
  defaultMoreOpen = false,
}) => {
  const t = useT();
  const [moreOpen, setMoreOpen] = React.useState(defaultMoreOpen);
  const moreId = React.useId();
  const hintId = React.useId();
  const isDashboard = variant === 'dashboard';
  const hasMore = !!more || status !== 'idle';
  const primaryTitle = t(
    status === 'idle'
      ? 'reviewEntry.title.idle'
      : status === 'analyzing'
        ? 'reviewEntry.title.analyzing'
        : 'reviewEntry.title.active',
  );

  const primaryClass = isDashboard
    ? 'pbtn primary review-entry-primary'
    : 'review-entry-primary inline-flex min-h-11 min-w-11 flex-1 items-center justify-center gap-2 rounded-md border border-[var(--ui-accent)] bg-[var(--ui-accent)] px-3 text-sm font-semibold text-[var(--ui-accent-contrast)] hover:brightness-110 desktop-shell:min-h-8';
  const secondaryClass = (on: boolean) =>
    isDashboard
      ? `pbtn${on ? ' on' : ''}`
      : [
          'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold desktop-shell:min-h-8',
          on
            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
            : 'border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
        ].join(' ');

  return (
    <div
      className={isDashboard ? 'review-entry review-entry--dashboard' : 'review-entry flex flex-col gap-1.5 px-2 pt-2'}
      data-review-game-entry={status}
    >
      <div className={isDashboard ? 'review-entry-row' : 'flex items-center gap-1.5'}>
        <button
          type="button"
          className={primaryClass}
          onClick={onReview}
          title={primaryTitle}
          aria-describedby={status === 'idle' && !isDashboard ? hintId : undefined}
          data-review-game-primary="true"
        >
          <FaGraduationCap size={isDashboard ? 12 : 14} aria-hidden="true" />
          <span>{primaryLabel(status, progress, t)}</span>
        </button>
        <button
          type="button"
          className={secondaryClass(readFirst)}
          aria-pressed={readFirst}
          title={t('reviewEntry.readFirstTitle')}
          onClick={onToggleReadFirst}
          data-read-first-toggle="true"
        >
          <FaEyeSlash size={11} aria-hidden="true" />
          <span>{t('reviewEntry.readFirst')}</span>
        </button>
        {hasMore && (
          <button
            type="button"
            className={secondaryClass(moreOpen)}
            aria-expanded={moreOpen}
            aria-controls={moreId}
            title={t(moreOpen ? 'reviewEntry.more.hide' : 'reviewEntry.more.show')}
            onClick={() => setMoreOpen((open) => !open)}
            data-review-game-more="true"
          >
            <span>{t('reviewEntry.more')}</span>
            <FaChevronDown
              size={9}
              aria-hidden="true"
              style={{ transform: moreOpen ? 'rotate(180deg)' : undefined, transition: 'transform 120ms ease' }}
            />
          </button>
        )}
      </div>
      {status === 'idle' && !isDashboard && (
        <p id={hintId} className="text-[0.6875rem] leading-snug ui-text-faint">
          {t('reviewEntry.hint')}
        </p>
      )}
      {hasMore && (
        <div id={moreId} hidden={!moreOpen} className="review-entry-more" data-review-game-more-panel="true">
          {status !== 'idle' && (
            <div className={isDashboard ? 'review-entry-end' : 'pb-1.5'}>
              <button
                type="button"
                className={isDashboard ? 'pbtn danger' : 'panel-action-button danger'}
                onClick={onEndReview}
              >
                {t('reviewEntry.end')}
              </button>
            </div>
          )}
          {more}
        </div>
      )}
    </div>
  );
};

/** The entry wired to the store; starting the review is the caller's (it also moves the view). */
export const ReviewGameEntry: React.FC<
  Pick<ReviewGameEntryViewProps, 'variant' | 'more'> & { onReview: () => void }
> = ({ variant, more, onReview }) => {
  const { guidedReview, readFirst, done, total, phase, setReadFirst, stopGuidedReview } = useGameStore(
    (state) => ({
      guidedReview: state.guidedReview,
      readFirst: state.readFirst,
      done: state.gameAnalysisDone,
      total: state.gameAnalysisTotal,
      phase: state.gameAnalysisPhase,
      setReadFirst: state.setReadFirst,
      stopGuidedReview: state.stopGuidedReview,
    }),
    shallow
  );
  const status: ReviewGameEntryStatus = !guidedReview ? 'idle' : guidedReview.phase === 'analyzing' ? 'analyzing' : 'active';
  return (
    <ReviewGameEntryView
      variant={variant}
      status={status}
      progress={status === 'analyzing' ? { done, total, phase } : null}
      readFirst={!!readFirst}
      onReview={onReview}
      onToggleReadFirst={() => setReadFirst(!readFirst)}
      onEndReview={stopGuidedReview}
      more={more}
    />
  );
};
