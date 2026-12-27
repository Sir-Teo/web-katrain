import { useEffect, useMemo, useRef, useState } from 'react';
import { FaCheck, FaChevronLeft, FaChevronRight, FaRedoAlt, FaTimes } from 'react-icons/fa';
import { useT } from '../i18n/useT';
import { useGameStore } from '../store/gameStore';
import { usePracticeStore } from '../store/practiceStore';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { replayPracticePosition, type PracticeCard } from '../utils/practiceCards';
import { gtpLabel, lineTactics, parseGtpPoint } from '../utils/momentExplanation';
import { DRILL_CLOSE_ENOUGH_LOSS } from '../utils/mistakeDrill';
import { moveLabelGap } from '../utils/moveLabels';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import { playGuess, illegalGuessText, type EnginePosition } from '../utils/guessPosition';
import { checkLesson, evaluateDecision, followCandidates, lessonSearch, replayLine, selectReply,
  type LessonSearch, type Point } from '../utils/playOut';
import type { LessonAttempt } from '../utils/lessonRecord';
import type { PracticeOutcome } from '../utils/practiceScheduler';
import { StaticBoard } from './StaticBoard';

const button = 'min-h-11 rounded-lg border border-[var(--ui-border)] px-3 text-sm font-semibold not-disabled:hover:bg-[var(--ui-surface-2)] disabled:opacity-40';
const primary = 'min-h-11 rounded-lg bg-[var(--ui-accent)] px-4 text-sm font-semibold text-[var(--ui-accent-contrast)]';

type Follow = {
  position: EnginePosition;
  choices: NonNullable<ReturnType<typeof followCandidates>>;
  first: boolean;
  improved: boolean;
  reply: string;
  point: Point;
};
type Line = 'original' | 'example' | 'attempt' | 'continuation';
type PanelProps = {
  card: PracticeCard;
  assisted?: boolean;
  onClose: () => void;
  onRate?: (outcome: PracticeOutcome, solved: boolean | null) => void;
};

/** No writes to the main game. Even the comparison boards are replayed on
 * the card's own history, so a user can close this at any point. */
