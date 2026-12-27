import { lessonModel } from '../utils/playOut';
import { PlayOutPanel } from './PlayOutPanel';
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
import type { PracticeStorageLocation } from '../utils/practiceCardStorage';
import {
  DEFAULT_PRACTICE_SET,
  PRACTICE_SET_SIZES,
  describePracticeSet,
  loadPracticeSetPreference,
  matchesPracticeSet,
  practiceSetOptions,
  resolvePracticeSet,
  savePracticeSetPreference,
  selectPracticeSet,
  type PracticeSetFilter,
} from '../utils/practiceDailySet';
import { useStudyDialogs } from '../store/studyDialogsStore';
import { useT } from '../i18n/useT';
import type { Translator } from '../i18n/translate';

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

/** Where a card came from, ahead of its game and move. */
const describeOrigin = (t: Translator, card: PracticeCard): string => {
  if (card.origin === 'drill') return t('practice.origin.drill');
  if (card.origin === 'own-game' && !card.evidence) return t('playOut.source');
  if (card.origin === 'own-game') return t(card.played ? 'practice.origin.ownGameMissed' : 'practice.origin.ownGameOnly');
  return t('practice.origin.remembered');
};

/** The game's title and date as recorded (content), then the move. */
const describeSource = (t: Translator, card: PracticeCard): string => {
  const parts = [card.source.title];
  if (card.source.date) parts.push(card.source.date);
  parts.push(t('practice.source.move', { move: card.source.moveNumber }));
  return parts.join(' · ');
};

/** A message with its `{slot}` drawn as an element of its own, so the value can take its own style. */
const SLOT_MARK = '\u0000';
const withSlot = (message: string, slot: React.ReactNode): React.ReactNode => {
  const [before, after = ''] = message.split(SLOT_MARK);
  return <>{before}{slot}{after}</>;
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
  onPlayOut?: () => void;
  onGuess: (x: number, y: number) => void;
  onReveal: () => void;
  onRate: (outcome: PracticeOutcome) => void;
  onMore: () => void;
  onDelete: () => void;
  onExport: () => void;
  onImport: () => void;
  onClose: () => void;
  /** The set this round is drawn from; the plain daily five when absent. */
  setFilter?: PracticeSetFilter;
  /** Steering the set, offered between rounds. */
  onSetChange?: (filter: PracticeSetFilter) => void;
  onStartSet?: () => void;
}

const setSelectClass = 'min-h-11 w-full rounded-lg border ui-input px-2 py-1 text-sm text-[var(--ui-text)] desktop-shell:min-h-8';

