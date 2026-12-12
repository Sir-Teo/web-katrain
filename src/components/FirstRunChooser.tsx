import React from 'react';
import { FaTimes } from 'react-icons/fa';
import { useBackGestureToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { FIRST_RUN_OPTIONS, getFirstRunOptionText, type FirstRunChoice } from '../utils/firstRun';
import { useT } from '../i18n/useT';

// A position develops from a single stone to a contact fight. The tiles
// are decorative, so the choice label remains the accessible button name.
const CHOICE_MOVES: Record<FirstRunChoice, number> = { new: 1, rules: 2, kyu: 4, dan: 7 };
const moves = [[14, 14], [26, 26], [38, 26], [26, 14], [38, 14], [14, 38], [14, 26]];

function LevelTile({ choice }: { choice: FirstRunChoice }) {
  return (
    <svg width="52" height="52" viewBox="0 0 52 52" className="level-tile" aria-hidden="true">
      <rect width="52" height="52" rx="11" fill="#f1ce94" />
      <path d="M14 3v46M26 3v46M38 3v46M3 14h46M3 26h46M3 38h46" stroke="#86511f" opacity=".55" />
      {moves.slice(0, CHOICE_MOVES[choice]).map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y + 1} r="5.9" fill="#704215" opacity=".44" />
          <circle cx={x} cy={y} r="5.75" fill={i % 2 ? '#fffdf8' : '#202a32'} />
          <circle cx={x - 1.7} cy={y - 1.85} r="1.55" fill="#fff" opacity=".22" />
        </g>
      ))}
    </svg>
  );
}

interface FirstRunChooserProps {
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
        className="ui-panel flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border shadow-xl"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-run-title"
        aria-describedby="first-run-description"
      >
        <div className="flex items-center gap-3 px-5 pt-5">
          <span className="goban-mark" aria-hidden="true" />
          <h2 id="first-run-title" className="flex-1 text-xl font-semibold text-[var(--ui-text)]">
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

        <div className="flex-1 space-y-4 overflow-y-auto px-5 pt-2 pb-5">
          <p id="first-run-description" className="text-sm leading-6 text-[var(--ui-text-muted)]">
            {t('firstRun.description')}
          </p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {FIRST_RUN_OPTIONS.map((option) => {
              const text = getFirstRunOptionText(option.choice, t.locale);
              return (
                <li key={option.choice}>
                  <button
                    type="button"
                    onClick={() => onChoose(option.choice)}
                    data-first-run-choice={option.choice}
                    className="flex h-full min-h-14 w-full items-center gap-3 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-3 text-left hover:bg-[var(--ui-surface-2)]"
                  >
                    <span className="shrink-0" aria-hidden="true">
                      <LevelTile choice={option.choice} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-[var(--ui-text)]">{text.title}</span>
                      <span className="mt-1 block text-[0.8125rem] leading-5 text-[var(--ui-text-muted)]">{text.detail}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="ui-bar flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ui-border)] px-5 py-3">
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
