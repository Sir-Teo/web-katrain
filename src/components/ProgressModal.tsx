import React, { useEffect, useMemo, useState } from 'react';
import { FaTimes } from 'react-icons/fa';
import { useGameStore } from '../store/gameStore';
import { useStudyDialogs } from '../store/studyDialogsStore';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import { loadReviewSummaries, subscribeReviewSummaries } from '../utils/reviewSummaryStorage';
import type { ReviewSummary } from '../utils/reviewSummary';
import { REVIEW_PHASES } from '../utils/reviewSummary';
import { loadRankHistory } from '../utils/rankHistory';
import {
  PHASE_LABELS,
  PROGRESS_MIN_GAMES,
  PROGRESS_RANGES,
  computeProgressStats,
  filterByRange,
  levelHistory,
  rankAxisLabel,
  type ProgressPerspective,
  type ProgressRange,
  type ProgressStats,
} from '../utils/progressStats';
import { BarChart, LineChart } from './ProgressCharts';

const buttonBase = 'min-h-11 rounded-lg border px-4 py-2 text-sm font-semibold text-[var(--ui-text)] desktop-shell:min-h-9';
const secondaryButton = `${buttonBase} border-[var(--ui-border)] bg-[var(--ui-surface)] hover:bg-[var(--ui-surface-2)]`;
const selectClass = 'min-h-11 rounded-lg border ui-input px-2 py-1 text-sm text-[var(--ui-text)] desktop-shell:min-h-8';

const percent = (value: number | null): string => (value === null ? 'n/a' : `${value.toFixed(1)}%`);
const points = (value: number | null): string => (value === null ? 'n/a' : value.toFixed(2));

const StatTile: React.FC<{ label: string; value: string; note?: string }> = ({ label, value, note }) => (
  <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2">
    <div className="text-xs text-[var(--ui-text-muted)]">{label}</div>
    <div className="text-xl font-semibold text-[var(--ui-text)]">{value}</div>
    {note && <div className="text-xs text-[var(--ui-text-muted)]">{note}</div>}
  </div>
);

