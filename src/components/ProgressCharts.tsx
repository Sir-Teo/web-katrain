import React, { useId } from 'react';
import { useT } from '../i18n/useT';
import type { TranslatedLocaleId } from '../i18n/translate';

/**
 * The Progress view's two chart forms, in plain SVG themed by the app's CSS
 * variables: ranked horizontal bars, and a line over time. Both are one
 * series, so the title names it and there is no legend; every value is also
 * in the table that follows the chart, which is what a screen reader reads.
 *
 * Marks follow the house specs: bars at most 12px thick, rounded at the data
 * end and square at the baseline; a 2px line; 8px points ringed in the
 * panel color; solid hairline axes. Text is in text colors, never the
 * series color.
 */

const WIDTH = 360;
const MARK = 'var(--ui-accent)';
const AXIS = 'var(--ui-border)';
const TEXT = 'var(--ui-text-muted)';
const SURFACE = 'var(--ui-panel)';

/** A bar from the baseline, square there and rounded at the data end. */
function barPath(x: number, y: number, width: number, height: number, radius = 4): string {
  const r = Math.max(0, Math.min(radius, width, height / 2));
  return [
    `M${x},${y}`,
    `H${x + width - r}`,
    `Q${x + width},${y} ${x + width},${y + r}`,
    `V${y + height - r}`,
    `Q${x + width},${y + height} ${x + width - r},${y + height}`,
    `H${x}`,
    'Z',
  ].join(' ');
}

const tableClass = 'mt-1 w-full border-collapse text-left text-xs text-[var(--ui-text)] [font-variant-numeric:tabular-nums]';
const cellClass = 'border-b border-[var(--ui-border)] px-2 py-1';

