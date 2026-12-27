import React from 'react';
import { FaCamera, FaClipboard, FaTimes } from 'react-icons/fa';
import { readClipboardText } from '../utils/clipboard';
import { getPasteSgfInputInfo, type PasteSgfSubmitResult } from '../utils/pasteSgfInput';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { StaticBoard } from './StaticBoard';
import { pastePreview } from '../utils/pastePreview';
import { isComposingKeyEvent } from '../utils/keyboardComposition';
import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';

type PasteSgfStatusTone = 'info' | 'error';

type PasteSgfStatus = {
  text: string;
  tone: PasteSgfStatusTone;
};

interface PasteSgfModalProps {
  onClose: () => void;
  onSubmit: (text: string, signal: AbortSignal) => Promise<PasteSgfSubmitResult>;
  onOpenPhotoBoard?: () => void;
  returnFocus?: HTMLElement | null;
}

function PastePosition({ preview }: { preview: NonNullable<ReturnType<typeof pastePreview>> }) {
  const t = useT();
  const { board, moveCount, currentPlayer, black, white, name, result, gameCount } = preview;
  const title = black || white
    ? t('gameInfo.title.players', { black: black || t('common.black'), white: white || t('common.white') })
    : name || t('proGames.preview');
  const detail = moveCount > 0
    ? t.plural('library.moveCount', moveCount, { count: moveCount })
    : t('notes.panel.toPlay', { player: t(currentPlayer === 'black' ? 'common.black' : 'common.white') });

  return (
    <div className="flex items-center gap-3">
      <div className="paste-sgf-thumbnail w-[76px] shrink-0 overflow-hidden rounded-md shadow-sm min-[370px]:w-24">
        <StaticBoard board={board} ariaLabel={t('proGames.preview')} />
      </div>
      <div className="min-w-0 space-y-1">
        <div className="line-clamp-2 wrap-anywhere font-semibold text-[var(--ui-text)]" title={title}>{title}</div>
        <div className="wrap-anywhere text-xs">{[`${board.length}×${board.length}`, detail, result].filter(Boolean).join(' · ')}</div>
        {gameCount > 1 && <div className="text-xs text-[var(--ui-accent)]">{t('pasteInfo.collection', { count: gameCount })}</div>}
      </div>
    </div>
  );
}

