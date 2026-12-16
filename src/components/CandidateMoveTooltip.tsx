import React from 'react';
import { createPortal } from 'react-dom';
import type { BoardSize, CandidateMove } from '../types';
import { formatBoardMoveLabel } from '../lib/gtp';
import { formatLocalizedMoveLabel } from '../utils/localizedMoveLabel';
import { formatCandidatePointsLost, formatCandidateScore, formatCandidateWinRate } from '../utils/candidateMoveFormat';
import { chooseAnalysisTooltipPosition, getAnalysisTooltipHorizontal, getAnalysisTooltipTop } from '../utils/analysisTooltipPlacement';
import { getResizeObserverConstructor } from '../utils/resizeObserver';
import { useT } from '../i18n/useT';

type Placement = { target: HTMLElement; left: number; top: number; width: number; compact: boolean; columns: 1 | 2; ready: boolean; outside: boolean; covered: number };
type Metric = { label: string; value: string; description?: string };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function CandidateMoveTooltip({ boardRef, anchorX, anchorY, cellSize, boardSize, move, pvScrollHint = null, pvPoints = [] }: {
  boardRef: React.RefObject<HTMLDivElement | null>;
  anchorX: number;
  anchorY: number;
  cellSize: number;
  boardSize: BoardSize;
  move: CandidateMove;
  pvScrollHint?: { shown: number; total: number } | null;
  /** Where the board shows this candidate's line, in board pixels: a card over the board keeps off them. */
  pvPoints?: ReadonlyArray<{ x: number; y: number }>;
}) {
  const t = useT();
  const cardRef = React.useRef<HTMLDivElement>(null);
  const fullHeight = React.useRef<{ signature: string; height: number } | null>(null);
  const compactHeight = React.useRef<{ signature: string; height: number } | null>(null);
  // The full card could not be placed clear of the line: the compact one is tried.
  const crowded = React.useRef<string | null>(null);
  const [placement, setPlacement] = React.useState<Placement | null>(null);
  const [, resize] = React.useReducer(value => value + 1, 0);
  const pv = move.pv?.join(' ') ?? '';
  const metrics: Metric[] = [
    { label: t('candidates.col.win'), value: formatCandidateWinRate(move.winRate), description: t('candidateTip.winTitle') },
    { label: t('candidateTip.score'), value: formatCandidateScore(move.scoreLead), description: t('candidates.col.scoreTitle') },
    { label: t('candidateTip.loss'), value: formatCandidatePointsLost(move.pointsLost), description: t('candidates.col.lostTitle') },
    { label: t('candidates.col.visits'), value: finite(move.visits) ? String(move.visits) : '—' },
  ];
  if (finite(move.scoreStdev)) metrics.push({ label: t('candidateTip.spread'), value: `±${move.scoreStdev.toFixed(1)}`, description: t('candidateTip.spreadTitle') });
  if (finite(move.relativePointsLost)) metrics.push({ label: t('candidateTip.relLoss'), value: formatCandidatePointsLost(move.relativePointsLost), description: t('candidateTip.relLossTitle') });
  if (finite(move.winRateLost)) metrics.push({ label: t('candidateTip.winLoss'), value: formatCandidateWinRate(move.winRateLost), description: t('candidateTip.winLossTitle') });
  if (finite(move.lcb)) metrics.push({ label: t('candidateTip.lcb'), value: formatCandidateWinRate(move.lcb), description: t('candidateTip.lcbTitle') });
  if (finite(move.prior)) metrics.push({ label: t('candidates.col.prior'), value: formatCandidateWinRate(move.prior) });
  if (finite(move.noResultValue) && move.noResultValue > 0.0005) {
    metrics.push({ label: t('candidateTip.noResult'), value: formatCandidateWinRate(move.noResultValue) });
  }
  if (finite(move.humanPrior)) metrics.push({ label: t('candidateTip.human'), value: formatCandidateWinRate(move.humanPrior), description: t('candidateTip.humanTitle') });

  // Measure before revealing the card. Only this small component rerenders;
  // geometry updates never resize the board or repaint its canvas layers.
  React.useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const target = board.closest<HTMLElement>('[data-board-tooltip-boundary]') ?? board;
    const bounds = target.getBoundingClientRect();
    const rect = board.getBoundingClientRect();
    if (bounds.width <= 16 || bounds.height <= 16 || rect.width <= 0) return;
    const style = getComputedStyle(target);
    const topInset = Math.max(8, Number.parseFloat(style.paddingTop) || 0);
    const bottomInset = Math.max(8, Number.parseFloat(style.paddingBottom) || 0);
    const availableHeight = bounds.height - topInset - bottomInset;
    const args = { boundaryWidth: bounds.width, boardLeft: rect.left - bounds.left, boardWidth: rect.width, boardHeight: rect.height, anchorX, anchorY, cellSize };
    const normal = getAnalysisTooltipHorizontal(args);
    const signature = `${normal.width}|${metrics.length}|${pv}|${style.fontSize}|${!!pvScrollHint}`;
    const update = (next: Placement) => setPlacement(previous => previous && Object.keys(next).every(key => previous[key as keyof Placement] === next[key as keyof Placement]) ? previous : next);
    const base: Placement = { target, ...normal, top: 8, compact: false, columns: 1, ready: false, covered: 0 };
    if (!placement || placement.target !== target || (placement.compact && fullHeight.current?.signature !== signature)) {
      update(base);
      return;
    }
    const horizontal = placement.columns === 2 ? getAnalysisTooltipHorizontal({ ...args, minimumWidth: 320, maximumWidth: 320 }) : normal;
    if (placement.width !== horizontal.width || !cardRef.current) {
      update({ ...base, ...horizontal, compact: placement.compact, columns: placement.columns });
      return;
    }
    const height = cardRef.current.getBoundingClientRect().height;
    if (!placement.compact) fullHeight.current = { signature, height };
    else if (placement.columns === 1) compactHeight.current = { signature, height };
    const crowdKey = `${signature}|${anchorX},${anchorY}|${pvPoints.map((point) => `${Math.round(point.x)},${Math.round(point.y)}`).join(' ')}`;
    const compact = (fullHeight.current?.height ?? height) > availableHeight || crowded.current === crowdKey;
    const needsColumns = compactHeight.current?.signature === signature && compactHeight.current.height > availableHeight;
    const columns = compact && needsColumns ? 2 : 1;
    const nextHorizontal = columns === 2 ? getAnalysisTooltipHorizontal({ ...args, minimumWidth: 320, maximumWidth: 320 }) : normal;
    if (compact !== placement.compact || columns !== placement.columns) {
      update({ ...base, ...nextHorizontal, compact, columns });
      return;
    }
    const top = getAnalysisTooltipTop(rect.top - bounds.top + anchorY, height, bounds.height, topInset, bottomInset);
    if (horizontal.outside) {
      update({ ...base, ...horizontal, compact, columns, ready: true, top });
      return;
    }
    const boardLeft = rect.left - bounds.left;
    const boardTop = rect.top - bounds.top;
    const position = chooseAnalysisTooltipPosition({
      boundaryWidth: bounds.width,
      boundaryHeight: bounds.height,
      topInset,
      bottomInset,
      width: horizontal.width,
      height,
      preferred: { left: horizontal.left, top },
      anchor: { x: boardLeft + anchorX, y: boardTop + anchorY },
      board: { left: boardLeft, top: boardTop, width: rect.width, height: rect.height },
      stones: pvPoints.map((point) => ({ x: boardLeft + point.x, y: boardTop + point.y })),
      cellSize,
    });
    if (position.covered > 0 && !compact) {
      crowded.current = crowdKey;
      update({ ...base, ...normal, compact: true, columns: 1 });
      return;
    }
    update({ ...base, ...horizontal, compact, columns, ready: true, left: position.left, top: position.top, covered: position.covered });
  });

  React.useEffect(() => {
    const target = placement?.target;
    if (!target) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => resize());
    };
    const Observer = getResizeObserverConstructor();
    const observer = Observer ? new Observer(update) : null;
    for (const element of [target, boardRef.current, cardRef.current]) if (element) observer?.observe(element);
    window.addEventListener('resize', update);
    return () => { observer?.disconnect(); window.removeEventListener('resize', update); cancelAnimationFrame(frame); };
  }, [boardRef, placement?.target]);

  if (!placement) return null;
  return createPortal(
    <div
      ref={cardRef}
      role="tooltip"
      data-candidate-tooltip={formatBoardMoveLabel(move, boardSize)}
      data-tooltip-outside-board={placement.outside}
      data-tooltip-compact={placement.compact}
      data-tooltip-columns={placement.columns}
      data-tooltip-covered-stones={placement.ready ? placement.covered : undefined}
      className={`pointer-events-none absolute z-[38] rounded-lg border border-[var(--ui-border-strong)] bg-[var(--ui-panel)] text-[var(--ui-text)] shadow-xl ${placement.compact ? 'p-1.5 text-[0.6875rem] leading-[0.875rem]' : 'p-2 text-xs leading-4'}`}
      style={{ left: placement.left, top: placement.top, width: placement.width, visibility: placement.ready ? 'visible' : 'hidden' }}
    >
      <div className="mb-1 flex items-center justify-between gap-1 whitespace-nowrap font-bold" role={pvScrollHint ? 'status' : undefined} data-pv-scroll-hint={pvScrollHint ? 'true' : undefined}>
        <span>{formatLocalizedMoveLabel(move, boardSize, t.locale)}</span>
        {!!move.pv?.length && (
          <span
            className="ui-text-muted font-normal"
            aria-label={pvScrollHint
              ? t('candidateTip.pvShown', { shown: pvScrollHint.shown, total: pvScrollHint.total })
              : t('candidateTip.pvLength', { count: move.pv.length })}
          >
            {t('candidateTip.pv', { count: pvScrollHint ? `${pvScrollHint.shown} / ${pvScrollHint.total}` : move.pv.length })}
          </span>
        )}
      </div>
      <dl className={placement.columns === 2 ? 'grid grid-cols-2 gap-x-3' : undefined}>
        {metrics.map(metric => <div key={metric.label} className="flex justify-between gap-1 whitespace-nowrap"><dt title={metric.description} className="ui-text-muted">{metric.label}</dt><dd className="font-mono tabular-nums">{metric.value}</dd></div>)}
      </dl>
      {!placement.compact && pv && <p className="mt-1 whitespace-normal break-words">{t('candidateTip.pvLine', { moves: pv })}</p>}
      {pvScrollHint && <p className="mt-1 whitespace-normal ui-text-muted">{t('candidateTip.keepHint')}</p>}
    </div>,
    placement.target,
  );
}
