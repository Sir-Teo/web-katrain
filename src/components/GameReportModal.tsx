import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { FaBookOpen, FaBullseye, FaChartLine, FaInfoCircle, FaTimes } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { gameReviewHasWork, useGameStore } from '../store/gameStore';
import {
  GAME_REPORT_PHASES,
  MOVE_POLICY_CATEGORIES,
  collectReportGraphPoints,
  formatPolicyCategory,
  getPhaseCompactLabel,
  computeGameReport,
  describeReportSwing,
  getEntryContinuation,
  getPhaseAnalysisMoveRange,
  getPhaseLabel,
  getPhaseMoveRange,
  getPhaseThresholds,
  getReportStudyFocus,
  formatPolicyRank,
  formatReportTimestamp,
  getPointLossBucket,
  getReportRecoveries,
  getReportTurningPoints,
  sortMoveReportEntries,
  type GameReportMistakeSort,
  type GameReportPhaseFilter,
  type MoveReportEntry,
  type MovePolicyCategory,
  describeStudyFocusEntry,
} from '../utils/gameReport';
import type { CandidateMove, GameNode, Player } from '../types';
import { DEFAULT_BOARD_SIZE } from '../types';
import { ScoreWinrateGraph } from './ScoreWinrateGraph';
import { PanelHeaderButton } from './layout/ui';
import { PlayingLevelCard } from './PlayingLevelCard';
import { captureBoardSnapshot } from '../utils/boardSnapshot';
import { normalizeBoardSize } from '../utils/boardSize';
import { captureReportBoardSnapshot } from '../utils/reportBoardSnapshot';
import { formatGameInfoPlayer, readRootInfoValue } from '../utils/gameInfoDisplay';
import { computeGameTags } from '../utils/gameTags';
import { setTimedNotification } from '../utils/timedNotification';
import { afterAnimationFrames } from '../utils/animationFrame';
import { printWindow } from '../utils/print';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { describeHumanProfile } from '../utils/humanProfileLabel';
import { computeMoveTimes, formatMoveTime, hasMoveTimeData } from '../utils/moveTimes';
import { describeTimePressure, summarizePlayerTime, type PlayerTimeInsight } from '../utils/timeInsight';
import { getCurrentLineNodes } from '../utils/branchNavigation';
import { NO_VALUE } from '../utils/analysisSummary';
import { DEFAULT_EVAL_THRESHOLDS } from '../utils/nodeAnalysis';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import { MOVE_LABELS, describeMoveLabel } from '../utils/moveLabels';
import { MoveLabelIcon } from './MoveQualityIcon';
import { ReportPrintGraph } from './ReportPrintGraph';
import { buildContinuationDiagram } from '../utils/kifuDiagrams';
import { isReportReadyAnalysis } from '../utils/analysisCoverage';
import { useT } from '../i18n/useT';

interface GameReportModalProps {
  onClose: () => void;
  setReportHoverMove: (move: CandidateMove | null) => void;
}

const HISTOGRAM_COLORS = ['#fb7185', '#f97316', '#f59e0b', '#84cc16', '#38bdf8', '#94a3b8'];
const CRITICAL_SWING_THRESHOLD = 5;
const RECOVERY_THRESHOLD = 1.5;
// The guide's longer definitions are still English; they render with lang="en".
const POLICY_GUIDE: Array<{ category: MovePolicyCategory; detail: string }> = [
  { category: 'aiMove', detail: 'Engine top choice, or effectively tied with the top policy move.' },
  { category: 'good', detail: 'Rank 2-3, or at least 50% of the top move policy.' },
  { category: 'inaccuracy', detail: 'Rank 4-10, or at least 10% of the top move policy.' },
  { category: 'mistake', detail: 'Rank 11-20, or at least 2% of the top move policy.' },
  { category: 'blunder', detail: 'Outside the top 20 and below 2% of the top move policy.' },
];

function fmtPct(x: number | undefined): string {
  if (typeof x !== 'number' || !Number.isFinite(x)) return NO_VALUE;
  return `${(x * 100).toFixed(1)}%`;
}

function fmtNum(x: number | undefined, digits = 2): string {
  if (typeof x !== 'number' || !Number.isFinite(x)) return NO_VALUE;
  return x.toFixed(digits);
}

/**
 * Signed, with the sign taken after rounding: a raw -0.004 printed "-0.00",
 * a swing that is no swing at all.
 */
function fmtSigned(x: number | undefined, digits = 1): string {
  if (typeof x !== 'number' || !Number.isFinite(x)) return NO_VALUE;
  const rounded = Number(x.toFixed(digits));
  if (rounded === 0) return (0).toFixed(digits);
  return rounded > 0 ? `+${rounded.toFixed(digits)}` : rounded.toFixed(digits);
}

function fmtPolicyPct(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  return `${Math.round(value * 100)}%`;
}

function fmtWinRate(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  return `${(value * 100).toFixed(1)}%`;
}

/** A Black-perspective win rate, read from the side that played the move. */
function moverWinRate(value: number | undefined, player: 'black' | 'white'): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  return player === 'black' ? value : 1 - value;
}

function fmtWinSwing(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  return `${fmtSigned(value * 100, 1)}pp`;
}

function policyCategoryClass(category: MovePolicyCategory | undefined): string {
  switch (category) {
    case 'aiMove':
      return 'text-sky-500 border-sky-500/40 bg-sky-500/10';
    case 'good':
      return 'text-emerald-500 border-emerald-500/40 bg-emerald-500/10';
    case 'inaccuracy':
      return 'text-amber-600 border-amber-500/40 bg-amber-500/10';
    case 'mistake':
      return 'text-orange-600 border-orange-500/40 bg-orange-500/10';
    case 'blunder':
      return 'text-rose-500 border-rose-500/40 bg-rose-500/10';
    default:
      return 'text-[var(--ui-text-muted)] border-[var(--ui-border)] bg-[var(--ui-surface)]';
  }
}

function policyCategoryColor(category: MovePolicyCategory): string {
  switch (category) {
    case 'aiMove':
      return '#38bdf8';
    case 'good':
      return '#34d399';
    case 'inaccuracy':
      return '#fbbf24';
    case 'mistake':
      return '#fb923c';
    case 'blunder':
      return '#fb7185';
  }
}

function rootPropertiesForNode(node: GameNode): Record<string, string[]> {
  let root = node;
  while (root.parent) root = root.parent;
  return root.properties ?? {};
}

const isNodeInTree = (node: GameNode, rootId: string): boolean => {
  let cursor = node;
  while (cursor.parent) {
    if (!cursor.parent.children.includes(cursor)) return false;
    cursor = cursor.parent;
  }
  return cursor.id === rootId;
};

