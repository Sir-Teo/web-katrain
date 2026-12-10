import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { areEngineHintsHidden } from '../utils/readFirst';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import type { CandidateMove } from '../types';
import { DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from '../utils/nodeAnalysis';
import { evalColorToCss, getKaTrainEvalColors } from '../utils/katrainTheme';
import { formatLocalizedMoveLabel } from '../utils/localizedMoveLabel';
import { useT } from '../i18n/useT';

interface CandidatePvTilesProps {
  /** `${x},${y}` of the currently pinned candidate, or null. */
  pinnedKey: string | null;
  /** Pin a candidate's PV onto the board (or null to clear). */
  onPin: (move: CandidateMove | null) => void;
}

const moveKey = (move: CandidateMove) => `${move.x},${move.y}`;

/**
 * Touch-friendly alternative to hovering candidate moves: a row of tiles that,
 * when tapped, pin that move's principal variation onto the board as a numbered
 * ghost sequence without navigating. Tap again (or another tile) to swap/clear.
 */
export const CandidatePvTiles: React.FC<CandidatePvTilesProps> = ({ pinnedKey, onPin }) => {
  const t = useT();
  const stripRef = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ overflow: false, atStart: true, atEnd: true });
  const { moves, boardSize, nodeId, trainerTheme, evalThresholds, addPvVariation } = useGameStore(
    (state) => ({
      // These tiles are the engine's candidate moves, which is the answer a
      // drill is asking for; show nothing while it is asking, or while
      // read-first is waiting for the student's own move.
      moves: areEngineHintsHidden(state, state.currentNode.id)
        ? null
        : state.currentNode.analysis?.moves ?? null,
      boardSize: state.currentNode.gameState.board.length,
      nodeId: state.currentNode.id,
      trainerTheme: state.settings.trainerTheme,
      // The board, list and graph colour a loss by the player's thresholds;
      // with the defaults here, one move showed two colours side by side.
      evalThresholds: getEffectiveEvalThresholds(state.settings),
      addPvVariation: state.addPvVariation,
    }),
    shallow
  );

  const evalColors = useMemo(() => getKaTrainEvalColors(trainerTheme), [trainerTheme]);

  const tiles = useMemo(
    () =>
      (moves ?? [])
        .filter(m => ((m.x >= 0 && m.y >= 0) || (m.x === -1 && m.y === -1)) && m.pv && m.pv.length > 0)
        .slice(0, 12),
    [moves]
  );

  // A pinned preview belongs to the node it was pinned on; drop it when the
  // position changes so the board ghost never desyncs.
  useEffect(() => {
    if (pinnedKey) onPin(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  const updateScrollEdges = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const maxScrollLeft = Math.max(0, strip.scrollWidth - strip.clientWidth);
    const next = {
      overflow: maxScrollLeft > 2,
      atStart: strip.scrollLeft <= 2,
      atEnd: strip.scrollLeft >= maxScrollLeft - 2,
    };
    setScrollEdges((current) =>
      current.overflow === next.overflow && current.atStart === next.atStart && current.atEnd === next.atEnd
        ? current
        : next
    );
  }, []);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    updateScrollEdges();
    strip.addEventListener('scroll', updateScrollEdges, { passive: true });
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollEdges);
    resizeObserver?.observe(strip);
    window.addEventListener('resize', updateScrollEdges);
    return () => {
      strip.removeEventListener('scroll', updateScrollEdges);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateScrollEdges);
    };
  }, [tiles, updateScrollEdges]);

  const pinnedMove = pinnedKey ? tiles.find((move) => moveKey(move) === pinnedKey) ?? null : null;

  if (tiles.length === 0) return null;

  return (
    <div
      ref={stripRef}
      className={[
        'candidate-pv-strip flex items-center gap-1.5 overflow-x-auto px-1 py-1',
        scrollEdges.overflow ? 'is-scrollable' : '',
        scrollEdges.overflow && !scrollEdges.atStart ? 'has-overflow-left' : '',
        scrollEdges.overflow && !scrollEdges.atEnd ? 'has-overflow-right' : '',
      ].join(' ')}
      aria-label={t('pvTiles.region')}
    >
      {tiles.map((move) => {
        const key = moveKey(move);
        const active = pinnedKey === key;
        const cls = getEvaluationClass(
          move.pointsLost,
          evalThresholds?.length ? evalThresholds : DEFAULT_EVAL_THRESHOLDS,
          evalColors.length
        );
        const dot = evalColorToCss(evalColors[cls] ?? evalColors[evalColors.length - 1]!);
        const label = formatLocalizedMoveLabel(move, boardSize, t.locale);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onPin(active ? null : move)}
            aria-pressed={active}
            className={[
              'candidate-pv-tile flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-mono transition-colors touch-manipulation',
              active
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)]',
            ].join(' ')}
            title={t('pvTiles.preview', { move: label, count: move.pv?.length ?? 0 })}
          >
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot }} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
      {pinnedMove?.pv && pinnedMove.pv.length > 0 && (
        <button
          type="button"
          onClick={() => addPvVariation(pinnedMove.pv ?? [])}
          className="candidate-pv-tile shrink-0 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2 py-1 text-xs font-semibold text-[var(--ui-accent)] hover:brightness-110 touch-manipulation"
          title={t('pvTiles.keepTitle', { move: formatLocalizedMoveLabel(pinnedMove, boardSize, t.locale) })}
        >
          {t('candidates.pv.keep')}
        </button>
      )}
      {pinnedKey && (
        <button
          type="button"
          onClick={() => onPin(null)}
          className="candidate-pv-tile shrink-0 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1 text-xs text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] touch-manipulation"
          title={t('pvTiles.clearTitle')}
          aria-label={t('pvTiles.clearLabel')}
        >
          {t('pvTiles.clear')}
        </button>
      )}
    </div>
  );
};

CandidatePvTiles.displayName = 'CandidatePvTiles';
