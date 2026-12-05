import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { FaDownload, FaEye, FaTimes, FaTrash, FaUpload } from 'react-icons/fa';
import { isAnalysisCanceled, useGameStore } from '../store/gameStore';
import { usePracticeStore } from '../store/practiceStore';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { StaticBoard, type StaticBoardMarker } from './StaticBoard';
import { formatBoardMoveLabel } from '../lib/gtp';
import { illegalGuessText, playGuess } from '../utils/guessPosition';
import { downloadBlob } from '../utils/objectUrl';
import {
  isPracticeSolved,
  parsePracticeCardsFile,
  practiceVerdictText,
  replayPracticePosition,
  serializePracticeCards,
  suggestedPracticeOutcome,
  type PracticeCard,
  type ReplayedPracticePosition,
} from '../utils/practiceCards';
import {
  describePracticeBox,
  describePracticeDue,
  isPracticeDue,
  schedulePracticeOutcome,
  selectPracticeSession,
  type PracticeOutcome,
} from '../utils/practiceScheduler';
import {
  currentPracticeCardId,
  initialPracticeSession,
  practiceGuessIsImmediate,
  practiceLineMarkers,
  practiceSessionReducer,
  type PracticeSessionState,
} from '../utils/practiceSession';
import { DRILL_EVALUATING_TEXT } from '../utils/mistakeDrill';
import type { PracticeStorageLocation } from '../utils/practiceCardStorage';

const PLAYER_LABEL = { black: 'Black', white: 'White' } as const;

const buttonBase = 'min-h-11 rounded-lg border px-4 py-2 text-sm font-semibold text-[var(--ui-text)] disabled:opacity-60';
const secondaryButton = `${buttonBase} border-[var(--ui-border)] bg-[var(--ui-surface)] not-disabled:hover:bg-[var(--ui-surface-2)]`;
const primaryButton = `${buttonBase} border-[var(--ui-accent)] bg-[var(--ui-accent-soft,var(--ui-surface-2))] not-disabled:hover:bg-[var(--ui-surface-2)]`;

const TONE = {
  success: 'var(--ui-success, #38a169)',
  warning: 'var(--ui-warning, #d69e2e)',
  danger: 'var(--ui-danger, #e53e3e)',
} as const;