/** The chart's table twin, folded away under the chart. */
export const ChartTable: React.FC<{
  caption: string;
  headers: readonly string[];
  rows: ReadonlyArray<ReadonlyArray<string>>;
}> = ({ caption, headers, rows }) => {
  const t = useT();
  return (
    <details className="mt-1 text-xs text-[var(--ui-text-muted)]">
      <summary className="inline-flex min-h-6 cursor-pointer items-center">{t('progress.chart.showTable')}</summary>
      <table className={tableClass}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {headers.map((header) => <th key={header} scope="col" className={`${cellClass} font-semibold`}>{header}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => cellIndex === 0
                ? <th key={cellIndex} scope="row" className={`${cellClass} font-normal`}>{cell}</th>
                : <td key={cellIndex} className={cellClass}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
};

export interface BarDatum {
  label: string;
  value: number;
  /** The value as printed at the bar's tip and in the table. */
  display: string;
}

/** Ranked horizontal bars, one series. */
export const BarChart: React.FC<{
  title: string;
  data: readonly BarDatum[];
  /** The scale's top; the largest value when absent. */
  max?: number;
  valueHeader: string;
  categoryHeader: string;
}> = ({ title, data, max, valueHeader, categoryHeader }) => {
  const t = useT();
  const titleId = useId();
  const labelWidth = 120;
  const valueRoom = 44;
  const row = 26;
  const thickness = 12;
  const top = Math.max(max ?? 0, ...data.map((datum) => datum.value), 0);
  const plotWidth = WIDTH - labelWidth - valueRoom;
  const height = Math.max(row, data.length * row) + 4;
  return (
    <figure className="m-0">
      <figcaption id={titleId} className="text-sm font-semibold text-[var(--ui-text)]">{title}</figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="mt-1 block h-auto w-full max-w-[480px]"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-desc`}
      >
        <desc id={`${titleId}-desc`}>
          {data.map((datum) => t('progress.chart.barItem', { label: datum.label, value: datum.display })).join('; ')}
        </desc>
        <line x1={labelWidth} x2={labelWidth} y1={0} y2={height - 2} stroke={AXIS} strokeWidth={1} />
        {data.map((datum, index) => {
          const y = index * row + (row - thickness) / 2;
          const width = top > 0 ? Math.max(0, (datum.value / top) * plotWidth) : 0;
          return (
            <g key={datum.label}>
              <title>{t('progress.chart.barItem', { label: datum.label, value: datum.display })}</title>
              <text x={labelWidth - 8} y={y + thickness / 2} textAnchor="end" dominantBaseline="central" fontSize={11} fill={TEXT}>
                {datum.label}
              </text>
              {width > 0 && <path d={barPath(labelWidth + 1, y, width, thickness)} fill={MARK} />}
              <text x={labelWidth + 1 + width + 6} y={y + thickness / 2} dominantBaseline="central" fontSize={11} fill={TEXT}>
                {datum.display}
              </text>
            </g>
          );
        })}
      </svg>
      <ChartTable caption={title} headers={[categoryHeader, valueHeader]} rows={data.map((datum) => [datum.label, datum.display])} />
    </figure>
  );
};

export interface LinePoint {
  at: number;
  value: number;
  /** The value as the point's tooltip and the table print it. */
  display: string;
  /** What the point is, for its tooltip and the table: a game's title. */
  label: string;
}

/** A day in the browser's own form in English, as it has always been; in the reader's language otherwise. */
const formatDay = (at: number, locale: TranslatedLocaleId): string =>
  new Date(at).toLocaleDateString(locale === 'en' ? undefined : locale, { year: 'numeric', month: 'short', day: 'numeric' });

/** One series over time. `invert` puts low values at the top (a rank where lower is stronger). */
export const LineChart: React.FC<{
  title: string;
  points: readonly LinePoint[];
  /** The y scale's ends and its ticks, each with its label. */
  yDomain: [number, number];
  yTicks: ReadonlyArray<{ value: number; label: string }>;
  invert?: boolean;
  valueHeader: string;
}> = ({ title, points, yDomain, yTicks, invert = false, valueHeader }) => {
  const t = useT();
  const day = (at: number) => formatDay(at, t.locale);
  const titleId = useId();
  const height = 170;
  const left = 40;
  const right = 16;
  const top = 10;
  const bottom = 24;
  const plotWidth = WIDTH - left - right;
  const plotHeight = height - top - bottom;
  const times = points.map((point) => point.at);
  const minAt = Math.min(...times);
  const maxAt = Math.max(...times);
  const [lo, hi] = yDomain;
  const x = (at: number) => (maxAt > minAt ? left + ((at - minAt) / (maxAt - minAt)) * plotWidth : left + plotWidth / 2);
  const y = (value: number) => {
    const share = hi > lo ? (Math.min(hi, Math.max(lo, value)) - lo) / (hi - lo) : 0.5;
    return top + (invert ? share : 1 - share) * plotHeight;
  };
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.at).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return (
    <figure className="m-0">
      <figcaption id={titleId} className="text-sm font-semibold text-[var(--ui-text)]">{title}</figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="mt-1 block h-auto w-full max-w-[480px]"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-desc`}
      >
        <desc id={`${titleId}-desc`}>
          {points.length > 0 && last
            ? t.plural('progress.chart.lineSummary', points.length, {
                count: points.length,
                from: day(minAt),
                to: day(maxAt),
                latest: last.display,
              })
            : t('progress.chart.noPoints')}
        </desc>
        {yTicks.map((tick) => (
          <g key={tick.value}>
            <line x1={left} x2={WIDTH - right} y1={y(tick.value)} y2={y(tick.value)} stroke={AXIS} strokeWidth={1} />
            <text x={left - 6} y={y(tick.value)} textAnchor="end" dominantBaseline="central" fontSize={10} fill={TEXT}>
              {tick.label}
            </text>
          </g>
        ))}
        {points.length > 0 && (
          <>
            <text x={left} y={height - 6} fontSize={10} fill={TEXT}>{day(minAt)}</text>
            {maxAt > minAt && day(maxAt) !== day(minAt) && (
              <text x={WIDTH - right} y={height - 6} textAnchor="end" fontSize={10} fill={TEXT}>{day(maxAt)}</text>
            )}
          </>
        )}
        {points.length > 1 && <path d={path} fill="none" stroke={MARK} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {points.map((point, index) => (
          <g key={`${point.at}-${index}`}>
            <title>{t('progress.chart.pointTitle', { label: point.label, date: day(point.at), value: point.display })}</title>
            {/* The hit area is bigger than the mark. */}
            <circle cx={x(point.at)} cy={y(point.value)} r={12} fill="transparent" />
            <circle cx={x(point.at)} cy={y(point.value)} r={4} fill={MARK} stroke={SURFACE} strokeWidth={2} />
          </g>
        ))}
      </svg>
      <ChartTable
        caption={title}
        headers={[t('progress.column.date'), t('progress.column.game'), valueHeader]}
        rows={points.map((point) => [day(point.at), point.label, point.display])}
      />
    </figure>
  );
};
