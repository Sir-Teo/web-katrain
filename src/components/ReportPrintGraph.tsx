import React from 'react';
import type { ReportGraphPoint } from '../utils/gameReport';
import {
  buildReportGraphGeometry,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  type ReportGraphBoundary,
  type ReportGraphMarker,
} from '../utils/reportGraphGeometry';

/**
 * The win-rate and score graph of the printed report: a static SVG drawn for
 * paper. The on-screen graph is a canvas-like interactive chart in theme
 * colors; on paper it needs fixed dark ink, two lines that stay apart in
 * black and white (solid and dashed), and a legend naming both.
 */

export interface ReportPrintGraphLabels {
  /** Accessible name of the whole figure. */
  title: string;
  winRate: string;
  scoreLead: string;
  move: string;
}

export const ReportPrintGraph: React.FC<{
  points: readonly ReportGraphPoint[];
  markers?: readonly ReportGraphMarker[];
  boundaries?: readonly ReportGraphBoundary[];
  labels: ReportPrintGraphLabels;
}> = ({ points, markers = [], boundaries = [], labels }) => {
  const geometry = React.useMemo(() => buildReportGraphGeometry(points, markers, boundaries), [boundaries, markers, points]);
  const { plot, yOfWin, yOfScore, scoreScale } = geometry;
  const ink = '#0f172a';
  const faint = '#94a3b8';
  const scoreInk = '#1d4ed8';
  const markerInk = '#b91c1c';
  const signed = (v: number) => (v > 0 ? `+${v}` : String(v));
  return (
    <figure className="pdf-graph" data-report-print-graph="true">
      <div className="pdf-graph-legend">
        <span className="pdf-graph-key">
          <svg width="28" height="8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" stroke={ink} strokeWidth="2.5" /></svg>
          {labels.winRate}
        </span>
        <span className="pdf-graph-key">
          <svg width="28" height="8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" stroke={scoreInk} strokeWidth="2.5" strokeDasharray="6 4" /></svg>
          {labels.scoreLead}
        </span>
      </div>
      <svg viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`} role="img" aria-label={labels.title} className="pdf-graph-svg">
        <rect x={plot.left} y={plot.top} width={plot.right - plot.left} height={plot.bottom - plot.top} fill="#ffffff" stroke="#cbd5e1" />
        {[0.25, 0.75].map((w) => (
          <line key={w} x1={plot.left} x2={plot.right} y1={yOfWin(w)} y2={yOfWin(w)} stroke="#e2e8f0" strokeWidth="1" />
        ))}
        <line x1={plot.left} x2={plot.right} y1={yOfWin(0.5)} y2={yOfWin(0.5)} stroke={faint} strokeWidth="1" />
        {geometry.boundaries.map((boundary) => (
          <g key={`boundary-${boundary.x}`}>
            <line x1={boundary.x} x2={boundary.x} y1={plot.top} y2={plot.bottom} stroke={faint} strokeWidth="1" strokeDasharray="2 3" />
            <text x={boundary.x + 4} y={plot.top + 12} fontSize="12" fill="#475569">{boundary.label}</text>
          </g>
        ))}
        {/* Left axis: Black's win rate. Right axis: score lead, Black ahead above the middle. */}
        {[0, 0.5, 1].map((w) => (
          <text key={`win-${w}`} x={plot.left - 6} y={yOfWin(w) + 4} fontSize="13" textAnchor="end" fill={ink}>{Math.round(w * 100)}%</text>
        ))}
        {[-scoreScale, 0, scoreScale].map((s) => (
          <text key={`score-${s}`} x={plot.right + 6} y={yOfScore(s) + 4} fontSize="13" fill={scoreInk}>{signed(s)}</text>
        ))}
        {geometry.xTicks.map((tick) => (
          <g key={`tick-${tick.label}`}>
            <line x1={tick.x} x2={tick.x} y1={plot.bottom} y2={plot.bottom + 4} stroke={faint} />
            <text x={tick.x} y={plot.bottom + 17} fontSize="12" textAnchor="middle" fill="#475569">{tick.label}</text>
          </g>
        ))}
        <text x={(plot.left + plot.right) / 2} y={VIEW_HEIGHT - 4} fontSize="12" textAnchor="middle" fill="#475569">{labels.move}</text>
        {geometry.markers.map((marker) => (
          <g key={`marker-${marker.label}`} data-report-graph-marker={marker.label}>
            <line x1={marker.x} x2={marker.x} y1={plot.top} y2={plot.bottom} stroke={markerInk} strokeOpacity="0.35" strokeWidth="1" />
            <text x={marker.x} y={plot.bottom - 4 - marker.row * 13} fontSize="11" fontWeight="700" textAnchor="middle" fill={markerInk}>{marker.label}</text>
          </g>
        ))}
        <path d={geometry.scorePath} fill="none" stroke={scoreInk} strokeWidth="2" strokeDasharray="7 4" strokeLinejoin="round" data-report-graph-line="score" />
        <path d={geometry.winPath} fill="none" stroke={ink} strokeWidth="2.25" strokeLinejoin="round" data-report-graph-line="winrate" />
      </svg>
    </figure>
  );
};
