import React from 'react';
import { FaChartLine, FaPlayCircle, FaSeedling, FaStar, FaTimes } from 'react-icons/fa';
import { useBackGestureToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { FIRST_RUN_OPTIONS, getFirstRunOptionText, type FirstRunChoice } from '../utils/firstRun';
import { useT } from '../i18n/useT';

const CHOICE_ICONS: Record<FirstRunChoice, React.ReactNode> = {
  new: <FaSeedling size={16} />,
  rules: <FaPlayCircle size={16} />,
  kyu: <FaChartLine size={16} />,
  dan: <FaStar size={16} />,
};

export interface FirstRunChooserProps {
  onChoose: (choice: FirstRunChoice) => void;
  onSkip: () => void;
  /**
   * Opened again from Settings or the command palette rather than on a first
   * visit. Leaving then changes nothing, so it reads as Cancel, not Skip.
   */
  reopened?: boolean;
}

type FirstRunChooserViewProps = FirstRunChooserProps & {
  dialogRef?: React.Ref<HTMLDivElement>;
};

/** The markup alone, so it renders without a browser for tests. */
export const FirstRunChooserView: React.FC<FirstRunChooserViewProps> = ({ onChoose, onSkip, reopened = false, dialogRef }) => {
  const t = useT();
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom"
      data-first-run-chooser={reopened ? 'reopened' : 'first-run'}
    >
      <div
        className="ui-panel flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-lg border shadow-xl"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-run-title"
        aria-describedby="first-run-description"
      >
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="first-run-title" className="text-lg font-semibold text-[var(--ui-text)]">
            {t(reopened ? 'firstRun.title.reopened' : 'firstRun.title.welcome')}
          </h2>
          <button
            type="button"
            onClick={onSkip}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t(reopened ? 'firstRun.closeLabel.reopened' : 'firstRun.closeLabel.welcome')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <p id="first-run-description" className="text-sm leading-6 text-[var(--ui-text-muted)]">
            {t('firstRun.description')}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {FIRST_RUN_OPTIONS.map((option) => {
              const text = getFirstRunOptionText(option.choice, t.locale);
              return (
                <li key={option.choice}>
                  <button
                    type="button"
                    onClick={() => onChoose(option.choice)}
                    data-first-run-choice={option.choice}
                    className="flex h-full min-h-14 w-full items-start gap-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-3 text-left hover:bg-[var(--ui-surface-2)]"
                  >
                    <span className="mt-0.5 shrink-0 text-[var(--ui-accent)]" aria-hidden="true">
                      {CHOICE_ICONS[option.choice]}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-[var(--ui-text)]">{text.title}</span>
                      <span className="mt-0.5 block text-xs leading-5 text-[var(--ui-text-muted)]">{text.detail}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="ui-bar flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ui-border)] px-4 py-3">
          <p className="min-w-0 flex-1 text-xs text-[var(--ui-text-muted)]">
            {t(reopened ? 'firstRun.footer.reopened' : 'firstRun.footer.welcome')}
          </p>
          <button
            type="button"
            onClick={onSkip}
            data-first-run-skip="true"
            className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
          >
            {t(reopened ? 'firstRun.cancel' : 'firstRun.skip')}
          </button>
        </div>
      </div>
    </div>
  );
};

FirstRunChooserView.displayName = 'FirstRunChooserView';

export const FirstRunChooser: React.FC<FirstRunChooserProps> = (props) => {
  const { onSkip } = props;
  const onSkipRef = React.useRef(onSkip);
  React.useEffect(() => {
    onSkipRef.current = onSkip;
  }, [onSkip]);

  // Escape and the back gesture both say "not now", which is what Skip means.
  // Escape is caught in the capture phase because on a phone's first visit
  // this opens over the home screen, whose own Escape listener was registered
  // first and would otherwise close the home screen behind the question.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isComposingKeyEvent(event)) return;
      event.preventDefault();
      event.stopPropagation();
      onSkipRef.current();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);
  useBackGestureToClose(onSkip);

  // Focus goes to the dialog one frame late, as `initialFocusRef` does: the
  // home screen moves focus to its own close button a frame after it opens,
  // and on a first visit both open together, so the later frame has to be
  // this one or the question opens with focus behind it.
  const focusTargetRef = React.useRef<HTMLDivElement | null>(null);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, { initialFocusRef: focusTargetRef });
  const setDialogNode = React.useCallback((node: HTMLDivElement | null) => {
    dialogRef.current = node;
    focusTargetRef.current = node;
  }, [dialogRef]);
  return <FirstRunChooserView {...props} dialogRef={setDialogNode} />;
};

FirstRunChooser.displayName = 'FirstRunChooser';