export const GameReportModal: React.FC<GameReportModalProps> = ({ onClose, setReportHoverMove }) => {
  const {
    currentNode,
    activeBranchChildIds,
    trainerEvalThresholds,
    labelThresholds,
    treeVersion,
    jumpToNode,
    gameAnalysisDone,
    gameAnalysisTotal,
    gameAnalysisType,
    gameAnalysisPhase,
    isGameAnalysisRunning,
    isInsertMode,
    startFastGameAnalysis,
    stopGameAnalysis,
    humanSlProfile,
    mistakeThreshold,
    rootNode,
    startMistakeDrill,
  } = useGameStore(
    (state) => ({
      currentNode: state.currentNode,
      rootNode: state.rootNode,
      activeBranchChildIds: state.activeBranchChildIds,
      trainerEvalThresholds: state.settings.trainerEvalThresholds,
      labelThresholds: getEffectiveEvalThresholds(state.settings),
      treeVersion: state.treeVersion,
      jumpToNode: state.jumpToNode,
      gameAnalysisDone: state.gameAnalysisDone,
      gameAnalysisTotal: state.gameAnalysisTotal,
      gameAnalysisType: state.gameAnalysisType,
      gameAnalysisPhase: state.gameAnalysisPhase,
      isGameAnalysisRunning: state.isGameAnalysisRunning,
      isInsertMode: state.isInsertMode,
      startFastGameAnalysis: state.startFastGameAnalysis,
      stopGameAnalysis: state.stopGameAnalysis,
      humanSlProfile: state.settings.humanSlProfile,
      mistakeThreshold: state.settings.mistakeThreshold,
      startMistakeDrill: state.startMistakeDrill,
    }),
    shallow
  );
  const humanProfileLabel = describeHumanProfile(humanSlProfile);
  const t = useT();
  const locale = t.locale;
  const policyCategoryLabel = (category: MovePolicyCategory | undefined) => formatPolicyCategory(category, locale);
  const colorName = (player: Player) => t(player === 'black' ? 'common.black' : 'common.white');
  // The report is about the line, not the position on it: stepping through
  // the game moves `currentNode` on every key press, and keying the four phase
  // reports on it rebuilt all of them each time. The line is fixed by its last
  // node -- the path from the root to a node is unique -- so that is the key.
  const lineNodes = useMemo(() => {
    void treeVersion;
    return getCurrentLineNodes(currentNode, activeBranchChildIds);
  }, [activeBranchChildIds, currentNode, treeVersion]);
  const lineEnd = lineNodes[lineNodes.length - 1] ?? currentNode;
  const hasMoveTimes = useMemo(
    () => hasMoveTimeData(computeMoveTimes(lineNodes, rootNode.properties)),
    [lineNodes, rootNode.properties]
  );
  const [phaseFilter, setPhaseFilter] = useState<GameReportPhaseFilter>('all');
  const [reportGraph, setReportGraph] = useState({ score: true, winrate: true, time: false });
  const [playerFilter, setPlayerFilter] = useState<'all' | Player>('all');
  const [bucketFilter, setBucketFilter] = useState<number | null>(null);
  const [policyFilter, setPolicyFilter] = useState<MovePolicyCategory | null>(null);
  const [mistakeSort, setMistakeSort] = useState<GameReportMistakeSort>('loss');
  const [showAllMistakes, setShowAllMistakes] = useState(false);
  const [outcomeRevealed, setOutcomeRevealed] = useState(false);
  const [reviewQueue, setReviewQueue] = useState<MoveReportEntry[]>([]);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [isPreparingPdf, setIsPreparingPdf] = useState(false);
  const [pdfSnapshots, setPdfSnapshots] = useState<Record<string, string | null>>({});
  const [showReportGuide, setShowReportGuide] = useState(false);
  useEscapeToClose(onClose, !showReportGuide);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();
  const reportGuideButtonRef = useRef<HTMLButtonElement>(null);
  const reportGuideCloseRef = useRef<HTMLButtonElement>(null);
  const snapshotTimerRef = useRef<number | null>(null);
  const boardSize = normalizeBoardSize(currentNode.gameState.board.length, DEFAULT_BOARD_SIZE);
  const sectionClass =
    'rounded-xl border ui-surface p-4 shadow-[0_10px_30px_rgba(0,0,0,0.35)] print-surface';
  const sectionTitleClass = 'text-[0.6875rem] font-semibold uppercase tracking-[0.2em] ui-text-faint';
  const labelClass = 'text-[var(--ui-text-muted)]';
  const valueClass = 'text-[var(--ui-text)]';
  const mutedClass = 'text-[var(--ui-text-muted)]';
  const faintClass = 'text-[var(--ui-text-faint)]';
  const secondaryPillClass =
    'inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]';
  const secondaryButtonClass =
    'inline-flex min-h-11 items-center justify-center rounded border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]';
  const insetSurfaceClass = 'rounded-lg border border-[var(--ui-border)] bg-[var(--ui-panel)]';
  const generatedAt = useMemo(() => new Date(), []);
  const playerNames = useMemo(() => {
    void treeVersion;
    const rootProps = rootPropertiesForNode(currentNode);
    return {
      black: formatGameInfoPlayer(
        readRootInfoValue(rootProps, 'PB'),
        readRootInfoValue(rootProps, 'BR'),
        'Black'
      ),
      white: formatGameInfoPlayer(
        readRootInfoValue(rootProps, 'PW'),
        readRootInfoValue(rootProps, 'WR'),
        'White'
      ),
    } satisfies Record<Player, string>;
  }, [currentNode, treeVersion]);
  const reportThresholds = useMemo(
    () => (trainerEvalThresholds?.length ? trainerEvalThresholds : DEFAULT_EVAL_THRESHOLDS),
    [trainerEvalThresholds]
  );

  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = `
      @media print {
        @page {
          size: A4 landscape;
          margin: 12mm;
        }
        html,
        body,
        #root {
          height: auto !important;
          overflow: visible !important;
        }
        body {
          background: #ffffff !important;
        }
        body > :not(.report-overlay) {
          display: none !important;
        }
        .report-overlay {
          position: static !important;
          display: block !important;
          inset: auto !important;
          width: 100% !important;
          height: auto !important;
          min-height: auto !important;
          padding: 0 !important;
          overflow: visible !important;
          background: transparent !important;
        }
        .report-overlay > :not(.report-print) {
          display: none !important;
        }
        .app-root {
          height: auto !important;
          min-height: auto !important;
          overflow: visible !important;
        }
        .report-print {
          position: static !important;
          display: block !important;
          left: auto !important;
          top: auto !important;
          width: 100% !important;
          max-width: none !important;
          max-height: none !important;
          height: auto !important;
          overflow: visible !important;
          background: #ffffff !important;
          border: 0 !important;
          border-radius: 0 !important;
          box-shadow: none !important;
          /* No 'Source Serif 4' ahead of these: this app ships no web font and
             loads none -- there is a test holding it to that -- so naming one
             only described a fallback as a choice. Times is what prints. */
          font-family: 'Times New Roman', Times, serif !important;
        }
        .report-print .report-scroll {
          padding: 0 !important;
          overflow: visible !important;
          max-height: none !important;
          height: auto !important;
        }
        .report-print .game-report-modal-header {
          display: none !important;
        }
        .report-print * {
          color: #0f172a !important;
          border-color: #e2e8f0 !important;
          box-shadow: none !important;
        }
        .report-print .print-surface {
          background: #ffffff !important;
        }
        .report-print .print-muted {
          color: #475569 !important;
        }
        /* The repeating rows on the cover page -- each critical swing, each
           recovery -- are single bordered lines, and a page boundary through
           one of them splits a move number from its numbers. This rule was
           written for them and reached nothing: the class had one occurrence
           in the file, its own definition. */
        .report-print .print-break-avoid {
          break-inside: avoid !important;
          page-break-inside: avoid !important;
        }
        .report-print .pdf-title {
          font-family: 'Source Sans 3', 'Helvetica Neue', Arial, sans-serif !important;
          font-weight: 600 !important;
          letter-spacing: 0.08em !important;
          text-transform: uppercase !important;
        }
        .report-print .pdf-meta {
          font-family: 'Source Sans 3', 'Helvetica Neue', Arial, sans-serif !important;
          text-transform: uppercase !important;
          letter-spacing: 0.12em !important;
          font-size: 10px !important;
          color: #64748b !important;
        }
        .report-print .pdf-page {
          break-after: page !important;
          page-break-after: always !important;
          padding: 8mm !important;
          margin: 0 !important;
          border: 1px solid #e2e8f0 !important;
          border-radius: 6px !important;
          background: #ffffff !important;
          width: 100% !important;
          max-width: none !important;
          box-sizing: border-box !important;
          min-height: 0 !important;
          display: flex !important;
          flex-direction: column !important;
        }
        .report-print .pdf-page:last-child {
          break-after: auto !important;
          page-break-after: auto !important;
        }
        /* Two mistakes to a page, side by side: one board to a landscape
           page left half of it blank. */
        .report-print .pdf-position-page {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
          gap: 8mm !important;
          align-items: start !important;
        }
        .report-print .pdf-position {
          display: flex !important;
          flex-direction: column !important;
          min-width: 0 !important;
        }
        .report-print .pdf-board {
          display: block !important;
          width: auto !important;
          max-width: 100% !important;
          height: 110mm !important;
          object-fit: contain !important;
        }
        .report-print .pdf-board-wrap {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          border: 1px solid #e2e8f0 !important;
          border-radius: 6px !important;
          padding: 4px !important;
          background: #f8fafc !important;
        }
        .report-print .pdf-columns {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
          gap: 8mm !important;
          align-items: start !important;
        }
        .report-print .pdf-table {
          width: 100% !important;
          border-collapse: collapse !important;
          font-size: 10.5px !important;
          line-height: 1.22 !important;
        }
        .report-print .pdf-table th,
        .report-print .pdf-table td {
          padding: 1px 4px !important;
          border-bottom: 1px solid #e2e8f0 !important;
          text-align: left !important;
          font-weight: 400 !important;
        }
        .report-print .pdf-table thead th {
          font-weight: 600 !important;
          color: #64748b !important;
        }
        .report-print .pdf-table .pdf-num {
          text-align: right !important;
          white-space: nowrap !important;
        }
        .report-print .pdf-box {
          border: 1px solid #cbd5e1 !important;
          border-radius: 6px !important;
          padding: 6px 8px !important;
        }
        .report-print .pdf-graph {
          margin: 2px 0 0 !important;
        }
        .report-print .pdf-graph-svg {
          display: block !important;
          width: 100% !important;
          height: auto !important;
          max-height: 40mm !important;
        }
        .report-print .pdf-graph-legend {
          display: flex !important;
          gap: 16px !important;
          font-size: 10.5px !important;
        }
        .report-print .pdf-graph-key {
          display: inline-flex !important;
          align-items: center !important;
          gap: 6px !important;
        }
        .report-print .pdf-preliminary {
          margin-top: 6px !important;
          border: 1.5px solid #b45309 !important;
          border-radius: 6px !important;
          padding: 5px 8px !important;
          font-size: 11px !important;
          background: #fffbeb !important;
        }
        .report-print .pdf-preliminary-label,
        .report-print .pdf-preliminary-tag {
          font-family: 'Helvetica Neue', Arial, sans-serif !important;
          font-weight: 700 !important;
          text-transform: uppercase !important;
          letter-spacing: 0.12em !important;
          color: #b45309 !important;
        }
        .report-print .pdf-preliminary-tag {
          font-size: 9px !important;
        }
        .report-print .pdf-page-tag {
          float: right !important;
        }
        .report-print .pdf-legend {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
          gap: 4px 16px !important;
          font-size: 10.5px !important;
        }
        .report-print .pdf-legend dt {
          font-weight: 700 !important;
        }
        .report-print .pdf-line {
          display: flex !important;
          flex-wrap: wrap !important;
          gap: 2px 10px !important;
          margin: 0 !important;
          padding: 0 !important;
          list-style: none !important;
          font-size: 10.5px !important;
        }
        .report-print .pdf-line-number {
          font-weight: 700 !important;
        }
        .report-print .pdf-line-beyond {
          color: #64748b !important;
        }
        .report-print .pdf-cover-title {
          font-size: 26px !important;
          letter-spacing: 0.18em !important;
        }
        .report-print .pdf-cover-subtitle {
          font-family: 'Source Sans 3', 'Helvetica Neue', Arial, sans-serif !important;
          font-size: 14px !important;
          letter-spacing: 0.12em !important;
          text-transform: uppercase !important;
          color: #64748b !important;
        }
        .report-print .pdf-section-title {
          font-family: 'Source Sans 3', 'Helvetica Neue', Arial, sans-serif !important;
          font-size: 11px !important;
          letter-spacing: 0.2em !important;
          text-transform: uppercase !important;
          color: #64748b !important;
        }
        .print-hide {
          display: none !important;
        }
        .print-only {
          display: block !important;
        }
      }
    `;
    document.head.appendChild(style);
    return () => {
      document.head.removeChild(style);
    };
  }, []);

  const reportsByPhase = useMemo(() => {
    void treeVersion;
    void gameAnalysisDone;
    void gameAnalysisTotal;
    const next = {} as Record<GameReportPhaseFilter, ReturnType<typeof computeGameReport>>;
    for (const phase of GAME_REPORT_PHASES) {
      // The line's end has no children, so no branch preference can extend it.
      next[phase.key] = computeGameReport({
        currentNode: lineEnd,
        thresholds: reportThresholds,
        phaseFilter: phase.key,
        labelThresholds,
      });
    }
    return next;
  }, [
    lineEnd,
    reportThresholds,
    labelThresholds,
    treeVersion,
    gameAnalysisDone,
    gameAnalysisTotal,
  ]);

  const report = reportsByPhase[phaseFilter] ?? reportsByPhase.all;
  const gameTags = useMemo(() => {
    void treeVersion;
    const wholeGame = reportsByPhase.all;
    return computeGameTags({
      entries: wholeGame.moveEntries,
      stats: wholeGame.stats,
      boardSize,
      moveCount: wholeGame.movesInFilter,
      result: readRootInfoValue(rootNode.properties ?? {}, 'RE'),
    });
  }, [boardSize, reportsByPhase, rootNode, treeVersion]);
  const phaseCounts = useMemo(() => {
    return GAME_REPORT_PHASES.reduce(
      (acc, phase) => {
        const phaseReport = reportsByPhase[phase.key];
        const analyzed = (phaseReport?.stats.black.numMoves ?? 0) + (phaseReport?.stats.white.numMoves ?? 0);
        const total = phaseReport?.movesInFilter ?? 0;
        acc[phase.key] = {
          analyzed,
          total,
        };
        return acc;
      },
      {} as Record<GameReportPhaseFilter, { analyzed: number; total: number }>
    );
  }, [reportsByPhase]);

  const phaseAccuracyRows = useMemo(() => {
    return GAME_REPORT_PHASES.filter((phase) => phase.key !== 'all').map((phase) => {
      const phaseReport = reportsByPhase[phase.key];
      return {
        key: phase.key,
        label: getPhaseLabel(phase.key, locale),
        players: (['black', 'white'] as const).reduce(
          (acc, player) => {
            const playerStats = phaseReport?.stats[player];
            acc[player] = {
              accuracy: playerStats && playerStats.numMoves > 0 ? playerStats.accuracy : undefined,
              numMoves: playerStats?.numMoves ?? 0,
            };
            return acc;
          },
          {} as Record<Player, { accuracy: number | undefined; numMoves: number }>
        ),
      };
    });
  }, [locale, reportsByPhase]);

  /**
   * What the clock cost each player. Only computed when the SGF carries one --
   * most local games do not, and the section stays out of the report entirely
   * rather than showing a row of dashes.
   */
  const timeInsights = useMemo(() => {
    if (!hasMoveTimes) return null;
    const times = computeMoveTimes(lineNodes, rootNode.properties);
    // Keyed by node, not move number: the two diverge once a line contains a
    // setup node, and pairing them wrongly attaches a mistake to a neighbouring
    // move's clock.
    const pointsLostByNodeId = new Map<string, number>();
    for (const entry of reportsByPhase.all?.moveEntries ?? []) {
      pointsLostByNodeId.set(entry.node.id, entry.pointsLost);
    }
    const forPlayer = (player: Player) =>
      summarizePlayerTime({ player, times, pointsLostByNodeId, mistakeThreshold });
    return { black: forPlayer('black'), white: forPlayer('white') };
  }, [hasMoveTimes, lineNodes, mistakeThreshold, reportsByPhase, rootNode.properties]);

  const gameResult = useMemo(() => readRootInfoValue(rootPropertiesForNode(currentNode), 'RE'), [currentNode]);
  // Spoiler shield: hide the outcome-revealing sections until the user opts in,
  // but only when there is actually a recorded result to spoil.
  const canShieldOutcome = !!(gameResult && gameResult.trim());
  const showOutcome = outcomeRevealed || !canShieldOutcome;

  const analyzedMoves = report.stats.black.numMoves + report.stats.white.numMoves;
  const totalMoves = report.movesInFilter;
  const coverage = totalMoves > 0 ? analyzedMoves / totalMoves : 0;
  const hasReviewTargets = totalMoves > 0;
  const hasFullCoverage = hasReviewTargets && coverage >= 0.999;
  const phaseLabel = getPhaseLabel(phaseFilter, locale);
  const reviewMoveRange = useMemo(() => getPhaseAnalysisMoveRange(boardSize, phaseFilter), [boardSize, phaseFilter]);
  // Keep naming the action even with nothing to review: the button is disabled in
  // that state and the status banner already says "No moves to review" and why, so
  // relabelling both button instances repeated that line three times on one screen.
  const runReviewLabel = t(`report.action.run.${phaseFilter}`);
  const reviewButtonLabel = isGameAnalysisRunning
    ? t('report.action.stop', {
        kind: t(`report.kind.${gameAnalysisType ?? 'analysis'}`),
        progress: gameAnalysisTotal > 0 ? ` (${gameAnalysisDone}/${gameAnalysisTotal})` : '',
      })
    : hasFullCoverage
      ? t(`report.action.rerun.${phaseFilter}`)
      : runReviewLabel;
  const coveragePercent = totalMoves > 0 ? Math.round(coverage * 100) : 0;
  // "Review game" grades every move with a shallow first pass and then
  // searches the costliest ones again; until it ends the figures are
  // preliminary and update in place.
  const reviewProgress = gameAnalysisTotal > 0 ? ` (${gameAnalysisDone}/${gameAnalysisTotal})` : '';
  const preliminaryDetail = !isGameAnalysisRunning || gameAnalysisType !== 'review'
    ? null
    : gameAnalysisPhase === 'keyMoves'
      ? t('report.status.detail.keyMoves', { progress: reviewProgress })
      : t('report.status.detail.pass', { progress: reviewProgress });
  const analysisStatusTitle = preliminaryDetail
    ? t('report.status.preliminary')
    : isGameAnalysisRunning
    ? t('report.status.running')
    : hasFullCoverage
      ? t('report.status.complete')
      : hasReviewTargets
        ? t('report.status.partial')
        : t('report.empty.title');
  const analysisStatusDetail = preliminaryDetail
    ? preliminaryDetail
    : isGameAnalysisRunning
    ? t('report.status.detail.running', { progress: reviewProgress })
    : hasFullCoverage
      ? t('report.status.detail.complete')
      : hasReviewTargets
        ? t('report.status.detail.partial', { analyzed: analyzedMoves, total: totalMoves, action: runReviewLabel })
        : t('report.status.detail.empty');
  const playerFilterLabel = playerFilter === 'all' ? t('report.allPlayers') : playerNames[playerFilter];
  const statsPlayers: Array<Player> = playerFilter === 'all' ? ['black', 'white'] : [playerFilter];
  const filteredReportEntries = useMemo(() => {
    return report.moveEntries.filter((entry) => {
      if (playerFilter !== 'all' && entry.player !== playerFilter) return false;
      if (bucketFilter != null && getPointLossBucket(entry.pointsLost, report.thresholds) !== bucketFilter) return false;
      if (policyFilter && entry.policy?.category !== policyFilter) return false;
      return true;
    });
  }, [bucketFilter, playerFilter, policyFilter, report.moveEntries, report.thresholds]);
  const allMistakes = useMemo(
    () => sortMoveReportEntries(filteredReportEntries, mistakeSort),
    [filteredReportEntries, mistakeSort]
  );
  const topMistakes = useMemo(
    () => (showAllMistakes ? allMistakes : allMistakes.slice(0, 10)),
    [allMistakes, showAllMistakes]
  );
  const studyFocus = useMemo(
    () => getReportStudyFocus({ reportsByPhase, phaseFilter, playerFilter, locale }),
    [locale, phaseFilter, playerFilter, reportsByPhase]
  );
  // Keep the printable PDF bounded even when the on-screen list shows all mistakes.
  const pdfMistakes = useMemo(() => allMistakes.slice(0, 10), [allMistakes]);
  const turningPoints = useMemo(
    () => getReportTurningPoints(filteredReportEntries, CRITICAL_SWING_THRESHOLD, 5),
    [filteredReportEntries]
  );
  const recoveries = useMemo(
    () => getReportRecoveries(filteredReportEntries, RECOVERY_THRESHOLD, 5),
    [filteredReportEntries]
  );
  const maxHist = Math.max(
    1,
    ...report.histogram.map((row) => Math.max(row.black, row.white))
  );
  const maxHistByPlayer = useMemo(() => {
    const maxBlack = Math.max(1, ...report.histogram.map((row) => row.black));
    const maxWhite = Math.max(1, ...report.histogram.map((row) => row.white));
    return { black: maxBlack, white: maxWhite };
  }, [report.histogram]);
  const playerDistributions = useMemo(() => {
    return (['black', 'white'] as const).map((player) => {
      const total = report.histogram.reduce((acc, row) => acc + row[player], 0);
      return {
        player,
        total,
        segments: report.labels.map((label, idx) => ({
          label,
          count: report.histogram[idx]?.[player] ?? 0,
          color: HISTOGRAM_COLORS[idx % HISTOGRAM_COLORS.length]!,
        })),
      };
    });
  }, [report.histogram, report.labels]);
  const bucketFilterLabel = bucketFilter == null ? null : report.labels[bucketFilter] ?? null;
  const policyFilterLabel = policyFilter ? policyCategoryLabel(policyFilter) : null;
  const mistakeSortLabel = mistakeSort === 'policy' ? t('report.mistakes.sortQuality') : t('report.mistakes.sortLoss');

  const activeFilterLabels = useMemo(() => {
    const labels = [phaseLabel, playerFilterLabel];
    if (bucketFilterLabel) labels.push(t('report.filter.loss', { bucket: bucketFilterLabel }));
    if (policyFilterLabel) labels.push(t('report.filter.quality', { category: policyFilterLabel }));
    return labels;
  }, [bucketFilterLabel, phaseLabel, playerFilterLabel, policyFilterLabel, t]);
  const keyStatRows: Array<{ label: string; description: string; value: (p: Player) => string }> = [
    {
      label: t('report.stat.moves'),
      description: t('report.stat.moves.help'),
      value: (p) => String(report.stats[p].numMoves),
    },
    {
      label: t('report.stat.accuracy'),
      description: t('report.stat.accuracy.help'),
      value: (p) => fmtNum(report.stats[p].accuracy, 1),
    },
    {
      label: t('report.stat.policyAccuracy'),
      description: t('report.stat.policyAccuracy.help'),
      value: (p) => fmtNum(report.stats[p].policyAccuracy, 1),
    },
    {
      label: t('report.stat.complexity'),
      description: t('report.stat.complexity.help'),
      value: (p) => fmtPct(report.stats[p].complexity),
    },
    {
      label: t('report.stat.meanLoss'),
      description: t('report.stat.meanLoss.help'),
      value: (p) => fmtNum(report.stats[p].meanPtLoss, 2),
    },
    {
      label: t('report.stat.meanSwing'),
      description: t('report.stat.meanSwing.help'),
      value: (p) => fmtSigned(report.stats[p].meanPtSwing, 2),
    },
    {
      label: t('report.stat.weightedLoss'),
      description: t('report.stat.weightedLoss.help'),
      value: (p) => fmtNum(report.stats[p].weightedPtLoss, 2),
    },
    {
      label: t('report.stat.totalLoss'),
      description: t('report.stat.totalLoss.help'),
      value: (p) => fmtNum(report.stats[p].totalPtLoss, 2),
    },
    {
      label: t('report.stat.netSwing'),
      description: t('report.stat.netSwing.help'),
      value: (p) => fmtSigned(report.stats[p].totalPtSwing, 2),
    },
    {
      label: t('report.stat.maxLoss'),
      description: t('report.stat.maxLoss.help'),
      value: (p) => fmtNum(report.stats[p].maxPtLoss, 2),
    },
    {
      label: t('report.stat.aiTop'),
      description: t('report.stat.aiTop.help'),
      value: (p) => fmtPct(report.stats[p].aiTopMove),
    },
    {
      label: t('report.stat.aiTop5'),
      description: t('report.stat.aiTop5.help'),
      value: (p) => fmtPct(report.stats[p].aiTop5Move),
    },
    {
      label: t('report.stat.aiApproved'),
      description: t('report.stat.aiApproved.help'),
      value: (p) => fmtPct(report.stats[p].aiApprovedMove),
    },
    {
      label: t('moveLabel.heading.onlyMove'),
      description: describeMoveLabel('onlyMove', labelThresholds, locale),
      value: (p) => String(report.stats[p].onlyMoves ?? 0),
    },
    {
      label: t('moveLabel.heading.miss'),
      description: describeMoveLabel('miss', labelThresholds, locale),
      value: (p) => String(report.stats[p].misses ?? 0),
    },
  ];
  const lossBucketGuide = useMemo(
    () =>
      report.labels.map((label, idx) => ({
        label,
        color: HISTOGRAM_COLORS[idx] ?? HISTOGRAM_COLORS[HISTOGRAM_COLORS.length - 1]!,
      })),
    [report.labels]
  );

  const graphRange = useMemo(() => {
    return getPhaseMoveRange(boardSize, phaseFilter);
  }, [boardSize, phaseFilter]);

  // Each printed mistake is the position before it, with the engine's line on
  // it as numbered stones and the point that was played crossed out. The data
  // is cheap and always ready; only the canvas images wait for printing.
  const pdfDiagrams = useMemo(() => pdfMistakes.map((entry) => {
    const line = getEntryContinuation(entry);
    const before = entry.node.parent?.gameState.board ?? entry.node.gameState.board;
    const move = entry.node.move;
    return {
      id: entry.node.id,
      entry,
      line,
      played: move && move.x >= 0 && move.y >= 0 ? { x: move.x, y: move.y } : null,
      diagram: buildContinuationDiagram({ board: before, firstPlayer: entry.player, moves: line }),
    };
  }), [pdfMistakes]);
  const pdfPages = useMemo(() => {
    const pages: Array<typeof pdfDiagrams> = [];
    for (let i = 0; i < pdfDiagrams.length; i += 2) pages.push(pdfDiagrams.slice(i, i + 2));
    return pages;
  }, [pdfDiagrams]);
  const buildPdfSnapshots = React.useCallback(() => {
    const next: Record<string, string | null> = {};
    for (const { id, diagram, played } of pdfDiagrams) {
      next[id] = captureReportBoardSnapshot({ board: diagram.board, numbered: diagram.markers, playedPoint: played });
    }
    return next;
  }, [pdfDiagrams]);

  const printGraphPoints = useMemo(() => {
    void treeVersion;
    void gameAnalysisDone;
    return collectReportGraphPoints(lineNodes, graphRange);
  }, [gameAnalysisDone, graphRange, lineNodes, treeVersion]);
  const printGraphHasData = printGraphPoints.some((point) => point.winRate !== null || point.scoreLead !== null);
  const printGraphMarkers = useMemo(
    () => pdfMistakes.map((entry, index) => ({ moveNumber: entry.moveNumber, label: String(index + 1) })),
    [pdfMistakes]
  );
  const printGraphBoundaries = useMemo(() => {
    if (phaseFilter !== 'all') return [];
    const { openingEnd, middleEnd } = getPhaseThresholds(boardSize);
    return [
      { moveNumber: openingEnd + 0.5, label: getPhaseLabel('middleGame', locale) },
      { moveNumber: middleEnd + 0.5, label: getPhaseLabel('endgame', locale) },
    ];
  }, [boardSize, locale, phaseFilter]);

  // Paper has no status card, so the printout says what the card says on
  // screen: figures from the quick graph alone, or from a first pass whose key
  // moves were never searched deeper, are preliminary.
  const valueOnlyPositions = useMemo(() => {
    void treeVersion;
    void gameAnalysisDone;
    return lineNodes.filter((node) => !!node.analysis && !isReportReadyAnalysis(node.analysis)).length;
  }, [gameAnalysisDone, lineNodes, treeVersion]);
  const keyMovesPending = useMemo(() => {
    void treeVersion;
    void gameAnalysisDone;
    void lineEnd;
    return analyzedMoves > 0 && gameReviewHasWork(useGameStore.getState());
  }, [analyzedMoves, gameAnalysisDone, lineEnd, treeVersion]);
  const printPreliminaryNote = preliminaryDetail
    ?? (analyzedMoves === 0 && valueOnlyPositions > 0
      ? t('report.print.quickGraphOnly')
      : keyMovesPending
        ? t('report.print.keyMovesPending')
        : null);
  const printPartialNote = analyzedMoves > 0 && analyzedMoves < totalMoves
    ? t('report.print.partial', { analyzed: analyzedMoves, total: totalMoves })
    : null;

  useEffect(() => {
    // The browser's own Print command also needs diagrams. React must commit
    // them before the synchronous print snapshot, as it does for our button.
    const beforePrint = () => { flushSync(() => setPdfSnapshots(buildPdfSnapshots())); };
    window.addEventListener('beforeprint', beforePrint);
    return () => window.removeEventListener('beforeprint', beforePrint);
  }, [buildPdfSnapshots]);

  const preparePrint = async () => {
    if (isPreparingPdf) return;
    setIsPreparingPdf(true);
    try {
      setPdfSnapshots(buildPdfSnapshots());
      await afterAnimationFrames(2);
      if (!printWindow()) {
        setTimedNotification(t('report.toast.printUnavailable'), 'error');
      }
    } finally {
      setIsPreparingPdf(false);
    }
  };

  const handlePrintReport = () => {
    void preparePrint();
  };

  const handleReviewClick = () => {
    if (isGameAnalysisRunning) stopGameAnalysis();
    else startFastGameAnalysis({ moveRange: reviewMoveRange });
  };

  const startReviewQueue = (entries: MoveReportEntry[]) => {
    if (entries.length === 0) return;
    setReviewQueue(entries);
    setReviewIndex(0);
    jumpToNode(entries[0]!.node);
  };

  const activeReview = reviewQueue[reviewIndex] ?? null;
  const reviewStep = (delta: number) => {
    if (reviewQueue.length === 0) return;
    const next = Math.max(0, Math.min(reviewQueue.length - 1, reviewIndex + delta));
    setReviewIndex(next);
    jumpToNode(reviewQueue[next]!.node);
  };

  const startPractice = (entry: MoveReportEntry) => {
    if (isInsertMode) {
      setTimedNotification(t('report.toast.insertMode'), 'error');
      return;
    }

    const target = entry.node.parent ?? entry.node;
    jumpToNode(target);
    window.setTimeout(() => {
      const latest = useGameStore.getState();
      if (!latest.isInsertMode && latest.currentNode.children.length > 0) {
        latest.toggleInsertMode();
      }
      setTimedNotification(t('report.toast.practice', { move: entry.moveNumber, player: playerNames[entry.player] }), 'info');
    }, 0);
    setReportHoverMove(null);
    onClose();
  };

  const formatPv = (pv?: string[], max = 12) => {
    if (!pv || pv.length === 0) return NO_VALUE;
    const sliced = pv.slice(0, max);
    return `${sliced.join(' ')}${pv.length > max ? ' ...' : ''}`;
  };

  const renderMistakeRows = (entries: MoveReportEntry[], showJump: boolean) => {
    return entries.map((entry) => {
      const previewMove = entry.topCandidate ?? null;
      const policy = entry.policy;
      const policyRank = formatPolicyRank(policy?.rank, locale);
      const policyTitle = policy
        ? t('report.row.policyTitle', {
            rank: policyRank,
            played: fmtPolicyPct(policy.playedPrior),
            top: fmtPolicyPct(policy.topPrior),
            relative: fmtPolicyPct(policy.relativePrior),
          })
        : t('report.row.policyUnavailable');
      return (
        <div
          key={`${entry.node.id}-${entry.moveNumber}`}
          className="contents"
          onMouseEnter={() => setReportHoverMove(previewMove)}
          onMouseLeave={() => setReportHoverMove(null)}
        >
          <div className={`col-span-2 font-mono ${valueClass}`}>#{entry.moveNumber}</div>
          <div className={`col-span-1 text-center font-semibold ${valueClass}`}>
            {entry.player === 'black' ? 'B' : 'W'}
          </div>
          <div className={`col-span-2 inline-flex items-center gap-1 font-mono ${valueClass}`}>
            {entry.move}
            {entry.label && (
              <MoveLabelIcon
                label={entry.label}
                size={12}
                title={`${t(`moveLabel.label.${entry.label}`)}: ${describeMoveLabel(entry.label, labelThresholds, locale)}`}
              />
            )}
          </div>
          <div className={`col-span-2 font-mono ${mutedClass}`}>
            {entry.topMove ?? NO_VALUE}
          </div>
          <div className="col-span-2 text-right font-mono text-rose-300">
            {fmtNum(entry.pointsLost, 2)}
          </div>
          <div className="col-span-3 text-right">
            {showJump ? (
              <div className="flex flex-wrap justify-end gap-1 print-hide">
                <button
                  type="button"
                  className={`px-2 py-1 ${secondaryButtonClass}`}
                  onClick={() => jumpToNode(entry.node)}
                >
                  {t('report.action.jump')}
                </button>
                <button
                  type="button"
                  className="px-2 py-1 rounded bg-[var(--ui-accent-soft)] border border-[var(--ui-accent)] text-[var(--ui-accent)] hover:brightness-110"
                  onClick={() => startPractice(entry)}
                >
                  <span className="inline-flex items-center gap-1"><FaBullseye /> {t('report.action.practice')}</span>
                </button>
              </div>
            ) : (
              <span className={mutedClass}>-</span>
            )}
          </div>
          <div className={`col-span-12 text-[0.625rem] font-mono print-muted ${faintClass}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span title={policyTitle}>
                {t('report.row.policy')} <span className={[
                  'inline-flex items-center rounded-full border px-1.5 py-0.5 font-semibold',
                  policyCategoryClass(policy?.category),
                ].join(' ')}>
                  {policyCategoryLabel(policy?.category)}
                </span>{' '}
                {t('report.row.ofTop', { rank: policyRank, percent: fmtPolicyPct(policy?.relativePrior) })}
              </span>
              {typeof entry.humanPrior === 'number' && (
                <span
                  title={entry.humanRank ? t('report.row.humanRank', { rank: entry.humanRank }) : t('report.row.human')}
                >
                  {humanProfileLabel}: {fmtPolicyPct(entry.humanPrior)}
                  {entry.humanRank ? ` · #${entry.humanRank}` : ''}
                </span>
              )}
              {/* The root win rate is Black's; the swing is signed for the
                  mover. Printing one beside the other read "Black's win rate
                  went up (-5.0pp)" under a White mistake, so both are shown
                  from the mover's side, and say whose. */}
              <span>
                {t('report.row.win', { player: colorName(entry.player) })} {fmtWinRate(moverWinRate(entry.winRateBefore, entry.player))} {'->'} {fmtWinRate(moverWinRate(entry.winRateAfter, entry.player))} ({fmtWinSwing(entry.winRateSwing)})
              </span>
              <span>PV: {formatPv(entry.pv)}</span>
            </div>
          </div>
        </div>
      );
    });
  };

  /**
   * The suggested line as the diagram's caption: every move numbered as on
   * the board, the ones past what the diagram draws set apart, and the moves
   * that could not be drawn where they were played ("7 at 3").
   */
  const renderPvTree = (line: readonly string[], diagram: ReturnType<typeof buildContinuationDiagram>) => {
    if (line.length === 0) {
      return <div className={`text-xs ${faintClass}`}>{t('report.line.unavailable')}</div>;
    }
    const max = 24;
    const nodes = line.slice(0, max);
    return (
      <div className="pdf-tree-line">
        <ol className="pdf-line">
          {nodes.map((move, idx) => (
            <li
              key={`${move}-${idx}`}
              className={`font-mono ${mutedClass} pdf-tree-node${idx >= diagram.shown ? ' pdf-line-beyond' : ''}`}
            >
              <span className="pdf-line-number">{idx + 1}</span> {move}
            </li>
          ))}
          {line.length > max && <li className={`pdf-line-more ${faintClass}`}>+{line.length - max}</li>}
        </ol>
        {diagram.repeats.length > 0 && (
          <div className={`mt-1 text-[0.6875rem] ${faintClass}`} data-report-line-repeats="true">
            {diagram.repeats.map((repeat) => t('report.line.repeat', { move: repeat.move, at: repeat.at })).join(', ')}
          </div>
        )}
        {diagram.passes.length > 0 && (
          <div className={`mt-1 text-[0.6875rem] ${faintClass}`}>
            {diagram.passes.map((move) => t('report.line.pass', { move })).join(', ')}
          </div>
        )}
        {line.length > diagram.shown && (
          <div className={`mt-1 text-[0.6875rem] ${faintClass}`}>
            {t('report.line.shown', { shown: diagram.shown })}
          </div>
        )}
      </div>
    );
  };

  const refreshSnapshot = async () => {
    setSnapshotError(null);
    try {
      const dataUrl = await captureBoardSnapshot();
      if (!dataUrl) {
        setSnapshotError(t('report.snapshot.unavailable'));
        return;
      }
      setSnapshotUrl(dataUrl);
    } catch {
      setSnapshotError(t('report.snapshot.unavailable'));
    }
  };

  useEffect(() => {
    if (snapshotTimerRef.current) {
      window.clearTimeout(snapshotTimerRef.current);
    }
    snapshotTimerRef.current = window.setTimeout(() => {
      void refreshSnapshot();
    }, 120);
    return () => {
      if (snapshotTimerRef.current) {
        window.clearTimeout(snapshotTimerRef.current);
      }
    };
  }, [treeVersion, currentNode?.id]);

  useEffect(() => {
    setPdfSnapshots({});
  }, [bucketFilter, mistakeSort, playerFilter, phaseFilter, policyFilter, treeVersion]);

  // The list's length follows what is asked for, not analysis landing: with
  // live analysis on, every result folded "Show all" back to ten.
  useEffect(() => {
    setShowAllMistakes(false);
  }, [bucketFilter, mistakeSort, playerFilter, phaseFilter, policyFilter]);

  useEffect(() => {
    setBucketFilter(null);
    setPolicyFilter(null);
  }, [phaseFilter]);

  // Re-hide the outcome when a different game is loaded (root node identity changes),
  // not on every in-report navigation.
  const rootNodeId = useMemo(() => {
    let root = currentNode;
    while (root.parent) root = root.parent;
    return root.id;
  }, [currentNode]);
  useEffect(() => {
    setOutcomeRevealed(false);
  }, [rootNodeId]);

  useEffect(() => {
    if (phaseFilter !== 'all' && phaseCounts[phaseFilter]?.total === 0) {
      setPhaseFilter('all');
    }
  }, [phaseCounts, phaseFilter]);

  // The queue belongs to a filter set and a game. It used to reset on every
  // tree change too, and stepping through it with live analysis on analyses
  // each position -- so the queue closed itself two seconds into each step.
  useEffect(() => {
    setReviewQueue([]);
    setReviewIndex(0);
    setReportHoverMove(null);
  }, [bucketFilter, mistakeSort, phaseFilter, playerFilter, policyFilter, rootNodeId, setReportHoverMove]);

  // A deleted move leaves the queue rather than stay there to be jumped to.
  useEffect(() => {
    void treeVersion;
    setReviewQueue((queue) => {
      const attached = queue.filter((entry) => isNodeInTree(entry.node, rootNodeId));
      return attached.length === queue.length ? queue : attached;
    });
  }, [rootNodeId, treeVersion]);

  useEffect(() => () => setReportHoverMove(null), [setReportHoverMove]);

  useEffect(() => {
    if (!showReportGuide) return;
    reportGuideCloseRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setShowReportGuide(false);
      window.setTimeout(() => reportGuideButtonRef.current?.focus({ preventScroll: true }), 0);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showReportGuide]);

  const closeReportGuide = () => {
    setShowReportGuide(false);
    window.setTimeout(() => reportGuideButtonRef.current?.focus({ preventScroll: true }), 0);
  };

  const dialog = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 report-overlay p-3 sm:p-6 mobile-safe-inset mobile-safe-area-bottom">
      <div
        className="game-report-modal ui-panel rounded-2xl shadow-2xl w-[92vw] max-w-[56rem] max-h-[90dvh] overflow-hidden flex flex-col report-print border"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-report-title"
      >
        <div className="game-report-modal-header flex items-center justify-between px-5 py-4 border-b border-[var(--ui-border)] ui-bar">
          <div>
            <div className="text-xs uppercase tracking-[0.2em] ui-text-faint">{t('report.eyebrow')}</div>
            <h2 id="game-report-title" className="text-lg font-semibold text-[var(--ui-text)]">
              {t('report.title')}
            </h2>
            <div className="mt-1 text-sm ui-text-muted">
              {t('report.players', { black: playerNames.black, white: playerNames.white })}
            </div>
            {showOutcome && gameTags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label={t('report.tags')}>
                {gameTags.map((tag) => (
                  <span
                    key={tag.id}
                    title={tag.description}
                    data-game-tag={tag.id}
                    className="inline-flex items-center rounded-full border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ui-accent)]"
                  >
                    {tag.label}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 print-hide">
            <button
              type="button"
              ref={reportGuideButtonRef}
              onClick={() => setShowReportGuide(true)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-semibold text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]"
              title={t('report.guide.open')}
              aria-label={t('report.guide.open')}
            >
              <FaInfoCircle aria-hidden="true" />
              <span className="hidden sm:inline">{t('report.guide.button')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
              title={t('common.close')}
              aria-label={t('report.close')}
            >
              <FaTimes aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="game-report-modal-body px-5 py-4 space-y-4 overflow-y-auto overscroll-contain report-scroll">
          {totalMoves === 0 ? (
            <div
              className="game-report-modal-empty print-hide flex min-h-[12rem] items-center justify-center px-5 py-8 text-center sm:min-h-[14rem]"
              data-game-report-empty="true"
            >
              <div className="max-w-md">
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-surface-2)] text-xl text-[var(--ui-accent)] shadow-[0_10px_30px_rgba(0,0,0,0.18)]">
                  <FaChartLine aria-hidden="true" />
                </div>
                <h3 className="mt-5 text-lg font-semibold text-[var(--ui-text)]">{t('report.empty.title')}</h3>
                <p className="mt-2 text-sm leading-6 text-[var(--ui-text-muted)]">
                  {t('report.empty.body')}
                </p>
              </div>
            </div>
          ) : (
            <div className="print-hide space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {GAME_REPORT_PHASES.map((b) => {
                const active = phaseFilter === b.key;
                const counts = phaseCounts[b.key] ?? { analyzed: 0, total: 0 };
                const disabled = b.key !== 'all' && counts.total === 0;
                const label = getPhaseLabel(b.key, locale);
                const tabLabel = disabled
                  ? t('report.phaseTab.empty', { phase: label })
                  : t.plural('report.phaseTab.label', counts.total, { phase: label, analyzed: counts.analyzed, count: counts.total });
                return (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => {
                      if (!disabled) setPhaseFilter(b.key);
                    }}
                    disabled={disabled}
                    aria-label={tabLabel}
                    title={
                      disabled
                        ? t('report.phaseTab.emptyTitle', { phase: label })
                        : t.plural('report.phaseTab.title', counts.total, { phase: label, analyzed: counts.analyzed, count: counts.total })
                    }
                    className={[
                      'min-h-11 min-w-0 inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg border text-sm font-semibold transition-colors sm:gap-2 sm:px-3',
                      active
                        ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-accent)] text-[var(--ui-accent)]'
                        : disabled
                          ? 'bg-[var(--ui-surface)] border-[var(--ui-border)] text-[var(--ui-text-muted)] opacity-55 cursor-not-allowed'
                          : 'bg-[var(--ui-surface)] border-[var(--ui-border)] text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]',
                    ].join(' ')}
                  >
                    <span className="min-w-0 sm:hidden">{getPhaseCompactLabel(b.key, locale)}</span>
                    <span className="hidden min-w-0 sm:inline">{label}</span>
                    <span className="shrink-0 rounded-full border border-current/20 px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none">
                      {counts.analyzed}/{counts.total}
                    </span>
                  </button>
                );
              })}
            </div>

          <div className="flex flex-wrap items-center gap-2 print-hide">
            {[
              { key: 'all', label: t('report.allPlayers') },
              { key: 'black', label: playerNames.black },
              { key: 'white', label: playerNames.white },
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPlayerFilter(opt.key as 'all' | Player)}
                className={[
                  'inline-flex min-h-11 items-center justify-center px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors',
                  playerFilter === opt.key
                    ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent)] border-[var(--ui-accent)]'
                    : 'bg-[var(--ui-surface)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
                ].join(' ')}
              >
                {opt.label}
              </button>
            ))}
            {bucketFilterLabel && (
              <button
                type="button"
                onClick={() => setBucketFilter(null)}
                className="inline-flex min-h-11 items-center justify-center px-3 py-1.5 rounded-full text-xs font-semibold border bg-[var(--ui-accent-soft)] border-[var(--ui-accent)] text-[var(--ui-accent)]"
                title={t('report.filter.clearLoss')}
              >
                {t('report.filter.loss', { bucket: bucketFilterLabel })} x
              </button>
            )}
            {policyFilter && policyFilterLabel && (
              <button
                type="button"
                onClick={() => setPolicyFilter(null)}
                className={[
                  'inline-flex min-h-11 items-center justify-center px-3 py-1.5 rounded-full text-xs font-semibold border',
                  policyCategoryClass(policyFilter),
                ].join(' ')}
                title={t('report.filter.clearQuality')}
              >
                {t('report.filter.quality', { category: policyFilterLabel })} x
              </button>
            )}
          </div>

          <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 shadow-[0_10px_30px_rgba(0,0,0,0.22)]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className={sectionTitleClass}>{analysisStatusTitle}</div>
                <div className="mt-1 text-sm text-[var(--ui-text-muted)]">{analysisStatusDetail}</div>
              </div>
              <button
                type="button"
                onClick={handleReviewClick}
                disabled={isPreparingPdf || (!isGameAnalysisRunning && !hasReviewTargets)}
                title={analysisStatusDetail}
                className={[
                  'min-h-11 shrink-0 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-60',
                  isGameAnalysisRunning
                    ? 'bg-rose-600/80 text-white hover:bg-rose-500'
                    : hasFullCoverage
                      ? 'bg-[var(--ui-surface-2)] text-[var(--ui-text)] border border-[var(--ui-border)] hover:brightness-110'
                      : 'ui-accent-bg hover:brightness-110',
                ].join(' ')}
              >
                {reviewButtonLabel}
              </button>
            </div>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--ui-surface-2)]"
              role="progressbar"
              aria-label={t('report.coverage')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={coveragePercent}
            >
              <div
                className={['h-full', hasFullCoverage ? 'bg-emerald-400' : 'bg-[var(--ui-accent)]'].join(' ')}
                style={{ width: `${coveragePercent}%` }}
              />
            </div>
          </div>

          {studyFocus && (
            <div className={sectionClass} data-game-report-study-focus="true" aria-label={t('report.focus.title')}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <FaBookOpen className="text-[var(--ui-accent)]" aria-hidden="true" />
                    <div className={sectionTitleClass}>{t('report.focus.title')}</div>
                  </div>
                  <div className={`mt-2 text-lg font-semibold ${valueClass}`}>{studyFocus.issueLabel}</div>
                  <div className={`mt-1 text-xs ${mutedClass}`}>
                    {t('report.focus.hint')}
                  </div>
                </div>
                <span className="shrink-0 rounded-full border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--ui-accent)]">
                  {getPhaseLabel(studyFocus.phase, locale)} · {playerNames[studyFocus.player]}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div>
                  <div className={faintClass}>{t('report.focus.analyzed')}</div>
                  <div className={`mt-1 font-mono text-sm ${valueClass}`}>{studyFocus.analyzedMoves}</div>
                </div>
                <div>
                  <div className={faintClass}>{t('report.focus.weightedLoss')}</div>
                  <div className={`mt-1 font-mono text-sm ${valueClass}`}>{fmtNum(studyFocus.weightedPtLoss, 2)}</div>
                </div>
                <div>
                  <div className={faintClass}>{t('report.focus.meanLoss')}</div>
                  <div className={`mt-1 font-mono text-sm ${valueClass}`}>{fmtNum(studyFocus.meanPtLoss, 2)}</div>
                </div>
                <div>
                  <div className={faintClass}>{t('report.focus.policy')}</div>
                  <div className={`mt-1 font-mono text-sm ${valueClass}`}>{fmtNum(studyFocus.policyAccuracy, 1)}</div>
                </div>
              </div>

              {studyFocus.policyProblem && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  <span className={mutedClass}>{t('report.focus.policyPattern')}</span>
                  <span className={[
                    'rounded-full border px-2 py-0.5 font-semibold',
                    policyCategoryClass(studyFocus.policyProblem.category),
                  ].join(' ')}>
                    {policyCategoryLabel(studyFocus.policyProblem.category)}
                  </span>
                  <span className={`font-mono ${faintClass}`}>
                    {t.plural('report.focus.policyCount', studyFocus.policyProblem.count, { count: studyFocus.policyProblem.count, percent: fmtPct(studyFocus.policyProblem.ratio) })}
                  </span>
                </div>
              )}

              <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <div className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--ui-text-faint)]">{t('report.focus.beginner')}</div>
                  <div className={`mt-1 ${mutedClass}`}>{studyFocus.beginnerTip}</div>
                </div>
                <div>
                  <div className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--ui-text-faint)]">{t('report.focus.pro')}</div>
                  <div className={`mt-1 ${mutedClass}`}>{studyFocus.proTip}</div>
                </div>
              </div>

              {studyFocus.topEntry && (
                <div className={`mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--ui-border)] pt-3 text-xs ${mutedClass}`}>
                  <span className={`font-mono font-semibold ${valueClass}`}>#{studyFocus.topEntry.moveNumber}</span>
                  <span>{studyFocus.topEntry.player === 'black' ? 'B' : 'W'} {studyFocus.topEntry.move}</span>
                  {(() => {
                    const described = describeStudyFocusEntry(studyFocus.topEntry!, locale);
                    return (
                      <>
                        <span className={described.lostPoints ? 'font-mono text-[var(--ui-danger)]' : `font-mono ${faintClass}`}>
                          {described.lossLabel}
                        </span>
                        <span>{described.engineLabel}</span>
                      </>
                    );
                  })()}
                  <div className="ml-auto flex flex-wrap gap-2 print-hide">
                    <button
                      type="button"
                      onClick={() => jumpToNode(studyFocus.topEntry!.node)}
                      className={`px-2 py-1 ${secondaryButtonClass}`}
                    >
                      {t('report.action.jump')}
                    </button>
                    <button
                      type="button"
                      onClick={() => startPractice(studyFocus.topEntry!)}
                      className="rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2 py-1 font-semibold text-[var(--ui-accent)] hover:brightness-110"
                    >
                      <span className="inline-flex items-center gap-1"><FaBullseye aria-hidden="true" /> {t('report.action.practice')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className={sectionClass}>
            <div className={sectionTitleClass}>{t('report.phaseAccuracy.title')}</div>
            <div className={['mt-3 grid gap-2 text-sm', statsPlayers.length === 2 ? 'grid-cols-3' : 'grid-cols-2'].join(' ')}>
              <div className={`text-xs uppercase tracking-wide ${faintClass}`}>{t('report.column.phase')}</div>
              {statsPlayers.map((player) => (
                <div key={`phase-acc-head-${player}`} className={`min-w-0 truncate text-center text-xs font-semibold ${faintClass}`} title={playerNames[player]}>
                  {playerNames[player]}
                </div>
              ))}
              {phaseAccuracyRows.map((row) => (
                <React.Fragment key={`phase-acc-${row.key}`}>
                  <div className={labelClass}>{row.label}</div>
                  {statsPlayers.map((player) => {
                    const cell = row.players[player];
                    const acc = cell?.accuracy;
                    const toneClass =
                      acc == null
                        ? faintClass
                        : acc >= 80
                          ? 'text-emerald-500'
                          : acc >= 60
                            ? 'text-amber-500'
                            : 'text-rose-400';
                    return (
                      <div key={`phase-acc-${row.key}-${player}`} className="text-center font-mono">
                        <span className={toneClass}>{fmtNum(acc, 1)}</span>
                        {cell && cell.numMoves > 0 && (
                          <span className={`ml-1 text-[0.625rem] ${faintClass}`}>/{cell.numMoves}</span>
                        )}
                      </div>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
            <p className={`mt-3 text-xs ${faintClass}`}>
              {t('report.phaseAccuracy.note')}
            </p>
          </div>

          {timeInsights && (
            <div className={sectionClass}>
              <div className={sectionTitleClass}>{t('report.time.title')}</div>
              <div className={['mt-3 grid gap-2 text-sm', statsPlayers.length === 2 ? 'grid-cols-3' : 'grid-cols-2'].join(' ')}>
                <div className={`text-xs uppercase tracking-wide ${faintClass}`}>{t('report.time.clock')}</div>
                {statsPlayers.map((player) => (
                  <div key={`time-head-${player}`} className={`min-w-0 truncate text-center text-xs font-semibold ${faintClass}`} title={playerNames[player]}>
                    {playerNames[player]}
                  </div>
                ))}
                {([
                  [t('report.time.typical'), (i: PlayerTimeInsight) => (i.measuredMoves > 0 ? formatMoveTime(i.medianSeconds) : NO_VALUE)],
                  [t('report.time.total'), (i: PlayerTimeInsight) => (i.measuredMoves > 0 ? formatMoveTime(i.totalSeconds) : NO_VALUE)],
                  [t('report.time.longest'), (i: PlayerTimeInsight) => (i.slowest ? `${formatMoveTime(i.slowest.seconds)} · #${i.slowest.moveNumber}` : NO_VALUE)],
                  [t('report.time.onMistakes'), (i: PlayerTimeInsight) => (i.medianOnMistakes === null ? NO_VALUE : formatMoveTime(i.medianOnMistakes))],
                ] as const).map(([label, read]) => (
                  <React.Fragment key={`time-row-${label}`}>
                    <div className={labelClass}>{label}</div>
                    {statsPlayers.map((player) => (
                      <div key={`time-${label}-${player}`} className="text-center font-mono">
                        {read(timeInsights[player])}
                      </div>
                    ))}
                  </React.Fragment>
                ))}
              </div>
              {statsPlayers.map((player) => {
                const sentence = describeTimePressure(timeInsights[player]);
                if (!sentence) return null;
                return (
                  <div key={`time-note-${player}`} className={`mt-2 text-xs ${mutedClass}`}>
                    <span className="font-semibold">{playerNames[player]}:</span> <span lang="en">{sentence}</span>
                  </div>
                );
              })}
              <div className={`mt-2 text-xs ${faintClass}`} lang="en">
                From the clock recorded in the SGF. Moves the file does not
                determine a time for — a renewed byo-yomi period, most often —
                are left out rather than counted as instant.
              </div>
            </div>
          )}

          <div className={sectionClass}>
            <div className={sectionTitleClass}>{t('report.keyStats.title')}</div>
            <div className={['mt-3 grid gap-2 text-sm', statsPlayers.length === 2 ? 'grid-cols-3' : 'grid-cols-2'].join(' ')}>
              <div className={`text-xs uppercase tracking-wide ${faintClass}`}>{t('report.column.metric')}</div>
              {statsPlayers.map((player) => (
                <div key={player} className={`min-w-0 truncate text-center text-xs font-semibold ${faintClass}`} title={playerNames[player]}>
                  {playerNames[player]}
                </div>
              ))}

              {keyStatRows.map(({ label, description, value }) => (
                <React.Fragment key={label}>
                  <div className={labelClass} title={description} aria-label={`${label}. ${description}`}>
                    {label}
                  </div>
                  {statsPlayers.map((player) => (
                    <div key={`${label}-${player}`} className={`text-center font-mono ${valueClass}`}>
                      {value(player)}
                    </div>
                  ))}
                </React.Fragment>
              ))}
            </div>
            <p className={`mt-3 text-xs ${faintClass}`}>
              {t('report.keyStats.note')}
            </p>
          </div>

          <div className={sectionClass} data-game-report-playing-level="true">
            <div className={sectionTitleClass}>{t('report.playingLevel')}</div>
            <PlayingLevelCard playerNames={playerNames} />
          </div>

          <div className={sectionClass}>
            <div className={sectionTitleClass}>{t('report.policyQuality.title')}</div>
            <div className={['mt-3 grid gap-4', statsPlayers.length === 2 ? 'sm:grid-cols-2' : 'grid-cols-1'].join(' ')}>
              {statsPlayers.map((player) => {
                const distribution = report.stats[player].policyDistribution;
                const total = distribution?.total ?? 0;
                return (
                  <div key={player} className={`${insetSurfaceClass} p-3`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className={`flex items-center gap-2 text-sm font-semibold ${valueClass}`}>
                        <span
                          className={[
                            'h-2.5 w-2.5 rounded-full border',
                            player === 'black' ? 'game-report-player-swatch--black' : 'game-report-player-swatch--white',
                          ].join(' ')}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 truncate" title={playerNames[player]}>{playerNames[player]}</span>
                      </div>
                      <div className="text-right">
                        <div className={`text-[0.625rem] uppercase tracking-wide ${faintClass}`}>{t('report.stat.policyAccuracy')}</div>
                        <div className={`font-mono text-sm ${valueClass}`}>{fmtNum(report.stats[player].policyAccuracy, 1)}</div>
                      </div>
                    </div>
                    <div className="mt-3 h-4 rounded-full bg-[var(--ui-surface-2)] overflow-hidden flex border border-[var(--ui-border)]">
                      {total === 0 ? (
                        <div className="h-full w-full bg-[var(--ui-border)]" />
                      ) : (
                        MOVE_POLICY_CATEGORIES
                          .filter((category) => (distribution?.[category] ?? 0) > 0)
                          .map((category) => {
                            const count = distribution?.[category] ?? 0;
                            return (
                              <div
                                key={`${player}-${category}`}
                                className="h-full"
                                style={{
                                  width: `${(count / total) * 100}%`,
                                  backgroundColor: policyCategoryColor(category),
                                }}
                                title={`${policyCategoryLabel(category)}: ${count}`}
                              />
                            );
                          })
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {MOVE_POLICY_CATEGORIES.map((category) => {
                        const count = distribution?.[category] ?? 0;
                        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                        const active = policyFilter === category && (playerFilter === 'all' || playerFilter === player);
                        const playerLabel = playerNames[player];
                        const categoryLabel = policyCategoryLabel(category);
                        return (
                          <button
                            type="button"
                            key={`${player}-${category}-legend`}
                            onClick={() => {
                              setPlayerFilter(player);
                              setPolicyFilter((prev) => (prev === category && playerFilter === player ? null : category));
                            }}
                            disabled={count === 0}
                            aria-pressed={active}
                            aria-label={
                              count === 0
                                ? t('report.policyFilter.empty', { player: playerLabel, category: categoryLabel })
                                : t.plural('report.policyFilter.label', count, { player: playerLabel, category: categoryLabel, count, percent: pct })
                            }
                            title={
                              count === 0
                                ? t('report.policyFilter.emptyTitle', { player: playerLabel, category: categoryLabel })
                                : t('report.policyFilter.title', { player: playerLabel, category: categoryLabel })
                            }
                            className={[
                              'inline-flex min-h-11 items-center gap-1 rounded-full border px-2 py-1 text-[0.625rem] transition-colors desktop-shell:min-h-0',
                              active
                                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent)] ring-1 ring-[var(--ui-accent)]'
                                : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
                              count === 0 ? 'opacity-45 cursor-not-allowed hover:bg-[var(--ui-surface)]' : '',
                            ].join(' ')}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: policyCategoryColor(category) }}
                              aria-hidden="true"
                            />
                            <span>{categoryLabel}</span>
                            <span className="font-mono text-[var(--ui-text-muted)]">{count}</span>
                            <span className="font-mono text-[var(--ui-text-faint)]">{pct}%</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className={sectionClass}>
            <div className="flex items-center justify-between">
              <div className={sectionTitleClass}>{t('report.snapshot.title')}</div>
              <button
                type="button"
                onClick={refreshSnapshot}
                className={`px-3 py-1 text-xs font-semibold print-hide ${secondaryPillClass}`}
              >
                {t('report.snapshot.refresh')}
              </button>
            </div>
            <div className={`mt-3 p-3 flex items-center justify-center ${insetSurfaceClass}`}>
              {snapshotUrl ? (
                <img
                  src={snapshotUrl}
                  alt={t('report.snapshot.alt')}
                  className="max-h-[260px] w-auto rounded-md border border-[var(--ui-border)]"
                />
              ) : (
                <div className={`text-sm ${mutedClass}`}>
                  {snapshotError ?? t('report.snapshot.capturing')}
                </div>
              )}
            </div>
            <div className={`mt-2 text-xs print-muted ${mutedClass}`}>
              {t('report.snapshot.note')}
            </div>
          </div>

          {!showOutcome && (
            <div className={`${sectionClass} print-hide`}>
              <div className="flex flex-col items-center gap-3 py-4 text-center">
                <div className={sectionTitleClass}>{t('report.spoiler.title')}</div>
                <p className={`max-w-sm text-sm ${mutedClass}`}>
                  {t('report.spoiler.body')}
                </p>
                <button
                  type="button"
                  onClick={() => setOutcomeRevealed(true)}
                  className="min-h-11 rounded-lg px-4 py-2 text-sm font-semibold ui-accent-bg hover:brightness-110"
                >
                  {t('report.spoiler.reveal')}
                </button>
              </div>
            </div>
          )}
          {showOutcome && (
          <React.Fragment>
          <div className={sectionClass}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className={sectionTitleClass}>{t('report.graph.title')}</div>
                <span className="text-[0.625rem] uppercase tracking-wide px-2 py-0.5 rounded-full ui-accent-soft border print-hide">
                  {t('report.graph.live')}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <PanelHeaderButton
                  label={t('report.graph.score')}
                  colorClass="bg-blue-600/30"
                  active={reportGraph.score}
                  onClick={() => setReportGraph((prev) => ({ ...prev, score: !prev.score }))}
                />
                <PanelHeaderButton
                  label={t('report.graph.winRate')}
                  colorClass="bg-green-600/30"
                  active={reportGraph.winrate}
                  onClick={() => setReportGraph((prev) => ({ ...prev, winrate: !prev.winrate }))}
                />
                {/* Only offered when the SGF carries a clock. Most local games
                    have none, and a toggle that can only ever draw nothing is
                    worse than no toggle. */}
                {hasMoveTimes && (
                  <PanelHeaderButton
                    label={t('report.time.title')}
                    colorClass="bg-amber-600/30"
                    active={reportGraph.time}
                    onClick={() => setReportGraph((prev) => ({ ...prev, time: !prev.time }))}
                  />
                )}
              </div>
            </div>
            <div className={`mt-3 p-2 ${insetSurfaceClass}`}>
              {reportGraph.score || reportGraph.winrate || (hasMoveTimes && reportGraph.time) ? (
                <div style={{ height: 160 }}>
                  <ScoreWinrateGraph
                    // Keyed on what it shows, not on analysis progress: a key
                    // that changed every 0.9s rebuilt the graph and threw its
                    // keyboard focus and hover away. Its own memos follow the
                    // tree and the review.
                    key={`${graphRange?.start ?? 0}-${graphRange?.end ?? 'all'}-${reportGraph.score ? 's' : ''}${reportGraph.winrate ? 'w' : ''}${reportGraph.time ? 't' : ''}`}
                    showScore={reportGraph.score}
                    showWinrate={reportGraph.winrate}
                    showTime={hasMoveTimes && reportGraph.time}
                    range={graphRange}
                  />
                </div>
              ) : (
                <div className={`h-20 flex items-center justify-center text-sm ${faintClass}`}>{t('report.graph.hidden')}</div>
              )}
            </div>
            <div className={`mt-2 text-xs ${mutedClass}`}>
              {t.sentences(t('report.graph.note'), hasMoveTimes && t('report.graph.timeNote'))}
            </div>
          </div>

          <div className={sectionClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className={sectionTitleClass}>{t('report.swings.title')}</div>
              <span className={`rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1 text-[0.625rem] font-semibold uppercase tracking-wide ${mutedClass}`}>
                {t('report.swings.badge', { count: turningPoints.length, threshold: CRITICAL_SWING_THRESHOLD })}
              </span>
            </div>
            {turningPoints.length === 0 ? (
              <div className={`mt-2 text-sm ${faintClass}`}>{t('report.swings.none')}</div>
            ) : (
              <div className="mt-3 space-y-2">
                {turningPoints.map((entry) => (
                  <div
                    key={`${entry.node.id}-swing-${entry.moveNumber}`}
                    className={`flex flex-wrap items-center gap-2 px-3 py-2 text-xs ${insetSurfaceClass}`}
                  >
                    <span className={`font-mono font-semibold ${valueClass}`}>#{entry.moveNumber}</span>
                    <span className={`rounded-full border border-[var(--ui-border)] px-2 py-0.5 font-semibold ${mutedClass}`}>
                      {entry.player === 'black' ? 'B' : 'W'} {entry.move}
                    </span>
                    <span className={`font-mono ${mutedClass}`}>
                      {fmtSigned(entry.scoreBefore)} {'->'} {fmtSigned(entry.scoreAfter)}
                    </span>
                    <span className={['font-mono font-semibold', entry.winRateSwing >= 0 ? 'text-emerald-300' : 'text-rose-300'].join(' ')}>
                      {t('report.swing.win', { swing: fmtWinSwing(entry.winRateSwing) })}
                    </span>
                    <span className={['font-mono font-semibold', entry.scoreDelta >= 0 ? valueClass : mutedClass].join(' ')}>
                      {describeReportSwing(entry, locale)}
                    </span>
                    {entry.policy && (
                      <span className={[
                        'rounded-full border px-2 py-0.5 font-semibold',
                        policyCategoryClass(entry.policy.category),
                      ].join(' ')}>
                        {policyCategoryLabel(entry.policy.category)} {formatPolicyRank(entry.policy.rank, locale)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => jumpToNode(entry.node)}
                      className={`ml-auto px-2 py-1 print-hide ${secondaryButtonClass}`}
                    >
                      {t('report.action.jump')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={sectionClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className={sectionTitleClass}>{t('report.recoveries.title')}</div>
              <span className={`rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1 text-[0.625rem] font-semibold uppercase tracking-wide ${mutedClass}`}>
                {recoveries.length} over {RECOVERY_THRESHOLD} pts
              </span>
            </div>
            {recoveries.length === 0 ? (
              <div className={`mt-2 text-sm ${faintClass}`}>{t('report.recoveries.none')}</div>
            ) : (
              <div className="mt-3 space-y-2">
                {recoveries.map((entry) => (
                  <div
                    key={`${entry.node.id}-recovery-${entry.moveNumber}`}
                    className={`flex flex-wrap items-center gap-2 px-3 py-2 text-xs ${insetSurfaceClass}`}
                  >
                    <span className={`font-mono font-semibold ${valueClass}`}>#{entry.moveNumber}</span>
                    <span className={`rounded-full border border-[var(--ui-border)] px-2 py-0.5 font-semibold ${mutedClass}`}>
                      {entry.player === 'black' ? 'B' : 'W'} {entry.move}
                    </span>
                    <span className={`font-mono ${mutedClass}`}>
                      {fmtSigned(entry.scoreBefore)} {'->'} {fmtSigned(entry.scoreAfter)}
                    </span>
                    <span className={['font-mono font-semibold', entry.winRateSwing >= 0 ? 'text-emerald-300' : 'text-rose-300'].join(' ')}>
                      {t('report.swing.win', { swing: fmtWinSwing(entry.winRateSwing) })}
                    </span>
                    <span className="font-mono font-semibold text-emerald-300">
                      {describeReportSwing(entry, locale)}
                    </span>
                    {entry.policy && (
                      <span className={[
                        'rounded-full border px-2 py-0.5 font-semibold',
                        policyCategoryClass(entry.policy.category),
                      ].join(' ')}>
                        {policyCategoryLabel(entry.policy.category)} {formatPolicyRank(entry.policy.rank, locale)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => jumpToNode(entry.node)}
                      className={`ml-auto px-2 py-1 print-hide ${secondaryButtonClass}`}
                    >
                      {t('report.action.jump')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          </React.Fragment>
          )}

          <div className={sectionClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className={sectionTitleClass}>{t('report.mistakes.title')}</div>
                <div
                  className="inline-flex rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] p-0.5 print-hide"
                  aria-label={t('report.mistakes.sortOrder')}
                >
                  {[
                    { key: 'loss', label: t('report.mistakes.sortLoss'), title: t('report.mistakes.sortLossTitle') },
                    { key: 'policy', label: t('report.mistakes.sortQuality'), title: t('report.mistakes.sortQualityTitle') },
                  ].map((option) => {
                    const active = mistakeSort === option.key;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => setMistakeSort(option.key as GameReportMistakeSort)}
                        aria-pressed={active}
                        title={option.title}
                        className={[
                          'min-h-11 rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold transition-colors desktop-shell:min-h-0',
                          active
                            ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent)]'
                            : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]',
                        ].join(' ')}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center gap-2 print-hide">
                {allMistakes.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setShowAllMistakes((prev) => !prev)}
                    aria-pressed={showAllMistakes}
                    className={`px-3 py-1 text-xs font-semibold ${secondaryPillClass}`}
                    title={showAllMistakes ? t('report.mistakes.showTopTitle') : t('report.mistakes.showAllTitle', { count: allMistakes.length })}
                  >
                    {showAllMistakes ? t('report.mistakes.showTop') : t('report.mistakes.showAll', { count: allMistakes.length })}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startReviewQueue(topMistakes)}
                  disabled={topMistakes.length === 0}
                  className={`px-3 py-1 text-xs font-semibold disabled:opacity-40 ${secondaryPillClass}`}
                >
                  {t('report.mistakes.review', { count: topMistakes.length })}
                </button>
                {/* The review queue walks the mistakes and shows each answer;
                    the drill hides it and asks for the move instead. Closing
                    the report is part of starting one -- the drill happens on
                    the board this modal is covering. */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    startMistakeDrill(playerFilter === 'all' ? 'both' : playerFilter);
                  }}
                  disabled={allMistakes.length === 0}
                  title={t('report.mistakes.drillTitle')}
                  className={`px-3 py-1 text-xs font-semibold disabled:opacity-40 ${secondaryPillClass}`}
                >
                  {t('report.mistakes.drill')}
                </button>
              </div>
            </div>
            {activeReview && (
              <div className={`mt-3 p-3 print-hide ${insetSurfaceClass}`}>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={sectionTitleClass}>{t('report.mistakes.queue')}</span>
                  <span className={`font-mono ${mutedClass}`}>
                    {reviewIndex + 1}/{reviewQueue.length}
                  </span>
                  <span className={mutedClass}>
                    {t('report.print.moveBy', { move: activeReview.moveNumber, player: playerNames[activeReview.player] })} · {activeReview.move}
                  </span>
                  <span className="font-mono text-rose-300">{describeStudyFocusEntry(activeReview, locale).lossLabel}</span>
                  {activeReview.policy && (
                    <span className={[
                      'rounded-full border px-2 py-0.5 font-semibold',
                      policyCategoryClass(activeReview.policy.category),
                    ].join(' ')}>
                      {policyCategoryLabel(activeReview.policy.category)} {formatPolicyRank(activeReview.policy.rank, locale)} · {fmtPolicyPct(activeReview.policy.relativePrior)}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startPractice(activeReview)}
                      className="px-2 py-1 rounded border border-[var(--ui-accent)] text-[var(--ui-accent)] hover:brightness-110"
                    >
                      {t('report.action.practice')}
                    </button>
                    <button
                      type="button"
                      onClick={() => reviewStep(-1)}
                      disabled={reviewIndex === 0}
                      className={`px-2 py-1 disabled:opacity-40 ${secondaryButtonClass}`}
                    >
                      {t('report.mistakes.prev')}
                    </button>
                    <button
                      type="button"
                      onClick={() => reviewStep(1)}
                      disabled={reviewIndex >= reviewQueue.length - 1}
                      className={`px-2 py-1 disabled:opacity-40 ${secondaryButtonClass}`}
                    >
                      {t('report.mistakes.next')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReviewQueue([])}
                      className={`px-2 py-1 ${secondaryButtonClass}`}
                    >
                      {t('common.close')}
                    </button>
                  </div>
                </div>
                <div className={`mt-2 text-xs ${mutedClass}`}>
                  {t('report.mistakes.playedPreferred', { move: activeReview.move, best: activeReview.topMove ?? NO_VALUE })}
                </div>
              </div>
            )}
            {topMistakes.length === 0 ? (
              <div className={`mt-2 text-sm ${faintClass}`}>{t('report.mistakes.none')}</div>
            ) : (
              <div className={`mt-3 grid grid-cols-12 gap-2 text-xs ${mutedClass}`}>
                <div className="col-span-2 uppercase tracking-wide text-[0.625rem]">{t('report.column.move')}</div>
                <div className="col-span-1 text-center uppercase tracking-wide text-[0.625rem]">P</div>
                <div className="col-span-2 uppercase tracking-wide text-[0.625rem]">{t('report.column.played')}</div>
                <div className="col-span-2 uppercase tracking-wide text-[0.625rem]">{t('report.column.top')}</div>
                <div className="col-span-2 text-right uppercase tracking-wide text-[0.625rem]">{t('report.column.loss')}</div>
                <div className="col-span-3 text-right uppercase tracking-wide text-[0.625rem]">{t('report.column.action')}</div>
                {renderMistakeRows(topMistakes, true)}
              </div>
            )}
          </div>

          <div className={sectionClass}>
            <div className="flex items-center justify-between">
              <div className={sectionTitleClass}>{t('report.histogram.title')}</div>
              <div className={`flex items-center gap-2 text-[0.625rem] ${mutedClass}`}>
                <span className="inline-flex items-center gap-1"><span className="game-report-histogram-swatch game-report-histogram-bar--black" />{t('common.black')}</span>
                <span className="inline-flex items-center gap-1"><span className="game-report-histogram-swatch game-report-histogram-bar--white" />{t('common.white')}</span>
              </div>
            </div>
            <div className="mt-3 space-y-2">
              {playerDistributions.map(({ player, total, segments }) => (
                <div key={player}>
                  <div className={`mb-1 flex items-center justify-between text-[0.625rem] uppercase tracking-wide ${faintClass}`}>
                    <span>{t('report.histogram.distribution', { player: colorName(player) })}</span>
                    <span>{t.plural('library.moveCount', total, { count: total })}</span>
                  </div>
                  <div className="h-3 rounded-full bg-[var(--ui-surface-2)] overflow-hidden flex border border-[var(--ui-border)]">
                    {total === 0 ? (
                      <div className="h-full w-full bg-[var(--ui-border)]" />
                    ) : (
                      segments
                        .filter((segment) => segment.count > 0)
                        .map((segment) => (
                          <button
                            type="button"
                            key={`${player}-${segment.label}`}
                            className="h-full hover:brightness-125 focus-visible:z-10"
                            onClick={() => {
                              setPlayerFilter(player);
                              setBucketFilter(report.labels.findIndex((label) => label === segment.label));
                            }}
                            title={`${segment.label}: ${segment.count}`}
                            style={{
                              width: `${(segment.count / total) * 100}%`,
                              backgroundColor: segment.color,
                            }}
                            aria-label={`${colorName(player)} ${segment.label}: ${segment.count}`}
                          />
                        ))
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-12 gap-2 text-xs">
              <div className={`col-span-3 uppercase tracking-wide text-[0.625rem] ${faintClass}`}>{t('report.histogram.threshold')}</div>
              <div className={`col-span-5 uppercase tracking-wide text-[0.625rem] ${faintClass}`}>{t('report.histogram.column')}</div>
              {playerFilter === 'all' ? (
                <>
                  <div className={`col-span-2 text-center uppercase tracking-wide text-[0.625rem] ${faintClass}`}>B</div>
                  <div className={`col-span-2 text-center uppercase tracking-wide text-[0.625rem] ${faintClass}`}>W</div>
                </>
              ) : (
                <div className={`col-span-4 text-center uppercase tracking-wide text-[0.625rem] ${faintClass}`}>
                  {playerNames[playerFilter]}
                </div>
              )}

              {report.labels
                .map((label, idx) => ({ label, idx }))
                .map(({ label, idx }) => {
                  const row = report.histogram[idx]!;
                  const blackWidth = `${Math.round((row.black / maxHist) * 100)}%`;
                  const whiteWidth = `${Math.round((row.white / maxHist) * 100)}%`;
                  const singleWidth =
                    playerFilter === 'black'
                      ? `${Math.round((row.black / maxHistByPlayer.black) * 100)}%`
                      : `${Math.round((row.white / maxHistByPlayer.white) * 100)}%`;
                  return (
                    <React.Fragment key={label}>
                      <div className={`col-span-3 ${mutedClass}`}>{label}</div>
                      <div className="col-span-5">
                        {/* The 8px bar is the inner span, centred by the grid, so the
                            wrapper is free to be a real target. lg:h-2 shrank it to
                            the graphic's own height, leaving an 8px strip to hit;
                            h-6 clears the 24px floor and changes nothing visible.
                            The h-11 touch size below lg was already right. */}
                        <button
                          type="button"
                          className="grid h-11 w-full place-items-center rounded-full hover:brightness-125 lg:h-6"
                          onClick={() => setBucketFilter(bucketFilter === idx ? null : idx)}
                          aria-label={`Filter loss bucket ${label}`}
                        >
                          <span
                            className={[
                              'flex h-2 w-full overflow-hidden rounded-full bg-[var(--ui-surface-2)]',
                              bucketFilter === idx ? 'ring-2 ring-[var(--ui-accent)]' : '',
                            ].join(' ')}
                            aria-hidden="true"
                          >
                            {playerFilter === 'all' ? (
                              <>
                                <span className="h-full game-report-histogram-bar--black" style={{ width: blackWidth }} />
                                <span className="h-full game-report-histogram-bar--white" style={{ width: whiteWidth }} />
                              </>
                            ) : (
                              <span
                                className={[
                                  'h-full',
                                  playerFilter === 'black'
                                    ? 'game-report-histogram-bar--black'
                                    : 'game-report-histogram-bar--white',
                                ].join(' ')}
                                style={{ width: singleWidth }}
                              />
                            )}
                          </span>
                        </button>
                      </div>
                      {playerFilter === 'all' ? (
                        <>
                          <div className={`col-span-2 text-center font-mono ${valueClass}`}>{row.black}</div>
                          <div className={`col-span-2 text-center font-mono ${valueClass}`}>{row.white}</div>
                        </>
                      ) : (
                        <div className={`col-span-4 text-center font-mono ${valueClass}`}>
                          {playerFilter === 'black' ? row.black : row.white}
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
            </div>
          </div>
            </div>
          )}

          <div className="hidden print-only report-print-doc" data-report-print="true">
            <section className="pdf-page pdf-summary-page">
              <div className="flex items-start justify-between gap-6">
                <div className="min-w-0">
                  <div className="pdf-cover-subtitle">{t('report.printBrand')}</div>
                  <div className="pdf-cover-title pdf-title">{t('report.title')}</div>
                  <div className="mt-1 text-sm font-semibold text-slate-700">
                    {t('report.players', { black: playerNames.black, white: playerNames.white })}
                  </div>
                </div>
                <div className="shrink-0 text-right text-xs text-slate-600">
                  {formatReportTimestamp(generatedAt)}
                  {printPreliminaryNote && <div className="pdf-preliminary-tag" data-report-preliminary="true">{t('report.print.preliminary')}</div>}
                </div>
              </div>
              {printPreliminaryNote && (
                <div className="pdf-preliminary print-break-avoid" data-report-preliminary-note="true">
                  <span className="pdf-preliminary-label">{t('report.print.preliminary')}</span> {printPreliminaryNote}
                </div>
              )}
              <div className="mt-3 grid grid-cols-4 gap-4 text-sm">
                <div>
                  <div className="pdf-section-title">{t('report.column.phase')}</div>
                  <div className="font-semibold text-slate-900">{phaseLabel}</div>
                </div>
                <div>
                  <div className="pdf-section-title">{t('report.print.coverage')}</div>
                  <div className="font-semibold text-slate-900">{fmtPct(coverage)}</div>
                </div>
                <div>
                  <div className="pdf-section-title">{t('report.print.analyzedMoves')}</div>
                  <div className="font-semibold text-slate-900">{analyzedMoves}/{totalMoves || 0}</div>
                </div>
                <div>
                  <div className="pdf-section-title">{t('report.print.filters')}</div>
                  <div className="text-xs text-slate-700">
                    {t.list(activeFilterLabels)} · {t('report.filter.sort', { sort: mistakeSortLabel })}
                  </div>
                </div>
              </div>
              {printPartialNote && <div className="mt-1 text-xs text-slate-700">{printPartialNote}</div>}
              {printGraphHasData && (
                <div className="mt-3 print-break-avoid">
                  <div className="pdf-section-title">{t('report.print.graph')}</div>
                  <ReportPrintGraph
                    points={printGraphPoints}
                    markers={printGraphMarkers}
                    boundaries={printGraphBoundaries}
                    labels={{
                      title: t('report.print.graphTitle'),
                      winRate: t('report.print.graphWinRate'),
                      scoreLead: t('report.print.graphScore'),
                      move: t('report.column.move'),
                    }}
                  />
                  {printGraphMarkers.length > 0 && (
                    <div className="text-[0.6875rem] text-slate-600">{t('report.print.graphMarkers')}</div>
                  )}
                </div>
              )}
              {analyzedMoves === 0 ? (
                <div className="mt-4 text-sm text-slate-600">{t('report.print.noAnalyzed')}</div>
              ) : (
                <div className="pdf-columns mt-3">
                  <div className="min-w-0">
                    <div className="pdf-section-title">{t('report.keyStats.title')}</div>
                    <table className="pdf-table mt-1">
                      <thead>
                        <tr>
                          <th scope="col">{t('report.column.metric')}</th>
                          {statsPlayers.map((player) => (
                            <th key={`pdf-stats-${player}`} scope="col" className="pdf-num">{playerNames[player]}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {keyStatRows.map(({ label, value }) => (
                          <tr key={`pdf-${label}`}>
                            <th scope="row">{label}</th>
                            {statsPlayers.map((player) => (
                              <td key={`pdf-${label}-${player}`} className="pdf-num font-mono">{value(player)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="min-w-0 space-y-3">
                    <div data-report-print-phase-accuracy="true">
                      <div className="pdf-section-title">{t('report.phaseAccuracy.title')}</div>
                      <table className="pdf-table mt-1">
                        <thead>
                          <tr>
                            <th scope="col">{t('report.column.phase')}</th>
                            {statsPlayers.map((player) => (
                              <th key={`pdf-phase-${player}`} scope="col" className="pdf-num">{playerNames[player]}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {phaseAccuracyRows.map((row) => (
                            <tr key={`pdf-phase-${row.key}`}>
                              <th scope="row">{row.label}</th>
                              {statsPlayers.map((player) => {
                                const cell = row.players[player];
                                return (
                                  <td key={`pdf-phase-${row.key}-${player}`} className="pdf-num font-mono">
                                    {fmtNum(cell?.accuracy, 1)}
                                    {cell && cell.numMoves > 0 ? <span className="text-slate-500"> /{cell.numMoves}</span> : null}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="mt-1 text-[0.6875rem] text-slate-600">
                        {t('report.phaseAccuracy.printNote')}
                      </div>
                    </div>
                    {studyFocus && (
                      <div className="pdf-box print-break-avoid" data-report-print-study-focus="true">
                        <div className="flex items-baseline justify-between gap-3">
                          <div className="pdf-section-title">{t('report.focus.title')}</div>
                          <div className="text-[0.6875rem] text-slate-600">
                            {getPhaseLabel(studyFocus.phase, locale)} · {playerNames[studyFocus.player]}
                          </div>
                        </div>
                        <div className="mt-1 text-sm font-semibold text-slate-900">{studyFocus.issueLabel}</div>
                        {studyFocus.policyProblem && (
                          <div className="mt-1 text-[0.6875rem] text-slate-700">
                            {t('report.focus.policyPattern')} {policyCategoryLabel(studyFocus.policyProblem.category)} · {t.plural('report.focus.policyCount', studyFocus.policyProblem.count, { count: studyFocus.policyProblem.count, percent: fmtPct(studyFocus.policyProblem.ratio) })}
                          </div>
                        )}
                        <div className="mt-1 text-[0.6875rem] text-slate-700">
                          <span className="font-semibold">{t('report.focus.beginnerLabel')}</span> {studyFocus.beginnerTip}
                        </div>
                        <div className="mt-0.5 text-[0.6875rem] text-slate-700">
                          <span className="font-semibold">{t('report.focus.proLabel')}</span> {studyFocus.proTip}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>

            {analyzedMoves > 0 && (
              <section className="pdf-page pdf-detail-page">
                {printPreliminaryNote && <div className="pdf-preliminary-tag pdf-page-tag" data-report-preliminary="true">{t('report.print.preliminary')}</div>}
                <div className="pdf-section-title">{t('report.policyQuality.title')}</div>
                <div className={['mt-1 grid gap-3 text-xs', statsPlayers.length === 2 ? 'grid-cols-2' : 'grid-cols-1'].join(' ')}>
                  {statsPlayers.map((player) => {
                    const distribution = report.stats[player].policyDistribution;
                    const total = distribution?.total ?? 0;
                    return (
                      <div key={`pdf-policy-${player}`} className="rounded border border-slate-300 p-2">
                        <div className="flex items-center justify-between gap-3">
                          <div className="truncate font-semibold text-slate-900">{playerNames[player]}</div>
                          <div className="font-mono text-slate-700">Policy acc. {fmtNum(report.stats[player].policyAccuracy, 1)}</div>
                        </div>
                        <div className="mt-1.5 flex h-2 overflow-hidden rounded bg-slate-200">
                          {total === 0 ? (
                            <div className="h-full w-full bg-slate-300" />
                          ) : (
                            MOVE_POLICY_CATEGORIES
                              .filter((category) => (distribution?.[category] ?? 0) > 0)
                              .map((category) => {
                                const count = distribution?.[category] ?? 0;
                                return (
                                  <div
                                    key={`pdf-policy-${player}-${category}`}
                                    className="h-full"
                                    style={{
                                      width: `${(count / total) * 100}%`,
                                      backgroundColor: policyCategoryColor(category),
                                    }}
                                  />
                                );
                              })
                          )}
                        </div>
                        <div className="mt-1.5 grid grid-cols-5 gap-1">
                          {MOVE_POLICY_CATEGORIES.map((category) => {
                            const count = distribution?.[category] ?? 0;
                            const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                            return (
                              <div key={`pdf-policy-label-${player}-${category}`} className="min-w-0">
                                <div className="truncate text-slate-600">{policyCategoryLabel(category)}</div>
                                <div className="font-mono text-slate-900">
                                  {count} ({pct}%)
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-4">
                  <div className="min-w-0">
                    <div className="pdf-section-title">{t('report.swings.title')}</div>
                    {turningPoints.length === 0 ? (
                      <div className="mt-1 text-xs text-slate-600">{t('report.swings.none')}</div>
                    ) : (
                      <div className="mt-1 space-y-1 text-xs">
                        {turningPoints.map((entry) => (
                          <div
                            key={`${entry.node.id}-pdf-swing-${entry.moveNumber}`}
                            className="print-break-avoid flex items-center justify-between gap-4 rounded border border-slate-300 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div>
                                <span className="font-semibold text-slate-900">{t('report.swing.move', { move: entry.moveNumber })}</span>
                                <span className="text-slate-700"> {playerNames[entry.player]} {entry.move}</span>
                              </div>
                              <div className="font-semibold text-slate-900">{describeReportSwing(entry, locale)}</div>
                            </div>
                            <div className="shrink-0 text-right font-mono text-slate-700">
                              <div>{fmtSigned(entry.scoreBefore)} {'->'} {fmtSigned(entry.scoreAfter)}</div>
                              <div>{t('report.swing.win', { swing: fmtWinSwing(entry.winRateSwing) })}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="pdf-section-title">{t('report.recoveries.title')}</div>
                    {recoveries.length === 0 ? (
                      <div className="mt-1 text-xs text-slate-600">{t('report.recoveries.none')}</div>
                    ) : (
                      <div className="mt-1 space-y-1 text-xs">
                        {recoveries.map((entry) => (
                          <div
                            key={`${entry.node.id}-pdf-recovery-${entry.moveNumber}`}
                            className="print-break-avoid flex items-center justify-between gap-4 rounded border border-slate-300 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div>
                                <span className="font-semibold text-slate-900">{t('report.swing.move', { move: entry.moveNumber })}</span>
                                <span className="text-slate-700"> {playerNames[entry.player]} {entry.move}</span>
                              </div>
                              <div className="font-semibold text-slate-900">{describeReportSwing(entry, locale)}</div>
                            </div>
                            <div className="shrink-0 text-right font-mono text-slate-700">
                              <div>{fmtSigned(entry.scoreBefore)} {'->'} {fmtSigned(entry.scoreAfter)}</div>
                              <div>{t('report.swing.win', { swing: fmtWinSwing(entry.winRateSwing) })}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className="mt-3 pdf-box print-break-avoid" data-report-print-legend="true">
                  <div className="pdf-section-title">{t('report.legend.title')}</div>
                  <dl className="pdf-legend mt-1">
                    <div>
                      <dt>{t('report.stat.accuracy')}</dt>
                      <dd>
                        100 × 0.75<sup>L</sup>. {t('report.legend.accuracy')}
                      </dd>
                    </div>
                    {MOVE_LABELS.map((label) => (
                      <div key={`pdf-legend-${label}`}>
                        <dt className="inline-flex items-center gap-1">
                          <MoveLabelIcon label={label} size={11} />
                          {t(`moveLabel.label.${label}`)}
                        </dt>
                        <dd>{t.sentences(describeMoveLabel(label, labelThresholds, locale), t('report.legend.atYourLevel'))}</dd>
                      </div>
                    ))}
                    <div>
                      <dt>{t('report.stat.policyAccuracy')}</dt>
                      <dd>{t('report.legend.policy')}</dd>
                    </div>
                    <div>
                      <dt>{t('report.legend.diagrams')}</dt>
                      <dd>{t('report.legend.diagramsBody')}</dd>
                    </div>
                  </dl>
                </div>
              </section>
            )}

            {pdfPages.map((page, pageIndex) => (
              <section key={page.map(({ id }) => id).join('-')} className="pdf-page pdf-position-page">
                {page.map(({ id, entry, line, diagram }, slot) => {
                  const index = pageIndex * 2 + slot;
                  const dataUrl = pdfSnapshots[id] ?? null;
                  return (
                    <article key={id} className="pdf-position print-break-avoid" data-report-print-mistake={index + 1}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="pdf-section-title">
                            {t('report.print.mistakeOf', { index: index + 1, total: pdfMistakes.length })}
                          </div>
                          <div className="text-base font-semibold text-slate-900">
                            {t('report.print.moveBy', { move: entry.moveNumber, player: playerNames[entry.player] })}
                          </div>
                        </div>
                        <div className="shrink-0 text-right text-[0.6875rem] text-slate-600">
                          {getPhaseLabel(entry.phase, locale)}
                          {printPreliminaryNote && <div className="pdf-preliminary-tag" data-report-preliminary="true">{t('report.print.preliminary')}</div>}
                        </div>
                      </div>
                      <div className="text-xs text-slate-700">
                        {t('report.print.facts', { played: entry.move, best: entry.topMove ?? NO_VALUE, loss: fmtNum(entry.pointsLost, 2), swing: fmtWinSwing(entry.winRateSwing) })}
                        {entry.label && (
                          <span className="ml-1 inline-flex items-center gap-1 font-semibold">
                            · <MoveLabelIcon label={entry.label} size={10} /> {t(`moveLabel.label.${entry.label}`)}
                          </span>
                        )}
                      </div>
                      <div className="pdf-board-wrap mt-1.5">
                        {dataUrl ? (
                          <img
                            src={dataUrl}
                            alt={t('report.print.boardAlt', { move: entry.moveNumber, played: entry.move, first: entry.topMove ?? t('report.print.firstMove') })}
                            className="pdf-board"
                          />
                        ) : (
                          <div className="text-[0.625rem] text-slate-500">{t('report.print.snapshotUnavailable')}</div>
                        )}
                      </div>
                      <div className="mt-1.5 text-[0.6875rem] text-slate-700">
                        {t('report.print.caption', { move: entry.move, player: colorName(entry.player) })}
                      </div>
                      <div className="mt-1">{renderPvTree(line, diagram)}</div>
                    </article>
                  );
                })}
              </section>
            ))}
          </div>
        </div>

        <div className="game-report-modal-footer px-5 py-4 ui-bar border-t border-[var(--ui-border)] flex flex-wrap items-center justify-between gap-3 print-hide">
          {/* The review button lives in the status card above, next to the text
              explaining why you'd run it and the bar it advances — repeating it
              here rendered the same button twice on one screen. */}
          <div className="flex flex-wrap items-center gap-2">
            {totalMoves > 0 && (
              <button
                type="button"
                onClick={handlePrintReport}
                className="min-h-11 px-4 py-2 bg-[var(--ui-surface-2)] not-disabled:hover:brightness-110 text-[var(--ui-text)] border border-[var(--ui-border)] rounded-lg font-semibold disabled:opacity-60"
                disabled={isPreparingPdf}
              >
                {isPreparingPdf
                  ? t('report.print.preparing')
                  : t('report.print.button')}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-4 py-2 ui-accent-bg hover:brightness-110 rounded-lg font-semibold"
          >
            {t('report.done')}
          </button>
        </div>
      </div>
      {showReportGuide && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 print-hide"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-guide-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeReportGuide();
          }}
        >
          <div className="ui-panel flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--ui-border)] px-5 py-4 ui-bar">
              <div>
                <div className={sectionTitleClass}>{t('report.guide.title')}</div>
                <h3 id="report-guide-title" className="text-lg font-semibold text-[var(--ui-text)]">
                  {t('report.guide.heading')}
                </h3>
              </div>
              <button
                type="button"
                ref={reportGuideCloseRef}
                onClick={closeReportGuide}
                className="ui-control grid shrink-0 place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
                aria-label={t('report.guide.close')}
                title={t('report.guide.close')}
              >
                <FaTimes aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-5 overflow-y-auto px-5 py-4 text-sm">
              <section>
                <div className={sectionTitleClass}>{t('report.policyQuality.title')}</div>
                <div className="mt-3 divide-y divide-[var(--ui-border)] rounded-lg border border-[var(--ui-border)]">
                  {POLICY_GUIDE.map(({ category, detail }) => (
                    <div key={category} className="grid gap-2 px-3 py-2 sm:grid-cols-[8rem_1fr]">
                      <div className="inline-flex items-center gap-2 font-semibold text-[var(--ui-text)]">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: policyCategoryColor(category) }}
                          aria-hidden="true"
                        />
                        {policyCategoryLabel(category)}
                      </div>
                      <div className="text-[var(--ui-text-muted)]" lang="en">{detail}</div>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <div className={sectionTitleClass}>{t('report.guide.buckets')}</div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {lossBucketGuide.map(({ label, color }) => (
                    <span
                      key={label}
                      className="inline-flex items-center gap-2 rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-1 font-mono text-xs text-[var(--ui-text)]"
                    >
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                      {label}
                    </span>
                  ))}
                </div>
                <p className="mt-2 text-xs text-[var(--ui-text-muted)]" lang="en">
                  Point loss uses consecutive analyzed positions, so gaps in analysis are excluded from the report.
                </p>
              </section>

              <section>
                <div className={sectionTitleClass}>{t('report.guide.coreMetrics')}</div>
                <dl className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <dt className="font-semibold text-[var(--ui-text)]">{t('report.stat.accuracy')}</dt>
                    <dd className="mt-1 text-xs text-[var(--ui-text-muted)]" data-report-accuracy-formula="true">
                      100 × 0.75<sup>L</sup>. {t('report.legend.accuracy')}
                    </dd>
                  </div>
                  {MOVE_LABELS.map((label) => (
                    <div key={label}>
                      <dt className="inline-flex items-center gap-1.5 font-semibold text-[var(--ui-text)]">
                        <MoveLabelIcon label={label} size={13} />
                        {t(`moveLabel.label.${label}`)}
                      </dt>
                      <dd className="mt-1 text-xs text-[var(--ui-text-muted)]">
                        {t.sentences(describeMoveLabel(label, labelThresholds, locale), t('report.legend.atYourLevel'))}
                      </dd>
                    </div>
                  ))}
                  <div>
                    <dt className="font-semibold text-[var(--ui-text)]">{t('report.stat.policyAccuracy')}</dt>
                    <dd className="mt-1 text-xs text-[var(--ui-text-muted)]" lang="en">
                      Average quality score from the policy category distribution.
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[var(--ui-text)]">{t('report.stat.complexity')}</dt>
                    <dd className="mt-1 text-xs text-[var(--ui-text-muted)]" lang="en">
                      How much policy mass sits on point-losing alternatives.
                    </dd>
                  </div>
                </dl>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
};