export function PlayOutPanel({ card: initialCard, onClose, onRate, assisted: seen = false }: PanelProps) {
  // Keep the question fixed for this attempt. Suspending a disputed card
  // updates the deck and would otherwise start its verification all over again.
  const [card] = useState(initialCard);
  const t = useT();
  const start = useMemo(() => replayPracticePosition(card.position), [card.position]);
  const engine = useRef<LessonSearch | null>(null);
  const [verified, setVerified] = useState<PracticeCard | null>(null);
  const [pending, setPending] = useState(true);
  const [follow, setFollow] = useState<Follow | null>(null);
  const [attempt, setAttempt] = useState<LessonAttempt | null>(null);
  const [played, setPlayed] = useState<string[]>([]);
  const [line, setLine] = useState<Line | null>(null);
  const [step, setStep] = useState(1);
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [ungraded, setUngraded] = useState(false);
  const [assisted, setAssisted] = useState(seen);

  useEffect(() => {
    if (!start) return;
    const { settings, engineBackend } = useGameStore.getState();
    const task = lessonSearch(settings, false, engineBackend);
    engine.current = task;
    const check = async () => {
      try {
        const minimum = moveLabelGap(getEffectiveEvalThresholds(settings));
        const checked = await checkLesson(card, start, task, minimum);
        if (engine.current !== task) return;
        if (!checked) {
          setLine('example');
          setUngraded(true);
          if (card.origin === 'own-game') void usePracticeStore.getState().suspend(card);
        }
        setVerified(checked);
      } catch {
        if (engine.current !== task) return;
        setLine('example');
        setUngraded(true);
      } finally {
        if (engine.current === task) setPending(false);
      }
    };
    void check();
    return () => {
      engine.current = null;
      task.cancel();
    };
  }, [card, start, retry]);

  if (!start) return <button type="button" className={button} onClick={onClose}>{t('common.close')}</button>;
  const size = start.board.length;
  const label = (point: Point) => gtpLabel(point, size);
  const source = verified ?? card;
  const original = source.played ? [label(source.played), ...(source.evidence?.replyLine ?? [])] : [];
  const example = source.line.length ? source.line : source.answers.slice(0, 1).map(label);
  const continuation = follow ? [...played.slice(0, 2), ...(follow.choices.top.pv?.length
    ? follow.choices.top.pv : [label(follow.choices.top)])] : [];
  const lines = { original, attempt: played, example, continuation };
  const frames = replayLine(start, line ? lines[line] : []);
  const index = Math.min(step, frames.length - 1);
  const navigateLine = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!line || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.nativeEvent.isComposing) return;
    const end = frames.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = Math.max(0, index - 1); break;
      case 'ArrowRight': next = Math.min(end, index + 1); break;
      case 'Home': next = 0; break;
      case 'End': next = end; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    setStep(next);
  };
  const current = frames[index]!;
  const pendingFrame = !line && pending && played.length ? replayLine(start, played).at(-1) : undefined;
  const visible = line ? current.position : pendingFrame?.position ?? follow?.position ?? start;
  const last = line ? current.point : pendingFrame?.point ?? follow?.point ?? start.lastMove;
  const event = line && index > 0
    ? lineTactics(frames[index - 1]!.position.board, frames[index - 1]!.position.currentPlayer, [lines[line][index - 1]!])[0]
    : undefined;
  const highlight = event && parseGtpPoint(event.at, size);
  const compare = (which: Line) => {
    if (!line) {
      engine.current?.cancel();
      engine.current = null;
      setPending(false);
      setAssisted(true);
    }
    setStep(previous => which === 'continuation' ? 3 : line ? previous : 1);
    setLine(which);
    setNotice('');
  };

  const guess = async (x: number, y: number) => {
    const task = engine.current;
    if (!task || !verified || line || pending) return;
    const point = { x, y };
    const legal = playGuess(visible, point);
    if (!legal.ok) {
      setNotice(illegalGuessText(legal.reason, t.locale));
      return;
    }
    const path = [...played, label(point)];
    setPlayed(path);
    setNotice('');
    setPending(true);
    // One deadline covers both the reply and the new position after it.
    const deadline = setTimeout(() => {
      if (task !== engine.current) return;
      task.cancel();
      engine.current = null;
      setPending(false);
      setUngraded(true);
      setLine('attempt');
      setStep(path.length);
    }, 3000);
    try {
      const known = follow?.choices.moves.find(m => m.x === x && m.y === y);
      if (follow && known) {
        setAttempt({ first: follow.first, firstMove: path[0], follow: known.pointsLost <= DRILL_CLOSE_ENOUGH_LOSS, reply: follow.reply });
        setStep(3);
        setLine('attempt');
        return;
      }
      const result = await evaluateDecision(visible, point, follow?.choices.moves ?? verified.candidates,
        follow?.choices.top.scoreLead ?? verified.bestScoreLead, task.search);
      if (task !== engine.current) return;
      if (!result) throw new Error('No evaluation');
      if (follow) {
        setAttempt({ first: follow.first, firstMove: path[0], follow: result.solved, reply: follow.reply });
        setStep(3);
        setLine('attempt');
        return;
      }
      const previous = card.history && card.history.lastFirstMove === path[0] ? card.history.lastReply : undefined;
      const reply = selectReply(result.position, result.result, previous);
      if (!reply) throw new Error('No reply');
      const answer = playGuess(result.position, reply);
      if (!answer.ok) throw new Error('Illegal reply');
      const next = await task.search(answer.position);
      if (task !== engine.current) return;
      const choices = followCandidates(answer.position, next);
      if (!choices) throw new Error('No continuation');
      setPlayed([...path, label(reply)]);
      const replayedMistake = verified.played?.x === x && verified.played.y === y;
      const improved = !!verified.played && !replayedMistake && result.loss <= verified.played.pointsLost - DRILL_CLOSE_ENOUGH_LOSS;
      setFollow({ position: answer.position, choices, first: !replayedMistake && result.solved,
        improved, reply: label(reply), point: reply });
    } catch {
      if (task !== engine.current) return;
      setUngraded(true);
      setLine('attempt');
      setStep(path.length);
    } finally {
      clearTimeout(deadline);
      if (task === engine.current) setPending(false);
    }
  };

  const save = (outcome?: PracticeOutcome) => {
    if (!verified || !attempt) return;
    void usePracticeStore.getState().saveLesson(verified, assisted ? null : attempt, !outcome, outcome);
    if (outcome && onRate) onRate(outcome, assisted ? null : attempt.first && attempt.follow);
    else onClose();
  };
  const prompt = pending ? t('playOut.checking') : ungraded ? t('playOut.uncertain')
    : line ? t('playOut.compare') : follow ? t('playOut.second', { reply: follow.reply })
      : t('playOut.first', { side: t(start.currentPlayer === 'black' ? 'common.black' : 'common.white') });

  const resultTag = (name: string, solved: boolean, improved = false) => (
    <span className="lesson-result" data-found={solved}>
      {name}
      <b>
        {solved ? <FaCheck aria-hidden="true" /> : <FaRedoAlt aria-hidden="true" />}
        {t(solved ? 'playOut.found' : improved ? 'playOut.improved' : 'playOut.review')}
      </b>
    </span>
  );
  return (
    <div className="space-y-3 overflow-y-auto p-4 text-[var(--ui-text)]"
      onKeyDown={navigateLine}
      data-play-out={line ? 'compare' : pending ? 'checking' : follow ? 'second' : 'first'}>
      <div className="flex items-baseline justify-between gap-2 text-xs text-[var(--ui-text-muted)]">
        <span className="truncate" title={source.source.title}>{source.source.title}</span>
        <span className="shrink-0">{t('practice.source.move', { move: source.source.moveNumber })}</span>
      </div>
      <div className="lesson-prompt">
        {!line && <span className="lesson-stone" data-side={start.currentPlayer} aria-hidden="true" />}
        <p role="status" className="text-sm font-semibold">{notice || prompt}</p>
        {!line && (
          <span className="lesson-steps" aria-hidden="true">
            <span className="active" />
            <span className={follow ? 'active' : ''} />
          </span>
        )}
      </div>
      <div className="lesson-board mx-auto w-full max-w-[min(46dvh,420px)]">
        <StaticBoard board={visible.board} lastMove={last} showCoordinates ariaLabel={prompt}
          markers={highlight ? [{ ...highlight, kind: 'circle', color: '#e16820' }] : []}
          onPointClick={line || pending ? undefined : guess} />
      </div>
      {line ? (
        <>
          {attempt && (
            <div className="grid grid-cols-2 gap-2" role="status" data-lesson-result="true">
              {resultTag(t('playOut.start'), attempt.first, follow?.improved)}
              {resultTag(t('playOut.follow'), attempt.follow)}
            </div>
          )}
          <div className="lesson-lines" role="group" aria-label={t('playOut.compare')}>
            {(['original', 'attempt', 'example', 'continuation'] as const).filter(id => lines[id].length).map(id =>
              <button type="button" key={id} className={line === id ? primary : button} aria-pressed={line === id}
                onClick={() => compare(id)}>{t(`playOut.${id}`)}</button>)}
          </div>
          <div className="lesson-navigation flex items-center justify-center gap-4">
            <button type="button" className={button} aria-label={t('playOut.prev')} disabled={!index}
              onClick={() => setStep(index - 1)}><FaChevronLeft aria-hidden="true" /></button>
            <span className="font-mono text-sm" aria-live="polite" aria-atomic="true">{index} / {frames.length - 1} · {last ? label(last) : '—'}</span>
            <button type="button" className={button} aria-label={t('playOut.next')} disabled={index === frames.length - 1}
              onClick={() => setStep(index + 1)}><FaChevronRight aria-hidden="true" /></button>
          </div>
          <div className="lesson-note text-center text-sm" aria-live="polite">
            {line === 'original' && index >= 2 && <p className="text-xs">{t('playOut.exampleReply')}</p>}
            {event?.kind === 'capture' ? t('playOut.capture', { move: event.move, count: event.stones })
              : event ? t('playOut.atari', { move: event.move, at: event.at }) : null}
          </div>
          {verified?.evidence && <div className="text-center text-xs text-[var(--ui-text-muted)]">
            {t('playOut.sample', { count: verified.evidence.before })}
          </div>}
          <div className="lesson-actions flex flex-wrap justify-end gap-2">
            <button type="button" className={button} onClick={() => {
              setStep(1); setLine(null); setAssisted(true); setUngraded(false); setAttempt(null);
              setFollow(null); setPlayed([]); setPending(true); setRetry(n => n + 1);
            }}>{t('review.action.tryAgain')}</button>
            <button type="button" className={button} onClick={onClose}>{t('review.done')}</button>
            {attempt && (onRate ? (['again', 'good'] as const).map(outcome => (
              <button key={outcome} type="button" className={button}
                onClick={() => save(outcome)}>{t(`practice.rate.${outcome}`)}</button>
            )) : <button type="button" className={primary} onClick={() => save()}>{t('playOut.tomorrow')}</button>)}
          </div>
        </>
      ) : (
        <div className="flex justify-end gap-2">
          <button type="button" className={button} onClick={() => compare('example')}>{t('playOut.compare')}</button>
          <button type="button" className={button} onClick={onClose}>{t('review.closeAction')}</button>
        </div>
      )}
    </div>
  );
}

export function PlayOutDialog({ card, onClose, assisted }: PanelProps) {
  const t = useT();
  const ref = useInitialDialogFocus<HTMLDivElement>();
  useEscapeToClose(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom" onClick={onClose}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="lesson-title"
        className="ui-panel flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-lg border shadow-xl"
        onClick={e => e.stopPropagation()}>
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-2">
          <h2 id="lesson-title" className="text-lg font-semibold text-[var(--ui-text)]">{t('playOut.title')}</h2>
          <button type="button" className="ui-control grid place-items-center" aria-label={t('common.close')} onClick={onClose}><FaTimes /></button>
        </div>
        <PlayOutPanel key={card.id} card={card} assisted={assisted} onClose={onClose} />
      </div>
    </div>
  );
}
