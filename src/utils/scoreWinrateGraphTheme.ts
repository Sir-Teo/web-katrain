import type { CSSProperties } from 'react';
import type { ResolvedUiThemeId } from '../types';
import { publicUrl } from './publicUrl';

const KATRAN_BOX_BG = 'rgb(46, 65, 88)';
const KATRAN_SCORE_COLOR = 'rgb(77, 179, 230)';
const KATRAN_WINRATE_COLOR = 'rgb(26, 204, 26)';
const KATRAN_GRAPH_DOT_COLOR = 'rgb(217, 77, 77)';
const KATRAN_GRAPH_BG_URL = publicUrl('katrain/graph_bg.png');
const KATRAN_SCORE_MARKER_COLOR = 'rgb(125, 211, 252)';
// The time band is drawn behind both lines, so it needs to read as texture
// rather than as a third line competing with them.
const KATRAN_TIME_COLOR = 'rgba(214, 170, 92, 0.55)';
const KATRAN_WINRATE_MARKER_COLOR = 'rgb(74, 222, 128)';

type ScoreWinrateGraphTheme = {
  boxStyle: CSSProperties;
  scoreColor: string;
  winrateColor: string;
  timeColor: string;
  dotColor: string;
  scoreMarkerColor: string;
  winrateMarkerColor: string;
  hoverLineColor: string;
  qualityMarkerStroke: string;
  emptyOverlayClass: string;
  emptyBadgeClass: string;
  emptyActionClass: string;
  tooltipClass: string;
};

export function getScoreWinrateGraphTheme(uiTheme: ResolvedUiThemeId): ScoreWinrateGraphTheme {
  if (uiTheme === 'light') {
    return {
      boxStyle: {
        backgroundColor: 'rgb(248, 250, 252)',
        backgroundImage: [
          'linear-gradient(to right, rgba(148, 163, 184, 0.22) 1px, transparent 1px)',
          'linear-gradient(to bottom, rgba(148, 163, 184, 0.22) 1px, transparent 1px)',
        ].join(', '),
        backgroundSize: '20px 20px, 20px 20px',
        backgroundRepeat: 'repeat',
      },
      scoreColor: 'rgb(2, 132, 199)',
      winrateColor: 'rgb(22, 163, 74)',
      timeColor: 'rgba(180, 130, 40, 0.5)',
      dotColor: 'rgb(225, 29, 72)',
      scoreMarkerColor: 'rgb(3, 105, 161)',
      winrateMarkerColor: 'rgb(21, 128, 61)',
      hoverLineColor: 'rgb(100, 116, 139)',
      qualityMarkerStroke: 'rgba(15, 23, 42, 0.35)',
      emptyOverlayClass: 'pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[rgb(248,250,252)] px-3 text-center',
      emptyBadgeClass: 'flex flex-col items-center gap-2 text-[0.6875rem] font-medium text-[var(--ui-text-muted)]',
      emptyActionClass: 'pointer-events-auto inline-flex items-center rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2.5 min-h-7 text-[0.6875rem] font-semibold text-[var(--ui-accent)] hover:brightness-105',
      tooltipClass: 'absolute rounded border border-[var(--ui-border)] bg-white/95 px-2 py-1 text-[0.625rem] text-[var(--ui-text)] shadow-sm pointer-events-none',
    };
  }

  if (uiTheme === 'kaya') {
    return {
      boxStyle: {
        backgroundColor: 'rgb(41, 31, 24)',
        backgroundImage: [
          'linear-gradient(to right, rgba(214, 170, 92, 0.12) 1px, transparent 1px)',
          'linear-gradient(to bottom, rgba(214, 170, 92, 0.12) 1px, transparent 1px)',
        ].join(', '),
        backgroundSize: '20px 20px, 20px 20px',
        backgroundRepeat: 'repeat',
      },
      scoreColor: 'rgb(245, 184, 76)',
      winrateColor: 'rgb(74, 214, 128)',
      timeColor: 'rgba(214, 170, 92, 0.45)',
      dotColor: 'rgb(239, 96, 84)',
      scoreMarkerColor: 'rgb(252, 211, 125)',
      winrateMarkerColor: 'rgb(110, 231, 158)',
      hoverLineColor: 'rgba(214, 170, 92, 0.55)',
      qualityMarkerStroke: 'rgba(255, 245, 230, 0.72)',
      emptyOverlayClass: 'pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[var(--ui-surface)] px-3 text-center',
      emptyBadgeClass: 'flex flex-col items-center gap-2 text-[0.6875rem] font-medium text-[var(--ui-text-muted)]',
      emptyActionClass: 'pointer-events-auto inline-flex items-center rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2.5 min-h-7 text-[0.6875rem] font-semibold text-[var(--ui-accent)] hover:brightness-110',
      tooltipClass: 'absolute border border-[var(--ui-border-strong)] bg-[var(--ui-panel)] text-[var(--ui-text)] text-[0.625rem] px-2 py-1 rounded shadow-md pointer-events-none',
    };
  }

  return {
    boxStyle: {
      backgroundColor: KATRAN_BOX_BG,
      backgroundImage: `url('${KATRAN_GRAPH_BG_URL}')`,
      backgroundSize: '100% 100%',
      backgroundRepeat: 'no-repeat',
    },
    scoreColor: KATRAN_SCORE_COLOR,
    winrateColor: KATRAN_WINRATE_COLOR,
    timeColor: KATRAN_TIME_COLOR,
    dotColor: KATRAN_GRAPH_DOT_COLOR,
    scoreMarkerColor: KATRAN_SCORE_MARKER_COLOR,
    winrateMarkerColor: KATRAN_WINRATE_MARKER_COLOR,
    hoverLineColor: 'rgb(128,128,128)',
    qualityMarkerStroke: 'rgba(255,255,255,0.72)',
    emptyOverlayClass: 'pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[var(--ui-surface)] px-3 text-center',
    emptyBadgeClass: 'flex flex-col items-center gap-2 text-[0.6875rem] font-medium text-[var(--ui-text-muted)]',
    emptyActionClass: 'pointer-events-auto inline-flex items-center rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2.5 min-h-7 text-[0.6875rem] font-semibold text-[var(--ui-accent)] hover:brightness-110',
    tooltipClass: 'absolute bg-black bg-opacity-80 text-white text-[0.625rem] px-2 py-1 rounded pointer-events-none',
  };
}
