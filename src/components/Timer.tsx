import { gameEndedByPasses } from '../utils/button';
import React, { useEffect, useMemo, useState } from 'react';
import { FaPause, FaPlay } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { useT } from '../i18n/useT';
import {
  acquireSharedClockCursor,
  describeKaTrainClock,
  formatKaTrainClockSeconds,
  isGameClockStopped,
  releaseSharedClockCursor,
  stepKaTrainTimer,
  type KaTrainTimerDisplay,
} from '../utils/katrainTimer';
import { getAnimationNow } from '../utils/animationFrame';

const isClockStopped = (s: ReturnType<typeof useGameStore.getState>): boolean =>
  isGameClockStopped(s.currentNode, s.rootNode, gameEndedByPasses(s.moveHistory, s.settings.gameRules));

const TimerView: React.FC<{ variant?: 'default' | 'status' }> = ({ variant = 'default' }) => {
  const t = useT();
  const timerPaused = useGameStore((s) => s.timerPaused);
  const toggleTimerPaused = useGameStore((s) => s.toggleTimerPaused);
  const timerSettings = useGameStore(
    (s) => ({
      mainTimeMinutes: s.settings.timerMainTimeMinutes,
      byoLengthSeconds: s.settings.timerByoLengthSeconds,
      byoPeriods: s.settings.timerByoPeriods,
    }),
    shallow
  );

  const [display, setDisplay] = useState<KaTrainTimerDisplay>(() => ({
    timeSeconds: 0,
    periodsRemaining: null,
    timeout: false,
    isAiTurn: false,
  }));

  useEffect(() => {
    const isDisabled = timerSettings.mainTimeMinutes <= 0 && timerSettings.byoPeriods <= 0;
    if (isDisabled) return;

    // Shared, not per-instance: see acquireSharedClockCursor. Two clocks on
    // screen used to charge the game twice for the same seconds.
    const cursor = acquireSharedClockCursor();

    const tick = () => {
      const nowMs = getAnimationNow();
      const s = useGameStore.getState();

      if (cursor.lastUpdateMs <= 0) {
        cursor.lastUpdateMs = nowMs;
        cursor.lastUpdateNodeId = s.currentNode.id;
      }

      const isAiTurn = s.isAiPlaying && s.aiColor === s.currentPlayer;
      const stopped = isClockStopped(s);
      const periodsUsedForPlayer = s.timerPeriodsUsed[s.currentPlayer] ?? 0;
      const nodeTimeUsedSeconds = s.currentNode.timeUsedSeconds ?? 0;

      const result = stepKaTrainTimer({
        nowMs,
        lastUpdateMs: cursor.lastUpdateMs,
        lastUpdateNodeId: cursor.lastUpdateNodeId,
        currentNodeId: s.currentNode.id,
        currentNodeHasChildren: s.currentNode.children.length > 0,
        paused: s.timerPaused || stopped,
        isAiTurn,
        mainTimeMinutes: s.settings.timerMainTimeMinutes,
        byoLengthSeconds: s.settings.timerByoLengthSeconds,
        byoPeriods: s.settings.timerByoPeriods,
        currentPlayer: s.currentPlayer,
        mainTimeUsedSeconds: s.timerMainTimeUsedSeconds,
        nodeTimeUsedSeconds,
        periodsUsedForPlayer,
      });

      cursor.lastUpdateMs = result.lastUpdateMs;
      cursor.lastUpdateNodeId = result.lastUpdateNodeId;

      s.timerMainTimeUsedSeconds = result.mainTimeUsedSeconds;
      s.timerPeriodsUsed[s.currentPlayer] = result.periodsUsedForPlayer;
      s.currentNode.timeUsedSeconds = result.nodeTimeUsedSeconds;

      // A new object each tick re-rendered the clock 14 times a second with
      // nothing to show.
      const next = result.display;
      setDisplay((prev) =>
        prev.timeSeconds === next.timeSeconds &&
        prev.periodsRemaining === next.periodsRemaining &&
        prev.timeout === next.timeout &&
        prev.isAiTurn === next.isAiTurn
          ? prev
          : next
      );
    };

    // Tick only while the clock can move. Ticking every 70ms paused or not
    // woke a phone 14 times a second (twice, with two clocks on screen) to
    // show the same numbers; a paused or finished clock now ticks once when
    // what it shows can change -- a move, navigation, pause or resume.
    let id: number | null = null;
    const sync = () => {
      const s = useGameStore.getState();
      const shouldRun = !s.timerPaused && !isClockStopped(s);
      if (shouldRun && id === null) id = window.setInterval(tick, 70);
      else if (!shouldRun && id !== null) {
        window.clearInterval(id);
        id = null;
      }
    };
    tick();
    sync();
    const unsubscribe = useGameStore.subscribe((s, prev) => {
      if (
        s.currentNode === prev.currentNode &&
        s.timerPaused === prev.timerPaused &&
        s.currentPlayer === prev.currentPlayer &&
        s.isAiPlaying === prev.isAiPlaying &&
        s.aiColor === prev.aiColor &&
        s.treeVersion === prev.treeVersion
      ) return;
      // Nothing ticked while stopped, so the cursor still holds the moment
      // it stopped; charging from there would bill the whole pause on resume.
      if (id === null) cursor.lastUpdateMs = getAnimationNow();
      tick();
      sync();
    });
    return () => {
      unsubscribe();
      if (id !== null) window.clearInterval(id);
      releaseSharedClockCursor();
    };
  }, [timerSettings.mainTimeMinutes, timerSettings.byoLengthSeconds, timerSettings.byoPeriods]);

  const isTimerDisabled = timerSettings.mainTimeMinutes <= 0 && timerSettings.byoPeriods <= 0;
  const effectiveDisplay = isTimerDisabled
    ? { timeSeconds: 0, periodsRemaining: null, timeout: false, isAiTurn: false }
    : display;
  const timeText = useMemo(
    () => (isTimerDisabled ? t('timer.offShort') : formatKaTrainClockSeconds(effectiveDisplay.timeSeconds)),
    [effectiveDisplay.timeSeconds, isTimerDisabled, t]
  );
  const timeLabel = describeKaTrainClock(effectiveDisplay, isTimerDisabled, t.locale);
  const pauseLabel = timerPaused ? t('timer.resume') : t('timer.pause');

  const timeoutClass = isTimerDisabled
    ? 'text-[var(--ui-text-muted)]'
    : effectiveDisplay.timeout
      ? 'text-[var(--ui-danger)]'
      : 'text-[var(--ui-text)]';
  const compactTimeoutClass = isTimerDisabled
    ? 'text-[var(--ui-text-muted)]'
    : effectiveDisplay.timeout
      ? 'text-[var(--ui-danger)]'
      : 'text-[var(--ui-text)]';

  if (variant === 'status') {
    // A status chip reading "Off" is noise next to the game facts — a game
    // with no time control simply has no clock.
    if (isTimerDisabled) return null;
    return (
      <div className="status-bar-timer">
        <div
          className={['status-bar-item font-mono', compactTimeoutClass].join(' ')}
          title={effectiveDisplay.isAiTurn ? t('timer.aiToPlay') : timeLabel}
          aria-label={timeLabel}
          data-timer-timeout={effectiveDisplay.timeout ? 'true' : undefined}
        >
          {timeText}
          {effectiveDisplay.periodsRemaining !== null ? ` ×${effectiveDisplay.periodsRemaining}` : ''}
        </div>
        <button
          type="button"
          className="status-bar-button"
          onClick={() => toggleTimerPaused()}
          title={pauseLabel}
          aria-label={pauseLabel}
        >
          {timerPaused ? <FaPlay size={10} /> : <FaPause size={10} />}
        </button>
      </div>
    );
  }

  return (
    <div className="ui-surface border border-[var(--ui-border)] rounded px-4 py-3 flex items-center gap-3">
      <div className="flex items-baseline gap-2 font-mono">
        <div
          className={['text-2xl leading-none', timeoutClass].join(' ')}
          title={effectiveDisplay.isAiTurn ? t('timer.aiToPlay') : timeLabel}
          aria-label={timeLabel}
          data-timer-timeout={effectiveDisplay.timeout ? 'true' : undefined}
        >
          {timeText}
        </div>
        {!isTimerDisabled && effectiveDisplay.periodsRemaining !== null && (
          <div className={['text-sm leading-none', timeoutClass].join(' ')}>
            × {effectiveDisplay.periodsRemaining}
          </div>
        )}
      </div>

      {!isTimerDisabled && (
        <div className="ml-auto">
          <button
            type="button"
            className={[
              'h-10 w-10 flex items-center justify-center rounded border',
              'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text)] hover:bg-[var(--ui-surface)]',
            ].join(' ')}
            onClick={() => toggleTimerPaused()}
            title={pauseLabel}
            aria-label={pauseLabel}
          >
            {timerPaused ? <FaPlay /> : <FaPause />}
          </button>
        </div>
      )}
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const Timer = React.memo(TimerView);