/** Count, topic and game for the next round. */
const PracticeSetBar: React.FC<{
  cards: readonly PracticeCard[];
  filter: PracticeSetFilter;
  now: number;
  onChange: (filter: PracticeSetFilter) => void;
  onStart?: () => void;
}> = ({ cards, filter, now, onChange, onStart }) => {
  const t = useT();
  const canStart = cards.some(card => matchesPracticeSet(card, filter)
    && (filter.tag || filter.gameId || isPracticeDue(card.schedule, now)));
  const options = useMemo(() => practiceSetOptions(cards, t.locale, filter), [cards, t.locale, filter]);
  return (
    <div className="space-y-2 border-b border-[var(--ui-border)] px-4 py-3 text-left" data-practice-set="true">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="block text-xs text-[var(--ui-text-muted)]">
          {t('practice.set.cards')}
          <select
            className={setSelectClass}
            value={filter.size}
            onChange={(event) => onChange({ ...filter, size: Number(event.target.value) })}
            data-practice-set-size="true"
          >
            {PRACTICE_SET_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <label className="block text-xs text-[var(--ui-text-muted)]">
          {t('practice.set.topic')}
          <select
            className={setSelectClass}
            value={filter.tag ?? ''}
            onChange={(event) => onChange({ ...filter, tag: event.target.value || null })}
            data-practice-set-topic="true"
          >
            <option value="">{t('practice.set.allTopics')}</option>
            {options.topics.map((topic) => (
              <option key={topic.tag} value={topic.tag} disabled={!topic.count}>{topic.label} ({topic.count})</option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-[var(--ui-text-muted)]">
          {t('practice.set.game')}
          <select
            className={setSelectClass}
            value={filter.gameId ?? ''}
            onChange={(event) => onChange({ ...filter, gameId: event.target.value || null })}
            disabled={options.games.length === 0}
            data-practice-set-game="true"
          >
            <option value="">{t('practice.set.allGames')}</option>
            {options.games.map((game) => (
              <option key={game.gameId} value={game.gameId} disabled={!game.count}>{game.title} ({game.count})</option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--ui-text-muted)]">{describePracticeSet(filter, options, t.locale)}</p>
        {onStart && (
          <button type="button" onClick={onStart} disabled={!canStart} className={secondaryButton} data-practice-set-start="true">
            {t('practice.set.start')}
          </button>
        )}
      </div>
    </div>
  );
};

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
  onPlayOut,
  onGuess,
  onReveal,
  onRate,
  onMore,
  onDelete,
  onExport,
  onImport,
  onClose,
  setFilter = DEFAULT_PRACTICE_SET,
  onSetChange,
  onStartSet,
}) => {
  const t = useT();
  const asking = session.phase === 'asking' && !!card;
  const answered = session.phase === 'answered' && !!card;
  const evaluating = asking && !!session.pending;
  const size = card?.position.boardSize ?? 19;
  const suggested = suggestedPracticeOutcome(session.revealed ? null : session.verdict);
  const more = useMemo(
    () => session.phase === 'done' ? selectPracticeSet(cards, now, setFilter, new Set(session.asked)) : [],
    [cards, now, session.phase, session.asked, setFilter],
  );
  const nextDue = useMemo(() => {
    const upcoming = cards.filter((item) => matchesPracticeSet(item, setFilter) && !isPracticeDue(item.schedule, now)).map((item) => item.schedule.dueAt);
    return upcoming.length ? describePracticeDue(Math.min(...upcoming), now, t.locale) : null;
  }, [cards, now, t.locale, setFilter]);
  const solvedCount = session.results.filter((result) => result.solved).length;

  const rateButton = (outcome: PracticeOutcome) => {
    const label = t(outcome === 'good' ? 'practice.rate.good' : 'practice.rate.again');
    const when = card ? describePracticeDue(schedulePracticeOutcome(card.schedule, outcome, now).dueAt, now, t.locale) : '';
    return (
      <button
        key={outcome}
        type="button"
        onClick={() => onRate(outcome)}
        // The verdict's suggestion is where focus lands, so Enter accepts it;
        // the other is one Tab away when the player disagrees.
        autoFocus={outcome === suggested}
        className={outcome === suggested ? primaryButton : secondaryButton}
        aria-label={t('practice.rate.label', { label, when })}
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
    body = <p className="p-6 text-center text-sm text-[var(--ui-text-muted)]">{t('practice.dialog.loading')}</p>;
  } else if (!cards.some(item => !item.suspended)) {
    body = (
      <div className="space-y-2 p-6 text-center" data-practice-empty="true">
        <h3 className="font-semibold text-[var(--ui-text)]">{t('practice.dialog.emptyTitle')}</h3>
        <p className="mx-auto max-w-sm text-sm text-[var(--ui-text-muted)]">{t('practice.dialog.emptyBody')}</p>
      </div>
    );
  } else if ((asking || answered) && card && position) {
    const black = card.position.toPlay === 'black';
    body = (
      <div className="space-y-3 p-4" data-practice-phase={evaluating ? 'evaluating' : session.phase}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-semibold text-[var(--ui-text)]" data-practice-prompt="true">
            <span className="lesson-stone" data-side={card.position.toPlay} aria-hidden="true" />
            {t(black ? 'practice.prompt.black' : 'practice.prompt.white')}
          </p>
          <p className="text-xs text-[var(--ui-text-muted)]">
            {t('practice.counter', {
              index: Math.min(session.index + 1, session.queue.length),
              total: session.queue.length,
              box: describePracticeBox(card.schedule.box, t.locale),
            })}
          </p>
        </div>
        <div className="practice-position" aria-hidden="true">
          <span style={{ width: `${Math.min(100, (session.index + 1) * 100 / Math.max(1, session.queue.length))}%` }} />
        </div>
        <p className="text-xs break-words text-[var(--ui-text-muted)]" title={describeSource(t, card)}>
          {describeOrigin(t, card)} · {describeSource(t, card)}
        </p>
        <div className="mx-auto w-full max-w-[340px]">
          <StaticBoard
            board={position.board}
            lastMove={position.lastMove}
            markers={practiceMarkers(card, session)}
            onPointClick={asking && !evaluating ? onGuess : undefined}
            ariaLabel={t(black ? 'practice.board.black' : 'practice.board.white')}
          />
        </div>
        {/* One live region for every status the question passes through, so a
            screen reader hears the search start and its verdict land. */}
        <div aria-live="polite" className="min-h-5 text-sm" data-practice-status="true">
          {evaluating ? (
            <span className="text-[var(--ui-text-muted)]">{t('drill.evaluating')}</span>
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
                  {practiceVerdictText(session.verdict, t.locale)}
                </div>
              ) : (
                <div className="font-semibold text-[var(--ui-text)]">
                  {t('practice.answer.enginePlays', { move: card.line[0] ?? formatBoardMoveLabel(card.answers[0]!, size) })}
                </div>
              )}
              {card.played && (
                <div className="text-[var(--ui-text-muted)]">
                  {t('practice.answer.inGame', {
                    move: formatBoardMoveLabel(card.played, size),
                    points: card.played.pointsLost.toFixed(1),
                  })}
                </div>
              )}
              {card.line.length > 1 && (
                <div className="text-[var(--ui-text-muted)]">
                  {withSlot(
                    t('practice.answer.engineLine', { line: SLOT_MARK }),
                    <span className="font-mono">{card.line.slice(0, 8).join(' ')}</span>,
                  )}
                </div>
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
    const hasMatches = cards.some(item => matchesPracticeSet(item, setFilter));
    const title = session.results.length
      ? t('practice.done.round', { solved: solvedCount, total: session.results.length })
      : hasMatches && !more.length ? t('practice.done.nothingDue') : null;
    // A custom set can include future cards, even when nothing is due.
    const showMore = more.length > 0 && session.asked.length > 0;
    let summary: string | null = null;
    if (!hasMatches) summary = t('practice.message.noMatch');
    else if (!more.length) summary = nextDue ? t('practice.done.allDueNext', { when: nextDue }) : t('practice.done.allDue');
    else if (showMore && more.some(card => isPracticeDue(card.schedule, now))) summary = t('practice.done.moreDue');
    body = (title || summary || showMore) && (
      <div className="space-y-3 p-6 text-center" data-practice-done="true">
        {title && <h3 className="font-semibold text-[var(--ui-text)]">{title}</h3>}
        {summary && <p className="text-sm text-[var(--ui-text-muted)]" role="status">{summary}</p>}
        {showMore && (
          <button type="button" onClick={onMore} className={primaryButton} autoFocus data-practice-more="true">
            {t('practice.done.more', { count: more.length })}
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
            {t('practice.dialog.storageWarning')}
          </p>
        )}
        {onSetChange && status === 'ready' && started && cards.some(item => !item.suspended) && !asking && !answered && (
          <PracticeSetBar cards={cards} now={now} filter={setFilter} onChange={onSetChange} onStart={onStartSet} />
        )}
        {body}
        {message && (
          <p className="px-4 pb-3 text-center text-xs text-[var(--ui-text-muted)]" role="status" data-practice-message="true">
            {message}
          </p>
        )}
      </div>
      <div className="ui-bar flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ui-border)] px-4 py-3">
        <details className="min-w-0">
          <summary className="cursor-pointer py-3 text-sm text-[var(--ui-text-muted)]">{t('playOut.more')}</summary>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onExport}
              disabled={cards.length === 0}
              className={secondaryButton}
              title={t('practice.export.title')}
            >
              <span className="inline-flex items-center gap-2"><FaDownload aria-hidden="true" /> {t('practice.export')}</span>
            </button>
            <button type="button" onClick={onImport} className={secondaryButton} title={t('practice.import.title')}>
              <span className="inline-flex items-center gap-2"><FaUpload aria-hidden="true" /> {t('practice.import')}</span>
            </button>
            {(asking || answered) && (
              <button
                type="button"
                onClick={onDelete}
                className={secondaryButton}
                aria-label={t(confirmingDelete ? 'practice.delete.confirmLabel' : 'practice.delete.label')}
                data-practice-delete={confirmingDelete ? 'confirm' : 'ask'}
              >
                <span className="inline-flex items-center gap-2">
                  <FaTrash aria-hidden="true" /> {t(confirmingDelete ? 'practice.delete.confirm' : 'practice.delete')}
                </span>
              </button>
            )}
          </div>
        </details>
        <div className="flex flex-wrap gap-2">
          {asking && !evaluating && onPlayOut && (
            <button type="button" className={primaryButton} onClick={onPlayOut} data-practice-lesson="true">{t('playOut.title')}</button>
          )}
          {asking && (
            <button type="button" onClick={onReveal} className={secondaryButton} data-practice-reveal="true">
              <span className="inline-flex items-center gap-2"><FaEye aria-hidden="true" /> {t('practice.showAnswer')}</span>
            </button>
          )}
          {answered && (['again', 'good'] as const).map(rateButton)}
          {!asking && !answered && (
            <button type="button" onClick={onClose} className={secondaryButton}>{t('common.close')}</button>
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
  const t = useT();
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tokenRef = useRef(0);

  const cards = usePracticeStore((state) => state.cards);
  const status = usePracticeStore((state) => state.status);
  const location = usePracticeStore((state) => state.location);

  const [chosenLesson, setLesson] = useState<PracticeCard | null>(null);
  const [session, dispatch] = useReducer(practiceSessionReducer, initialPracticeSession);
  const [started, setStarted] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // The set asked for ("Drill this game"), else the count and topic last chosen.
  const [setFilter, setSetFilter] = useState<PracticeSetFilter>(() =>
    resolvePracticeSet(useStudyDialogs.getState().takePracticeSet(), loadPracticeSetPreference()));
  // What the first round is drawn from; later rounds read `setFilter`.
  const initialSetRef = useRef(setFilter);

  // The daily set as soon as the cards are read.
  useEffect(() => {
    let live = true;
    void usePracticeStore.getState().load().then(() => {
      if (!live) return;
      const at = Date.now();
      dispatch({ type: 'start', queue: selectPracticeSet(usePracticeStore.getState().cards, at, initialSetRef.current).map((item) => item.id) });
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
  // Never compare an old answer with a guess searched by another network.
  const model = useGameStore(state => lessonModel(state.settings));
  const stale = !!card?.evidence && card.evidence.model !== model;
  const lesson = chosenLesson ?? (stale && session.phase === 'asking' ? card : null);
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
    const legal = playGuess(position, point);
    if (!legal.ok) {
      dispatch({ type: 'illegal', message: illegalGuessText(legal.reason, t.locale) });
      return;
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
        dispatch({ type: 'evaluation-failed', card, token, message: t('practice.message.evaluateFailed', { reason }) });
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
    const queue = selectPracticeSet(usePracticeStore.getState().cards, at, setFilter, new Set(session.asked));
    dispatch({ type: 'start', queue: queue.map((item) => item.id) });
    setNow(at);
    setMessage(null);
  };

  const handleSetChange = (filter: PracticeSetFilter) => {
    setSetFilter(filter);
    savePracticeSetPreference(filter);
  };

  const handleStartSet = () => {
    const at = Date.now();
    const queue = selectPracticeSet(usePracticeStore.getState().cards, at, setFilter);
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
    setMessage(t('practice.message.deleted'));
  };

  const handleExport = () => {
    const at = Date.now();
    const blob = new Blob([serializePracticeCards(usePracticeStore.getState().cards, at)], { type: 'application/json' });
    setMessage(t(downloadBlob(blob, exportFilename(at)) ? 'practice.message.exported' : 'practice.message.saveFailed'));
  };

  const handleImportFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;
    try {
      const { cards: incoming, skipped } = parsePracticeCardsFile(await file.text(), Date.now(), t.locale);
      const { added, updated } = await usePracticeStore.getState().importCards(incoming);
      setMessage(
        updated && skipped
          ? t.plural('practice.message.importedUpdatedSkipped', added, { count: added, updated, skipped })
          : updated
            ? t.plural('practice.message.importedUpdated', added, { count: added, updated })
            : skipped
              ? t.plural('practice.message.importedSkipped', added, { count: added, skipped })
              : t.plural('practice.message.imported', added, { count: added }),
      );
      setNow(Date.now());
    } catch (error) {
      setMessage(t('practice.message.importFailed', { reason: error instanceof Error ? error.message : String(error) }));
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
            {t(lesson ? 'playOut.title' : 'practice.dialog.title')}
          </h2>
          <button
            type="button"
            onClick={close}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('practice.dialog.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        {lesson ? (
          <PlayOutPanel key={lesson.id} card={lesson} onClose={() => {
            if (stale || usePracticeStore.getState().cards.find(c => c.id === lesson.id)?.suspended)
              dispatch({ type: 'removed', id: lesson.id });
            setLesson(null);
          }} onRate={(outcome, solved) => {
            dispatch({ type: 'lesson', id: lesson.id, outcome, solved });
            setLesson(null);
            setNow(Date.now());
          }} />
        ) : <PracticeSessionView
          onPlayOut={() => setLesson(card)}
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
          setFilter={setFilter}
          onSetChange={handleSetChange}
          onStartSet={handleStartSet}
        />}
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