export const PasteSgfModal: React.FC<PasteSgfModalProps> = ({ onClose, onSubmit, onOpenPhotoBoard, returnFocus }) => {
  const t = useT();
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const statusRef = React.useRef<HTMLDivElement>(null);
  const [text, setText] = React.useState('');
  const [status, setStatus] = React.useState<PasteSgfStatus | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const inputInfo = React.useMemo(() => getPasteSgfInputInfo(text, t.locale), [text, t.locale]);
  const rules = useGameStore(state => state.settings.gameRules);
  const deferredText = React.useDeferredValue(text);
  const preview = React.useMemo(() => deferredText === text
    ? pastePreview(text, inputInfo.kind, rules)
    : null, [deferredText, text, inputInfo.kind, rules]);
  const request = React.useRef<AbortController | null>(null);
  const clipboardRead = React.useRef(0);
  const close = () => {
    request.current?.abort();
    onClose();
  };
  useEscapeToClose(close);
  React.useEffect(() => () => request.current?.abort(), []);
  // The only dialog here that used to place its own initial focus, with a bare
  // `setTimeout(..., 0)` and no cleanup. The hook has `initialFocusRef` for
  // exactly this, and it defers by an animation frame rather than a task turn
  // -- which is the point: a menu closing behind the dialog restores focus to
  // its own trigger, and a 0ms timer runs before that lands.
  const dialogRef = useInitialDialogFocus<HTMLDivElement>(true, {
    initialFocusRef: textareaRef,
    returnFocus,
  });

  React.useEffect(() => {
    if (!status) return;
    const frame = window.requestAnimationFrame(() => {
      statusRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [status]);

  const updateText = (nextText: string) => {
    clipboardRead.current++;
    setText(nextText);
    setStatus(null);
  };

  const readClipboard = async () => {
    setStatus(null);
    const read = ++clipboardRead.current;
    const clipboardText = await readClipboardText();
    // Permission prompts can outlive a manual paste or a second read.
    if (read !== clipboardRead.current) return;
    if (clipboardText === null) {
      setStatus({ text: t('paste.clipboardUnavailable'), tone: 'error' });
      return;
    }
    if (!clipboardText.trim()) {
      setStatus({ text: t('paste.clipboardEmpty'), tone: 'info' });
      return;
    }
    updateText(clipboardText);
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || request.current) return;
    clipboardRead.current++;
    const controller = new AbortController();
    request.current = controller;
    setStatus({ text: inputInfo.submitStatus, tone: 'info' });
    setIsSubmitting(true);
    try {
      const result = await onSubmit(trimmed, controller.signal);
      if (controller.signal.aborted) return;
      if (result === 'loaded') onClose();
      else if (result === 'cancelled') {
        setStatus({ text: t('paste.cancelled'), tone: 'info' });
      } else {
        setStatus({ text: inputInfo.errorStatus, tone: 'error' });
      }
    } catch {
      if (!controller.signal.aborted) setStatus({ text: inputInfo.errorStatus, tone: 'error' });
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setIsSubmitting(false);
    }
  };

  const statusClass =
    status?.tone === 'error'
      ? 'ui-danger-soft'
      : 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]';

  return (
    <div className="paste-sgf-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="paste-sgf-modal ui-panel flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="paste-sgf-title"
      >
        <div className="paste-sgf-modal-header ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="paste-sgf-title" className="text-lg font-semibold text-[var(--ui-text)]">{t('paste.title')}</h2>
          <button
            type="button"
            onClick={close}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('paste.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <div className="paste-sgf-modal-body min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <textarea
            ref={textareaRef}
            value={text}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            readOnly={isSubmitting}
            onKeyDown={event => {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || isComposingKeyEvent(event.nativeEvent)) return;
              event.preventDefault();
              if (!event.repeat) void submit();
            }}
            onChange={(event) => updateText(event.target.value)}
            className="paste-sgf-modal-textarea min-h-40 w-full resize-y rounded-lg border ui-input px-3 py-2 font-mono text-sm text-[var(--ui-text)] sm:min-h-[220px]"
            placeholder={t('paste.placeholder')}
            aria-label={t('paste.label')}
            title={`${t('paste.open')} (Ctrl+Enter / ⌘+Enter)`}
            aria-describedby="paste-sgf-detection"
          />
          <div
            id="paste-sgf-detection"
            aria-live="polite"
            className="wrap-anywhere rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm text-[var(--ui-text-muted)]"
            data-paste-sgf-input-kind={inputInfo.kind}
          >
            {preview ? <PastePosition preview={preview} /> : inputInfo.helper}
            {inputInfo.kind === 'empty' && (
              <div id="paste-sgf-helper" className="mt-1 text-xs ui-text-faint">{t('paste.helper')}</div>
            )}
          </div>
          {status && (
            <div
              ref={statusRef}
              className={`rounded-lg border px-3 py-2 text-sm ${statusClass}`}
              role={status.tone === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              {status.text}
            </div>
          )}
        </div>

        <div className="paste-sgf-modal-footer ui-bar grid grid-cols-2 gap-2 border-t border-[var(--ui-border)] px-4 py-3 sm:flex sm:flex-wrap sm:items-center sm:justify-between">
          <div className="paste-sgf-sources contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
            <button
              type="button"
              onClick={readClipboard}
              aria-label={t('paste.readClipboard')}
              title={t('paste.readClipboard')}
              disabled={isSubmitting}
              className="inline-flex items-center justify-center gap-2 disabled:opacity-50 min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)]"
            >
              <FaClipboard aria-hidden="true" /> <span>{t('paste.readClipboard')}</span>
            </button>
            {onOpenPhotoBoard && (
              <button
                type="button"
                onClick={onOpenPhotoBoard}
                aria-label={t('photo.title')}
                disabled={isSubmitting}
                className="inline-flex items-center justify-center gap-2 disabled:opacity-50 min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] not-disabled:hover:bg-[var(--ui-surface-2)]"
                title={t('photo.title')}
                aria-description={t('paste.photoTitle')}
                data-paste-sgf-photo-board="true"
              >
                <FaCamera aria-hidden="true" /> <span>{t('photo.title')}</span>
              </button>
            )}
          </div>
          <div className="contents sm:flex sm:items-center sm:gap-2">
            <button
              type="button"
              onClick={close}
              className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!text.trim() || isSubmitting}
              aria-label={t('paste.openLabel')}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              className="min-h-11 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent)] px-4 py-2 text-sm font-semibold text-[var(--ui-accent-contrast)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? t('paste.opening') : t('paste.open')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

PasteSgfModal.displayName = 'PasteSgfModal';