/** The figures for the range, drawn: everything below the filter row. */
export const ProgressReport: React.FC<{
  stats: ProgressStats;
  level: ReturnType<typeof levelHistory>;
  perspective: ProgressPerspective;
  onPracticeTag?: (tag: string) => void;
}> = ({ stats, level, perspective, onPracticeTag }) => {
  const mistakes = stats.bands.filter((band) => band.band !== 'inaccuracy').reduce((sum, band) => sum + band.per100, 0);
  const levelDomain = useMemo((): [number, number] => {
    if (level.length === 0) return [1, 29];
    const values = level.map((point) => point.inverseRank);
    return [Math.max(1, Math.floor(Math.min(...values)) - 2), Math.min(29, Math.ceil(Math.max(...values)) + 2)];
  }, [level]);
  const levelTicks = useMemo(() => {
    const [lo, hi] = levelDomain;
    const mid = Math.round((lo + hi) / 2);
    return [...new Set([lo, mid, hi])].map((value) => ({ value, label: rankAxisLabel(value) }));
  }, [levelDomain]);
  const topTag = stats.missedTags[0];

  return (
    <div className="space-y-5" data-progress-report="true">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile label="Games" value={String(stats.games)} note={`${stats.moves} moves`} />
        <StatTile label="Accuracy" value={percent(stats.accuracy)} />
        <StatTile label="Points lost per move" value={points(stats.ptLossPerMove)} />
        <StatTile label="Mistakes per 100 moves" value={mistakes.toFixed(1)} note="Mistakes and blunders" />
      </div>
      {perspective === 'student' && stats.unknownSide > 0 && (
        <p className="text-xs text-[var(--ui-text-muted)]" role="note">
          {stats.unknownSide} {stats.unknownSide === 1 ? 'game is' : 'games are'} left out because your side in{' '}
          {stats.unknownSide === 1 ? 'it' : 'them'} is not known. Mark “This was me” on a game’s Playing level card, sync
          your OGS games, or count both players.
        </p>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <BarChart
          title="Accuracy by phase"
          categoryHeader="Phase"
          valueHeader="Accuracy"
          max={100}
          data={REVIEW_PHASES.map((phase) => ({
            label: PHASE_LABELS[phase],
            value: stats.phases[phase].accuracy ?? 0,
            display: percent(stats.phases[phase].accuracy),
          }))}
        />
        <BarChart
          title="Points lost per move by phase"
          categoryHeader="Phase"
          valueHeader="Points lost per move"
          data={REVIEW_PHASES.map((phase) => ({
            label: PHASE_LABELS[phase],
            value: stats.phases[phase].ptLossPerMove ?? 0,
            display: points(stats.phases[phase].ptLossPerMove),
          }))}
        />
        <BarChart
          title="Errors per 100 moves"
          categoryHeader="Kind"
          valueHeader="Per 100 moves"
          data={stats.bands.map((band) => ({ label: band.label, value: band.per100, display: band.per100.toFixed(1) }))}
        />
        <div>
          <h3 className="text-sm font-semibold text-[var(--ui-text)]">By color</h3>
          <table className="mt-1 w-full border-collapse text-left text-xs text-[var(--ui-text)] [font-variant-numeric:tabular-nums]">
            <thead>
              <tr>
                {['', 'Games', 'Accuracy', 'Lost / move', 'Mistakes / 100'].map((header) => (
                  <th key={header} scope="col" className="border-b border-[var(--ui-border)] px-2 py-1 font-semibold">{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(['black', 'white'] as const).map((color) => {
                const row = stats.byColor[color];
                return (
                  <tr key={color}>
                    <th scope="row" className="border-b border-[var(--ui-border)] px-2 py-1 font-normal">{color === 'black' ? 'Black' : 'White'}</th>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{row.games}</td>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{percent(row.accuracy)}</td>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{points(row.ptLossPerMove)}</td>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{row.moves > 0 ? row.mistakesPer100.toFixed(1) : 'n/a'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <LineChart
        title="Accuracy by game"
        valueHeader="Accuracy"
        yDomain={[0, 100]}
        yTicks={[{ value: 0, label: '0%' }, { value: 50, label: '50%' }, { value: 100, label: '100%' }]}
        points={stats.perGame
          .filter((game) => game.accuracy !== null)
          .map((game) => ({ at: game.date, value: game.accuracy!, display: percent(game.accuracy), label: game.title }))}
      />

      {level.length > 0 ? (
        <LineChart
          title="Playing level"
          valueHeader="Level"
          invert
          yDomain={levelDomain}
          yTicks={levelTicks}
          points={level.map((point) => ({ at: point.at, value: point.inverseRank, display: `about ${point.rank}`, label: point.label }))}
        />
      ) : (
        <div>
          <h3 className="text-sm font-semibold text-[var(--ui-text)]">Playing level</h3>
          <p className="text-xs text-[var(--ui-text-muted)]">
            Open a reviewed game and choose “This was me” on its Playing level card. Each game you mark adds a reading here.
          </p>
        </div>
      )}

      <div>
        {stats.missedTags.length > 0 ? (
          <>
            <BarChart
              title="Missed positions by topic"
              categoryHeader="Topic"
              valueHeader="Positions"
              data={stats.missedTags.slice(0, 7).map((tag) => ({ label: tag.label, value: tag.count, display: String(tag.count) }))}
            />
            {onPracticeTag && topTag && (
              <button type="button" className={`${secondaryButton} mt-2`} onClick={() => onPracticeTag(topTag.tag)} data-progress-practice="true">
                Practice {topTag.label.toLowerCase()}
              </button>
            )}
          </>
        ) : (
          <>
            <h3 className="text-sm font-semibold text-[var(--ui-text)]">Missed positions by topic</h3>
            <p className="text-xs text-[var(--ui-text-muted)]">No missed positions in these games.</p>
          </>
        )}
      </div>
    </div>
  );
};

/**
 * Progress: accuracy, points lost and errors across the games reviewed on
 * this device, by phase and by color, the playing level over time and the
 * topics of the positions missed. Computed here from the stored summaries.
 */
export const ProgressModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  useEscapeToClose(onClose);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();
  const settings = useGameStore((state) => state.settings);
  const [summaries, setSummaries] = useState<ReviewSummary[] | null>(null);
  const [range, setRange] = useState<ProgressRange>('all');
  const [perspective, setPerspective] = useState<ProgressPerspective | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    const read = () => void loadReviewSummaries().then((found) => {
      if (live) setSummaries(found);
    });
    read();
    const stop = subscribeReviewSummaries(read);
    return () => {
      live = false;
      stop();
    };
  }, []);

  // Your moves when any game says which side was yours; both players otherwise.
  const effectivePerspective: ProgressPerspective =
    perspective ?? (summaries?.some((summary) => summary.studentSide) ? 'student' : 'both');
  const thresholds = getEffectiveEvalThresholds(settings);
  const stats = useMemo(
    () => (summaries ? computeProgressStats(filterByRange(summaries, range, now), { thresholds, perspective: effectivePerspective }) : null),
    [summaries, range, now, thresholds, effectivePerspective],
  );
  const level = useMemo(() => levelHistory(loadRankHistory(), range, now), [range, now]);

  let body: React.ReactNode;
  if (!summaries || !stats) {
    body = <p className="p-6 text-center text-sm text-[var(--ui-text-muted)]">Reading your reviewed games…</p>;
  } else if (summaries.length < PROGRESS_MIN_GAMES) {
    body = (
      <div className="space-y-3 p-6 text-center" data-progress-empty="true">
        <h3 className="font-semibold text-[var(--ui-text)]">Review a few games first</h3>
        <p className="mx-auto max-w-sm text-sm text-[var(--ui-text-muted)]">
          Progress adds up your reviewed games, and needs at least {PROGRESS_MIN_GAMES}. You have{' '}
          {summaries.length === 0 ? 'none yet' : summaries.length}. Batch review can review a whole folder of your games
          in the background.
        </p>
        <button type="button" className={secondaryButton} onClick={() => useStudyDialogs.getState().openDialog('batch-review')}>
          Open Batch review
        </button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-3" data-progress-filters="true">
          <label className="text-xs text-[var(--ui-text-muted)]">
            <span className="block">Games played</span>
            <select className={selectClass} value={range} onChange={(event) => setRange(event.target.value as ProgressRange)}>
              {PROGRESS_RANGES.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-[var(--ui-text-muted)]">
            <span className="block">Whose moves</span>
            <select
              className={selectClass}
              value={effectivePerspective}
              onChange={(event) => setPerspective(event.target.value as ProgressPerspective)}
            >
              <option value="student">Yours, where known</option>
              <option value="both">Both players</option>
            </select>
          </label>
        </div>
        {stats.games === 0 ? (
          <p className="text-sm text-[var(--ui-text-muted)]">No reviewed games in this range.</p>
        ) : (
          <ProgressReport
            stats={stats}
            level={level}
            perspective={effectivePerspective}
            onPracticeTag={(tag) => useStudyDialogs.getState().requestPractice({ tag, gameId: null })}
          />
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-3 mobile-safe-inset mobile-safe-area-bottom" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ui-panel flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="progress-title"
        data-progress-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-4 py-3">
          <h2 id="progress-title" className="text-lg font-semibold text-[var(--ui-text)]">Progress</h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label="Close progress"
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">{body}</div>
      </div>
    </div>
  );
};

ProgressModal.displayName = 'ProgressModal';
