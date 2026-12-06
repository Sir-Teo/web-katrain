import type { ReportGraphPoint } from './gameReport';

/**
 * The geometry of the printed report's graph (components/ReportPrintGraph), in
 * view-box units: kept apart from the component so it can be tested without a
 * DOM and the component file only exports components.
 */

export const VIEW_WIDTH = 1000;
export const VIEW_HEIGHT = 180;
const PLOT = { left: 52, right: 60, top: 12, bottom: 40 } as const;
const SCORE_GRANULARITY = 5;

export type ReportGraphMarker = { moveNumber: number; label: string };
export type ReportGraphBoundary = { moveNumber: number; label: string };

type Geometry = {
  winPath: string;
  scorePath: string;
  scoreScale: number;
  xTicks: Array<{ x: number; label: string }>;
  markers: Array<{ x: number; row: number; label: string }>;
  boundaries: Array<{ x: number; label: string }>;
  plot: { left: number; right: number; top: number; bottom: number };
  yOfWin: (winRate: number) => number;
  yOfScore: (score: number) => number;
};

function tickStep(span: number): number {
  for (const step of [5, 10, 20, 25, 50, 100]) {
    if (span / step <= 10) return step;
  }
  return 200;
}

function linePath(points: readonly ReportGraphPoint[], value: (point: ReportGraphPoint) => number | null, xOf: (move: number) => number, yOf: (v: number) => number): string {
  let d = '';
  let open = false;
  for (const point of points) {
    const v = value(point);
    if (v === null) {
      open = false;
      continue;
    }
    d += `${open ? ' L' : (d ? ' M' : 'M')} ${xOf(point.moveNumber).toFixed(1)} ${yOf(v).toFixed(1)}`;
    open = true;
  }
  return d;
}

/** Everything the SVG draws, in view-box units. Pure, so it can be tested without a DOM. */
export function buildReportGraphGeometry(
  points: readonly ReportGraphPoint[],
  markers: readonly ReportGraphMarker[] = [],
  boundaries: readonly ReportGraphBoundary[] = []
): Geometry {
  const plot = { left: PLOT.left, right: VIEW_WIDTH - PLOT.right, top: PLOT.top, bottom: VIEW_HEIGHT - PLOT.bottom };
  const first = points[0]?.moveNumber ?? 0;
  const last = Math.max(first + 1, points[points.length - 1]?.moveNumber ?? first + 1);
  const xOf = (move: number) => plot.left + ((move - first) / (last - first)) * (plot.right - plot.left);
  const mid = (plot.top + plot.bottom) / 2;
  const half = (plot.bottom - plot.top) / 2;
  const scores = points.map((point) => point.scoreLead).filter((v): v is number => v !== null);
  const absMax = scores.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  const scoreScale = Math.max(1, Math.ceil(absMax / SCORE_GRANULARITY)) * SCORE_GRANULARITY;
  const yOfWin = (winRate: number) => mid - (Math.min(1, Math.max(0, winRate)) - 0.5) * 2 * half;
  const yOfScore = (score: number) => mid - (Math.max(-scoreScale, Math.min(scoreScale, score)) / scoreScale) * half;

  const step = tickStep(last - first);
  const xTicks: Geometry['xTicks'] = [];
  for (let move = Math.ceil(first / step) * step; move <= last; move += step) {
    xTicks.push({ x: xOf(move), label: String(move) });
  }

  // Mistakes close together share a column of rows rather than print their
  // numbers over each other.
  const placed: Geometry['markers'] = [];
  for (const marker of [...markers].sort((a, b) => a.moveNumber - b.moveNumber)) {
    if (marker.moveNumber < first || marker.moveNumber > last) continue;
    const x = xOf(marker.moveNumber);
    let row = 0;
    while (placed.some((other) => other.row === row && Math.abs(other.x - x) < 16)) row += 1;
    placed.push({ x, row: Math.min(row, 3), label: marker.label });
  }

  return {
    winPath: linePath(points, (point) => point.winRate, xOf, yOfWin),
    scorePath: linePath(points, (point) => point.scoreLead, xOf, yOfScore),
    scoreScale,
    xTicks,
    markers: placed,
    boundaries: boundaries
      .filter((boundary) => boundary.moveNumber > first && boundary.moveNumber < last)
      .map((boundary) => ({ x: xOf(boundary.moveNumber), label: boundary.label })),
    plot,
    yOfWin,
    yOfScore,
  };
}