const exportFilename = (now: number): string => {
  const date = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `web-katrain-practice-cards-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
};

const describeSource = (card: PracticeCard): string => {
  const parts = [card.source.title];
  if (card.source.date) parts.push(card.source.date);
  parts.push(`move ${card.source.moveNumber}`);
  return parts.join(' · ');
};

/** What the board shows: the guess while it is searched; after, the engine's line and the misses. */
function practiceMarkers(card: PracticeCard, session: PracticeSessionState): StaticBoardMarker[] {
  if (session.phase === 'asking') {
    const point = session.pending?.point;
    return point ? [{ x: point.x, y: point.y, text: '?', color: 'rgba(37, 99, 235, 0.9)', textColor: '#ffffff' }] : [];
  }
  if (session.phase !== 'answered') return [];
  const markers: StaticBoardMarker[] = [];
  const taken = new Set<string>();
  for (const step of practiceLineMarkers(card)) {
    taken.add(`${step.x},${step.y}`);
    markers.push({
      x: step.x,
      y: step.y,
      text: String(step.number),
      color: step.player === 'black' ? 'rgba(17, 17, 17, 0.88)' : 'rgba(248, 248, 248, 0.95)',
      textColor: step.player === 'black' ? '#ffffff' : '#111111',
    });
  }
  const guess = session.guess;
  if (guess && !taken.has(`${guess.x},${guess.y}`)) {
    const solved = !!session.verdict && isPracticeSolved(session.verdict.kind);
    markers.push({ x: guess.x, y: guess.y, kind: 'circle', color: solved ? TONE.success : TONE.danger });
    taken.add(`${guess.x},${guess.y}`);
  }
  const played = card.played;
  if (played && !taken.has(`${played.x},${played.y}`)) {
    markers.push({ x: played.x, y: played.y, text: '×', color: 'rgba(229, 62, 62, 0.85)', textColor: '#ffffff' });
  }
  return markers;
}

export interface PracticeSessionViewProps {
  status: 'idle' | 'loading' | 'ready';
  started: boolean;
  cards: readonly PracticeCard[];
  card: PracticeCard | null;
  position: ReplayedPracticePosition | null;
  session: PracticeSessionState;
  now: number;
  location: PracticeStorageLocation | null;
  message: string | null;
  confirmingDelete: boolean;
  onGuess: (x: number, y: number) => void;
  onReveal: () => void;
  onRate: (outcome: PracticeOutcome) => void;
  onMore: () => void;
  onDelete: () => void;
  onExport: () => void;
  onImport: () => void;
  onClose: () => void;
}

/**
 * Everything the dialog draws, from plain props, so a test can render each
 * step of a session without stores or an engine.
 */
export const PracticeSessionView: React.FC<PracticeSessionViewProps> = ({
  status,
  started,
  cards,
  card,
  position,
  session,
  now,
  location,
  message,
  confirmingDelete,
  onGuess,
  onReveal,
  onRate,
  onMore,
  onDelete,
  onExport,
  onImport,
  onClose,
}) => {
  const asking = session.phase === 'asking' && !!card;
  const answered = session.phase === 'answered' && !!card;
  const evaluating = asking && !!session.pending;
  const size = card?.position.boardSize ?? 19;
  const suggested = suggestedPracticeOutcome(session.revealed ? null : session.verdict);
  const moreAvailable = useMemo(
    () => session.phase === 'done' && selectPracticeSession(cards, now, 1, new Set(session.asked)).length > 0,
    [cards, now, session.phase, session.asked],
  );
  const nextDue = useMemo(() => {
    const upcoming = cards.filter((item) => !isPracticeDue(item.schedule, now)).map((item) => item.schedule.dueAt);
    return upcoming.length ? describePracticeDue(Math.min(...upcoming), now) : null;
  }, [cards, now]);
  const solvedCount = session.results.filter((result) => result.solved).length;

  const rateButton = (outcome: PracticeOutcome) => {
    const label = outcome === 'good' ? 'Good' : 'Again';
    const when = card ? describePracticeDue(schedulePracticeOutcome(card.schedule, outcome, now).dueAt, now) : '';
    return (
      <button
        key={outcome}
        type="button"
        onClick={() => onRate(outcome)}
        // The verdict's suggestion is where focus lands, so Enter accepts it;
        // the other is one Tab away when the player disagrees.
        autoFocus={outcome === suggested}
        className={outcome === suggested ? primaryButton : secondaryButton}
        aria-label={`${label}: comes back ${when}`}
        data-practice-rate={outcome}
        data-practice-suggested={outcome === suggested ? 'true' : undefined}
      >
        <span className="flex flex-col items-center leading-tight">
          <span>{label}</span>
          <span className="text-[0.6875rem] font-normal text-[var(--ui-text-muted)]">{when}</span>
        </span>
      </button>
    );
  };

  let body: React.ReactNode;
  if (status !== 'ready' || !started) {
    body = <p className="p-6 text-center text-sm text-[var(--ui-text-muted)]">Loading your practice cards…</p>;
  } else if (cards.length === 0) {
    body = (
      <div className="space-y-2 p-6 text-center" data-practice-empty="true">
        <h3 className="font-semibold text-[var(--ui-text)]">No practice cards yet</h3>
        <p className="mx-auto max-w-sm text-sm text-[var(--ui-text-muted)]">
          A position you miss in a mistake drill is saved here, and so is any analyzed position you keep with
          “Remember this position” (the bookmark beside the candidate moves). Each comes back on a schedule until you know it.
        </p>
      </div>
    );
  } else if ((asking || answered) && card && position) {
    const toPlay = PLAYER_LABEL[card.position.toPlay];
    body = (
      <div className="space-y-3 p-4" data-practice-phase={evaluating ? 'evaluating' : session.phase}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-semibold text-[var(--ui-text)]" data-practice-prompt="true">
            {toPlay} to play. Find the best move.
          </p>
          <p className="text-xs text-[var(--ui-text-muted)]">
            Card {Math.min(session.index + 1, session.queue.length)} of {session.queue.length} · {describePracticeBox(card.schedule.box)}
          </p>
        </div>
        <p className="truncate text-xs text-[var(--ui-text-muted)]" title={describeSource(card)}>
          {card.origin === 'drill' ? 'Missed in a drill' : 'Remembered'} · {describeSource(card)}
        </p>
        <div className="mx-auto w-full max-w-[340px]">
          <StaticBoard
            board={position.board}
            lastMove={position.lastMove}
            markers={practiceMarkers(card, session)}
            onPointClick={asking && !evaluating ? onGuess : undefined}
            ariaLabel={`Practice position, ${toPlay} to play`}
          />
        </div>
        {/* One live region for every status the question passes through, so a
            screen reader hears the search start and its verdict land. */}
        <div aria-live="polite" className="min-h-5 text-sm" data-practice-status="true">
          {evaluating ? (
            <span className="text-[var(--ui-text-muted)]">{DRILL_EVALUATING_TEXT}</span>
          ) : answered ? (
            <div className="space-y-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-2)] p-3" data-practice-result="true">
              {session.verdict && !session.revealed ? (
                <div
                  className="font-semibold"
                  style={{
                    color: isPracticeSolved(session.verdict.kind)
                      ? TONE.success
                      : session.verdict.kind === 'better' ? TONE.warning : TONE.danger,
                  }}
                >
                  {practiceVerdictText(session.verdict)}
                </div>
              ) : (
                <div className="font-semibold text-[var(--ui-text)]">
                  The engine plays {card.line[0] ?? formatBoardMoveLabel(card.answers[0]!, size)}.
                </div>
              )}
              {card.played && (
                <div className="text-[var(--ui-text-muted)]">
                  In the game: {formatBoardMoveLabel(card.played, size)}, losing {card.played.pointsLost.toFixed(1)} points (×).
                </div>
              )}
              {card.line.length > 1 && (
                <div className="text-[var(--ui-text-muted)]">Engine line: <span className="font-mono">{card.line.slice(0, 8).join(' ')}</span></div>
              )}
              {session.notice && <div className="text-[var(--ui-text-muted)]">{session.notice}</div>}
            </div>
          ) : session.notice ? (
            <span className="text-[var(--ui-text-muted)]">{session.notice}</span>
          ) : null}
        </div>
      </div>
    );
  } else {
    const roundDone = session.results.length > 0;
    body = (
      <div className="space-y-3 p-6 text-center" data-practice-done="true">
        <h3 className="font-semibold text-[var(--ui-text)]">
          {roundDone ? `Round complete: ${solvedCount} of ${session.results.length} found` : 'Nothing due right now'}
        </h3>
        <p className="text-sm text-[var(--ui-text-muted)]">
          {moreAvailable
            ? 'More cards are due.'
            : nextDue
              ? `That is everything due. The next card comes back ${nextDue}.`
              : 'That is everything due.'}
        </p>
        {moreAvailable && (
          <button type="button" onClick={onMore} className={primaryButton} autoFocus data-practice-more="true">
            Practice 5 more
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="flex-1 overflow-y-auto">
        {location === 'memory' && status === 'ready' && (
          <p className="border-b border-[var(--ui-border)] px-4 py-2 text-xs text-[var(--ui-warning,#d69e2e)]" role="status">
            This browser is not letting the app store anything, so these cards will be gone after a reload. Export them to keep them.
          </p>
        )}
        {body}
        {message && (
          <p className="px-4 pb-3 text-center text-xs text-[var(--ui-text-muted)]" role="status" data-practice-message="true">
            {message}
          </p>
        )}
      </div>
      <div className="ui-bar flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ui-border)] px-4 py-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onExport}
            disabled={cards.length === 0}
            className={secondaryButton}
            title="Save every practice card to a JSON file"
          >
            <span className="inline-flex items-center gap-2"><FaDownload aria-hidden="true" /> Export</span>
          </button>
          <button type="button" onClick={onImport} className={secondaryButton} title="Add practice cards from a JSON file">
            <span className="inline-flex items-center gap-2"><FaUpload aria-hidden="true" /> Import</span>
          </button>
          {(asking || answered) && (
            <button
              type="button"
              onClick={onDelete}
              className={secondaryButton}
              aria-label={confirmingDelete ? 'Confirm: delete this card' : 'Delete this card'}
              data-practice-delete={confirmingDelete ? 'confirm' : 'ask'}
            >
              <span className="inline-flex items-center gap-2">
                <FaTrash aria-hidden="true" /> {confirmingDelete ? 'Delete for good?' : 'Delete'}
              </span>
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {asking && (
            <button type="button" onClick={onReveal} className={secondaryButton} data-practice-reveal="true">
              <span className="inline-flex items-center gap-2"><FaEye aria-hidden="true" /> Show answer</span>
            </button>
          )}
          {answered && (['again', 'good'] as const).map(rateButton)}
          {!asking && !answered && (
            <button type="button" onClick={onClose} className={secondaryButton}>Close</button>
          )}
        </div>
      </div>
    </>
  );
};

/**
 * Practice: the cards that are due, a few at a time. Each is asked with the
 * answer hidden, graded the way the drill grades -- a move the review never
 * searched gets a quick search of its own -- and rated Again or Good, which
 * the scheduler turns into when it comes back.
 *
 * Self-contained, on its own small board, rather than loading positions onto
 * the main one: a card outlives the game it came from, and practising should
 * not replace whatever the player has open.
 */
export const PracticeModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const close = useCallback(() => {
    useGameStore.getState().cancelGuessEvaluation('practice');
    onClose();
  }, [onClose]);
  useEscapeToClose(close);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tokenRef = useRef(0);

  const cards = usePracticeStore((state) => state.cards);
  const status = usePracticeStore((state) => state.status);
  const location = usePracticeStore((state) => state.location);

  const [session, dispatch] = useReducer(practiceSessionReducer, initialPracticeSession);
  const [started, setStarted] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Daily 5 as soon as the cards are read.
  useEffect(() => {
    let live = true;
    void usePracticeStore.getState().load().then(() => {
      if (!live) return;
      const at = Date.now();
      dispatch({ type: 'start', queue: selectPracticeSession(usePracticeStore.getState().cards, at).map((item) => item.id) });
      setNow(at);
      setStarted(true);
    });
    return () => {
      live = false;
      // A search still running belongs to a dialog that is gone.
      useGameStore.getState().cancelGuessEvaluation('practice');
    };
  }, []);

  const cardId = currentPracticeCardId(session);
  const card = useMemo(() => cards.find((item) => item.id === cardId) ?? null, [cards, cardId]);
  // Keyed by the position, not the card object, which changes when it is rated.
  const positionSource = card?.position;
  const position = useMemo(() => (positionSource ? replayPracticePosition(positionSource) : null), [positionSource]);

  const handleGuess = (x: number, y: number) => {
    if (!card || !position || session.phase !== 'asking' || session.pending) return;
    // A tap on a stone is a slip, not a guess.
    if (position.board[y]?.[x]) return;
    setConfirmingDelete(false);
    const point = { x, y };
    const immediate = practiceGuessIsImmediate(card, point);
    if (!immediate) {
      const legal = playGuess(position, point);
      if (!legal.ok) {
        dispatch({ type: 'illegal', message: illegalGuessText(legal.reason) });
        return;
      }
    }
    const token = ++tokenRef.current;
    dispatch({ type: 'guess', card, point, token });
    if (immediate) return;
    useGameStore
      .getState()
      .evaluateGuess({
        owner: 'practice',
        positionId: `practice:${card.id}`,
        position,
        guess: point,
        referenceScoreLead: card.bestScoreLead,
      })
      .then((evaluation) => dispatch({ type: 'evaluated', card, token, evaluation }))
      .catch((error: unknown) => {
        if (isAnalysisCanceled(error)) {
          dispatch({ type: 'evaluation-canceled', token });
          return;
        }
        const reason = error instanceof Error ? error.message : String(error);
        dispatch({ type: 'evaluation-failed', card, token, message: `Could not evaluate that move: ${reason}` });
      });
  };

  const handleReveal = () => {
    if (session.pending) useGameStore.getState().cancelGuessEvaluation('practice');
    setConfirmingDelete(false);
    dispatch({ type: 'reveal' });
  };

  const handleRate = (outcome: PracticeOutcome) => {
    if (!card) return;
    const at = Date.now();
    void usePracticeStore.getState().recordOutcome(card.id, outcome, at);
    dispatch({ type: 'rated', id: card.id, outcome });
    setNow(at);
    setConfirmingDelete(false);
  };

  const handleMore = () => {
    const at = Date.now();
    const queue = selectPracticeSession(usePracticeStore.getState().cards, at, undefined, new Set(session.asked));
    dispatch({ type: 'start', queue: queue.map((item) => item.id) });
    setNow(at);
    setMessage(null);
  };

  const handleDelete = () => {
    if (!card) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    setConfirmingDelete(false);
    if (session.pending) useGameStore.getState().cancelGuessEvaluation('practice');
    void usePracticeStore.getState().removeCard(card.id);
    dispatch({ type: 'removed', id: card.id });
    setMessage('Card deleted.');
  };

  const handleExport = () => {
    const at = Date.now();
    const blob = new Blob([serializePracticeCards(usePracticeStore.getState().cards, at)], { type: 'application/json' });
    setMessage(downloadBlob(blob, exportFilename(at)) ? 'Practice cards exported.' : 'This browser could not save the file.');
  };

  const handleImportFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;
    try {
      const { cards: incoming, skipped } = parsePracticeCardsFile(await file.text());
      const result = await usePracticeStore.getState().importCards(incoming);
      const parts = [`Imported ${result.added} new ${result.added === 1 ? 'card' : 'cards'}`];
      if (result.updated) parts.push(`updated ${result.updated}`);
      if (skipped) parts.push(`skipped ${skipped} that could not be read`);
      setMessage(`${parts.join(', ')}.`);
      setNow(Date.now());
    } catch (error) {
      setMessage(`Could not import: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom"
      onClick={close}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ui-panel flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="practice-title"
        data-practice-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="practice-title" className="text-lg font-semibold text-[var(--ui-text)]">
            Practice
          </h2>
          <button
            type="button"
            onClick={close}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label="Close practice"
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <PracticeSessionView
          status={status}
          started={started}
          cards={cards}
          card={card}
          position={position}
          session={session}
          now={now}
          location={location}
          message={message}
          confirmingDelete={confirmingDelete}
          onGuess={handleGuess}
          onReveal={handleReveal}
          onRate={handleRate}
          onMore={handleMore}
          onDelete={handleDelete}
          onExport={handleExport}
          onImport={() => fileInputRef.current?.click()}
          onClose={close}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={(event) => void handleImportFile(event.target.files)}
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
        />
      </div>
    </div>
  );
};

PracticeModal.displayName = 'PracticeModal';
