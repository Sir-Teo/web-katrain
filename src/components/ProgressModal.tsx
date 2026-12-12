import { LessonProgress } from './LessonProgress';
import { ReviewRolePicker } from './ReviewRolePicker';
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
  PROGRESS_MIN_GAMES,
  PROGRESS_RANGES,
  computeProgressStats,
  filterByRange,
  levelHistory,
  localizeRankLabel,
  progressPhaseLabel,
  progressRangeLabel,
  rankAxisLabel,
  type ProgressPerspective,
  type ProgressRange,
  type ProgressStats,
} from '../utils/progressStats';
import { BarChart, LineChart } from './ProgressCharts';
import { useT } from '../i18n/useT';
import type { Translator } from '../i18n/translate';

const buttonBase = 'min-h-11 rounded-lg border px-4 py-2 text-sm font-semibold text-[var(--ui-text)] desktop-shell:min-h-9';
const secondaryButton = `${buttonBase} border-[var(--ui-border)] bg-[var(--ui-surface)] hover:bg-[var(--ui-surface-2)]`;
const selectClass = 'min-h-11 rounded-lg border ui-input px-2 py-1 text-sm text-[var(--ui-text)] desktop-shell:min-h-8';

/** How the figures print: "71.3%", "0.42", and the locale's "n/a" for none. */
const figureFormats = (t: Translator) => ({
  percent: (value: number | null): string => (value === null ? t('progress.notAvailable') : `${value.toFixed(1)}%`),
  points: (value: number | null): string => (value === null ? t('progress.notAvailable') : value.toFixed(2)),
});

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
  const t = useT();
  const { percent, points } = figureFormats(t);
  const mistakes = stats.bands.filter((band) => band.band !== 'inaccuracy').reduce((sum, band) => sum + band.per100, 0);
  const levelDomain = useMemo((): [number, number] => {
    if (level.length === 0) return [1, 29];
    const values = level.map((point) => point.inverseRank);
    return [Math.max(1, Math.floor(Math.min(...values)) - 2), Math.min(29, Math.ceil(Math.max(...values)) + 2)];
  }, [level]);
  const levelTicks = useMemo(() => {
    const [lo, hi] = levelDomain;
    const mid = Math.round((lo + hi) / 2);
    return [...new Set([lo, mid, hi])].map((value) => ({ value, label: rankAxisLabel(value, t.locale) }));
  }, [levelDomain, t.locale]);
  const topTag = stats.missedTags[0];

  return (
    <div className="space-y-5" data-progress-report="true">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile label={t('progress.games')} value={String(stats.games)} note={t('progress.tile.moves', { count: stats.moves })} />
        <StatTile label={t('progress.accuracy')} value={percent(stats.accuracy)} />
        <StatTile label={t('progress.lossPerMove')} value={points(stats.ptLossPerMove)} />
        <StatTile label={t('progress.tile.mistakesPer100')} value={mistakes.toFixed(1)} note={t('progress.tile.mistakesNote')} />
      </div>
      {perspective === 'student' && stats.unknownSide > 0 && (
        <p className="text-xs text-[var(--ui-text-muted)]" role="note">
          {t.plural('progress.unknownSide', stats.unknownSide, { count: stats.unknownSide })}
        </p>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <BarChart
          title={t('progress.chart.accuracyByPhase')}
          categoryHeader={t('progress.column.phase')}
          valueHeader={t('progress.accuracy')}
          max={100}
          data={REVIEW_PHASES.map((phase) => ({
            label: progressPhaseLabel(phase, t.locale),
            value: stats.phases[phase].accuracy ?? 0,
            display: percent(stats.phases[phase].accuracy),
          }))}
        />
        <BarChart
          title={t('progress.chart.lossByPhase')}
          categoryHeader={t('progress.column.phase')}
          valueHeader={t('progress.lossPerMove')}
          data={REVIEW_PHASES.map((phase) => ({
            label: progressPhaseLabel(phase, t.locale),
            value: stats.phases[phase].ptLossPerMove ?? 0,
            display: points(stats.phases[phase].ptLossPerMove),
          }))}
        />
        <BarChart
          title={t('progress.chart.errors')}
          categoryHeader={t('progress.column.kind')}
          valueHeader={t('progress.column.per100')}
          data={stats.bands.map((band) => ({ label: band.label, value: band.per100, display: band.per100.toFixed(1) }))}
        />
        <div>
          <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t('progress.byColor')}</h3>
          <table className="mt-1 w-full border-collapse text-left text-xs text-[var(--ui-text)] [font-variant-numeric:tabular-nums]">
            <thead>
              <tr>
                {['', t('progress.games'), t('progress.accuracy'), t('progress.byColor.lossPerMove'), t('progress.byColor.mistakesPer100')].map(
                  (header, index) => (
                    <th key={index} scope="col" className="border-b border-[var(--ui-border)] px-2 py-1 font-semibold">{header}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {(['black', 'white'] as const).map((color) => {
                const row = stats.byColor[color];
                return (
                  <tr key={color}>
                    <th scope="row" className="border-b border-[var(--ui-border)] px-2 py-1 font-normal">{t(color === 'black' ? 'common.black' : 'common.white')}</th>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{row.games}</td>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{percent(row.accuracy)}</td>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{points(row.ptLossPerMove)}</td>
                    <td className="border-b border-[var(--ui-border)] px-2 py-1">{row.moves > 0 ? row.mistakesPer100.toFixed(1) : t('progress.notAvailable')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <LineChart
        title={t('progress.chart.accuracyByGame')}
        valueHeader={t('progress.accuracy')}
        yDomain={[0, 100]}
        yTicks={[{ value: 0, label: '0%' }, { value: 50, label: '50%' }, { value: 100, label: '100%' }]}
        points={stats.perGame
          .filter((game) => game.accuracy !== null)
          .map((game) => ({ at: game.date, value: game.accuracy!, display: percent(game.accuracy), label: game.title }))}
      />

      {level.length > 0 ? (
        <LineChart
          title={t('progress.chart.level')}
          valueHeader={t('progress.column.level')}
          invert
          yDomain={levelDomain}
          yTicks={levelTicks}
          points={level.map((point) => ({
            at: point.at,
            value: point.inverseRank,
            display: t('progress.level.about', { rank: localizeRankLabel(point.rank, t.locale) }),
            label: point.label,
          }))}
        />
      ) : (
        <div>
          <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t('progress.chart.level')}</h3>
          <p className="text-xs text-[var(--ui-text-muted)]">{t('progress.level.empty')}</p>
        </div>
      )}

      <div>
        {stats.missedTags.length > 0 ? (
          <>
            <BarChart
              title={t('progress.chart.missedTopics')}
              categoryHeader={t('progress.column.topic')}
              valueHeader={t('progress.column.positions')}
              data={stats.missedTags.slice(0, 7).map((tag) => ({ label: tag.label, value: tag.count, display: String(tag.count) }))}
            />
            {onPracticeTag && topTag && (
              <button type="button" className={`${secondaryButton} mt-2`} onClick={() => onPracticeTag(topTag.tag)} data-progress-practice="true">
                {t('progress.practiceTopic', { topic: topTag.label.toLowerCase() })}
              </button>
            )}
          </>
        ) : (
          <>
            <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t('progress.chart.missedTopics')}</h3>
            <p className="text-xs text-[var(--ui-text-muted)]">{t('progress.noMissed')}</p>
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
  const t = useT();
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
    () =>
      summaries
        ? computeProgressStats(filterByRange(summaries, range, now), {
            thresholds,
            perspective: effectivePerspective,
            locale: t.locale,
          })
        : null,
    [summaries, range, now, thresholds, effectivePerspective, t.locale],
  );
  const level = useMemo(() => levelHistory(loadRankHistory(), range, now), [range, now]);

  let body: React.ReactNode;
  if (!summaries || !stats) {
    body = <p className="p-6 text-center text-sm text-[var(--ui-text-muted)]">{t('progress.loading')}</p>;
  } else if (summaries.length < PROGRESS_MIN_GAMES) {
    body = (
      <div className="space-y-3 p-6 text-center" data-progress-empty="true">
        <h3 className="font-semibold text-[var(--ui-text)]">{t('progress.empty.title')}</h3>
        <p className="mx-auto max-w-sm text-sm text-[var(--ui-text-muted)]">
          {summaries.length === 0
            ? t('progress.empty.bodyNone', { min: PROGRESS_MIN_GAMES })
            : t('progress.empty.body', { min: PROGRESS_MIN_GAMES, count: summaries.length })}
        </p>
        <button type="button" className={secondaryButton} onClick={() => useStudyDialogs.getState().openDialog('batch-review')}>
          {t('progress.empty.openBatch')}
        </button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-3" data-progress-filters="true">
          <label className="text-xs text-[var(--ui-text-muted)]">
            <span className="block">{t('progress.filter.range')}</span>
            <select className={selectClass} value={range} onChange={(event) => setRange(event.target.value as ProgressRange)}>
              {PROGRESS_RANGES.map((option) => (
                <option key={option.id} value={option.id}>{progressRangeLabel(option.id, t.locale)}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-[var(--ui-text-muted)]">
            <span className="block">{t('progress.filter.perspective')}</span>
            <select
              className={selectClass}
              value={effectivePerspective}
              onChange={(event) => setPerspective(event.target.value as ProgressPerspective)}
            >
              <option value="student">{t('progress.perspective.student')}</option>
              <option value="both">{t('progress.perspective.both')}</option>
            </select>
          </label>
        </div>
        {stats.games === 0 ? (
          <p className="text-sm text-[var(--ui-text-muted)]">{t('progress.noneInRange')}</p>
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
          <h2 id="progress-title" className="text-lg font-semibold text-[var(--ui-text)]">{t('progress.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            aria-label={t('progress.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <LessonProgress />
          {!!summaries?.length && (
            <details className="mx-4 mt-3 text-sm text-[var(--ui-text)]">
              <summary className="cursor-pointer py-2 font-semibold">{t('playOut.history')}</summary>
              <div className="max-h-60 space-y-1 overflow-auto">
                {summaries.slice().reverse().map(item => <ReviewRolePicker key={item.key} summary={item} />)}
              </div>
            </details>
          )}
          {body}
        </div>
      </div>
    </div>
  );
};

ProgressModal.displayName = 'ProgressModal';
