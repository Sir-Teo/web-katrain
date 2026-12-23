import type { InsertProgress } from '../../utils/insertMode';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './dashboard.css';
import { Icon, type IconName } from './icons';
import type { CandidateMove, GameRules, GameSettings, Player } from '../../types';
import type { BranchInfo } from '../../utils/branchNavigation';
import type { AnalysisControlsState } from '../layout/types';
import { formatMoveLabel } from '../layout/ui-utils';
import { MoveTree } from '../MoveTree';
import { ScoreWinrateGraph } from '../ScoreWinrateGraph';
import { getScoreWinrateGraphTheme } from '../../utils/scoreWinrateGraphTheme';
import { useResolvedUiTheme } from '../../hooks/useResolvedUiTheme';
import { TenukiRow } from '../TenukiRow';
import { RememberPositionButton } from '../RememberPositionButton';
import { practiceActionLabel, practiceDueBadgeText } from '../../hooks/usePracticeDue';
import { buildStudyMenuItems } from './studyMenu';
import { CandidateMoveList } from '../CandidateMoveList';
import { AnalysisExperienceToggle } from '../AnalysisExperienceToggle';
import { NotesPanel } from '../NotesPanel';
import { Timer } from '../Timer';
import { LanguageSwitcher } from '../layout/LanguageSwitcher';
import { useT } from '../../i18n/useT';
import type { PlainMessageKey, Translator } from '../../i18n/translate';
import { getDashboardLayoutMode, type DashboardLayoutMode } from '../../utils/dashboardLayout';
import { LIBRARY_OPEN_STORAGE_KEY } from '../../utils/layoutPreferences';
import { APP_BUILD_LABEL, APP_COMMIT_URL, APP_ISSUE_REPORT_URL } from '../../utils/appInfo';
import { formatEngineBackendLabel, formatEngineModelSource, getEngineModelSource } from '../../utils/engineStatusSummary';
import { AnalysisModelNotice } from '../AnalysisModelNotice';
import { saveSettingsActiveTab } from '../../utils/settingsTabs';
import { DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from '../../utils/nodeAnalysis';
import { formatEvalThreshold, getEffectiveEvalThresholds } from '../../utils/studentLevel';
import { classifyNodeMoveQuality } from '../../utils/moveQuality';
import { MoveQualityIcon } from '../MoveQualityIcon';
import { ReviewGameEntry } from '../ReviewGameEntry';
import { evalColorToCss, getKaTrainEvalColors } from '../../utils/katrainTheme';
import { ANALYSIS_VISIT_PRESETS, clampAnalysisVisits, visitPresetLabel } from '../../utils/visitPresets';
import { rulesOf } from '../../utils/goRules';
import { GameInfoPanel } from '../GameInfoPanel';
import { formatReadableScoreLead, formatWinRateFavorLabel, pointsLostExplanation, summarizePointsLost } from '../../utils/analysisSummary';
import { useGameStore } from '../../store/gameStore';
import { selectHasAnalysisMetrics, selectIsOnMainLine, useLiveEvaluation } from '../../store/derivedSelectors';
import { summarizeSwing } from '../../utils/territorySwing';
import { readLocalStorage, writeLocalStorage } from '../../utils/storage';
import { getResizeObserverConstructor } from '../../utils/resizeObserver';
import { createFrameThrottle } from '../../utils/animationFrame';
import { useDocumentFlag } from '../../hooks/useDocumentFlag';
import { useShortcutLabels } from '../../hooks/useShortcutLabels';
import { getLayoutSurfaces } from '../../utils/layoutPreset';

type EngineState = 'ready' | 'running' | 'loading' | 'error';

interface DesktopDashboardProps {
  // ---- slots (heavy components, read from the store themselves) ----
  board: React.ReactNode;
  boardControls?: React.ReactNode;

  // ---- game meta ----
  blackName: string;
  whiteName: string;
  blackRank: string;
  whiteRank: string;
  capturedBlack: number;
  capturedWhite: number;
  komi: number;
  boardSize: number;
  handicap: number;
  rules: GameRules;
  result: string | null;
  currentPlayer: Player;
  moveCount: number;
  totalMoves: number;
  loadedFileName: string | null;
  /** The players, or the file when nobody is named (see gameSubject). */
  gameTitle?: string;
  dirty: boolean;
  /** True while a mistake drill is asking about this position; see `mistakeDrill`. */
  drillHidesAnswer: boolean;
  /** `${x},${y}` of the candidate whose variation is on the board, or null. */
  hoveredCandidateKey: string | null;
  onHoverCandidate: (move: CandidateMove | null) => void;
  branchInfo: BranchInfo;

  // ---- analysis ----
  showAnalysis: boolean;

  // ---- engine ----
  engineState: EngineState;
  enginePillLabel: string;
  /* No `engineMeta`: the pill shows `enginePillLabel` and puts the long form on
     its own title, so the compact label the phone renders has nothing to do
     here. It was declared and threaded in for nothing -- the one prop of 106
     this component never read. `dashboardPropsAreUsed` in
     test/desktopDashboard.test.tsx keeps it that way. */
  engineMetaTitle: string;
  engineBackend: string;
  engineModelLabel: string;
  analysisCacheSize: number;

  // ---- modes / settings ----
  mode: 'play' | 'analyze';
  setMode: (m: 'play' | 'analyze') => void;
  isContinuousAnalysis: boolean;
  toggleContinuousAnalysis: () => void;
  settings: GameSettings;
  updateControls: (partial: Partial<AnalysisControlsState>) => void;
  updateSettings: (partial: Partial<GameSettings>) => void;
  isInsertMode: boolean;
  insertProgress: InsertProgress;
  toggleInsertMode: () => void;
  isSelectingRegionOfInterest: boolean;
  startSelectRegionOfInterest: () => void;

  // ---- panel open state (owned by Layout for keyboard shortcuts) ----
  /** True when the loaded SGF carries per-move clock data worth charting. */
  hasMoveTimes?: boolean;
  libraryOpen: boolean;
  setLibraryOpen: (open: boolean) => void;
  libraryPanel?: React.ReactNode;
  libraryWidth?: number;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  focusMode?: boolean;

  // ---- game analysis ----
  isGameAnalysisRunning: boolean;
  gameAnalysisType: string | null;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
  startQuickGameAnalysis: () => void;
  startFastGameAnalysis: () => void;
  stopGameAnalysis: () => void;
  onClearAnalysisCache: () => void;
  onOpenGameReport: () => void;
  /** Starts or resumes the guided review (and puts the board in front of it). */
  onReviewGame: () => void;

  // ---- navigation / play ----
  navigateBack: () => void;
  navigateForward: () => void;
  canNavigateBack: boolean;
  canNavigateForward: boolean;
  navigateStart: () => void;
  navigateEnd: () => void;
  navigateToMove: (n: number) => void;
  jumpBack: () => void;
  jumpForward: () => void;
  findMistake: (dir: 1 | -1) => void;
  canFindPreviousMistake: boolean;
  canFindNextMistake: boolean;
  rotateBoard: () => void;
  switchBranch: (dir: 1 | -1) => void;
  undoToBranchPoint: () => void;
  makeCurrentNodeMainBranch: () => void;
  passTurn: () => void;
  onUndo: () => void;
  onAiMove: () => void;
  onResign: () => void;
  onPlayBest: () => void;
  /** The colour the engine is currently playing, or null when it is not. */
  engineOpponent: Player | null;
  /** KaTrain's teach mode: prompt an undo after a move that cost too much. */
  isTeachMode: boolean;
  onToggleTeachMode: () => void;
  /** Hand the position on screen to the engine, or take it back. */
  onPlayFromHere: () => void;

  // ---- file / header actions ----
  onNewGame: () => void;
  onLessons?: () => void;
  /** Opens Practice, the spaced-repetition cards. */
  onPractice?: () => void;
  /** Cards due now, for the badges. */
  practiceDueCount?: number;
  // The Study menu: the trainers that were reachable only from the command palette.
  onDrillMistakes?: () => void;
  onGuessMove?: () => void;
  onProblem?: () => void;
  onScoreQuiz?: () => void;
  onRankLadder?: () => void;
  onProGames?: () => void;
  onBatchReview?: () => void;
  onProgress?: () => void;
  /** All cards; the start surface offers Practice only once there are some. */
  practiceCardCount?: number;
  onSaveSgf: () => void;
  saveLabel?: string;
  onDownloadSgf?: () => void;
  onCopySgf: () => void;
  onCopyBoardText: () => void;
  onCopyShareLink: () => void;
  onCopyBoardImage: () => void;
  onExportBoardImage: () => void;
  onPrintKifu: () => void;
  onSaveToLibrary: (returnFocus?: HTMLElement | null) => void;
  onLoadSgf: () => void;
  onPasteSgf: (returnFocus?: HTMLElement | null) => void;
  onScanBoard: (returnFocus?: HTMLElement | null) => void;
  onSettings: () => void;
  onChooseModel?: () => void;
  onCommandPalette: () => void;
  onKeyboardHelp: (returnFocus?: HTMLElement | null) => void;
  onFindNotes?: (returnFocus?: HTMLElement | null) => void;
  onAbout: (returnFocus?: HTMLElement | null) => void;

  toast: (message: string, type?: 'info' | 'error' | 'success') => void;

  /** Routine status, rendered in the header's spare middle rather than over it. */
  headerNotification?: React.ReactNode;
}

const EVAL_CLASS_KEYS = [
  'moveQuality.label.blunder',
  'moveQuality.label.mistake',
  'moveQuality.label.inaccuracy',
  'dashboard.quality.slightLoss',
  'moveQuality.label.good',
  'moveQuality.label.best',
] as const satisfies ReadonlyArray<PlainMessageKey>;

/**
 * The quality colour for a loss, from the same thresholds and palette the
 * candidate list, the eval dots and the analysis panel use. This shell used
 * to carry its own 5/2/1/0.5 scale, so a 4-point loss was an orange
 * "Mistake" in the command bar and a yellow "Inaccuracy" in the list beside it.
 */
function evalColorForPointsLost(pl: number, thresholds: readonly number[], theme: unknown): string {
  const colors = getKaTrainEvalColors(theme);
  const index = getEvaluationClass(pl, thresholds, colors.length);
  return evalColorToCss(colors[index] ?? colors[colors.length - 1]!);
}

function evalLegendRows(thresholds: readonly number[], theme: unknown, t: Translator): Array<[string, string, string]> {
  const th = (thresholds.length > 0 ? thresholds : DEFAULT_EVAL_THRESHOLDS).map(formatEvalThreshold);
  const colors = getKaTrainEvalColors(theme);
  const ranges = [`${th[0]}+`, `${th[1]}-${th[0]}`, `${th[2]}-${th[1]}`, `${th[3]}-${th[2]}`, `${th[4]}-${th[3]}`, `0-${th[4]}`];
  return EVAL_CLASS_KEYS.map((key, index) => [
    t(key),
    evalColorToCss(colors[index] ?? colors[colors.length - 1]!),
    t('dashboard.quality.range', { range: ranges[index]! }),
  ]);
}

function formatVisitCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 100_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${Math.round(n / 1_000_000)}M`;
}

type PopoverId = 'engine' | 'view' | 'file' | 'help' | 'study' | null;
type PopoverInputMode = 'pointer' | 'keyboard';

/**
 * Namespaced and versioned like every other key this app stores.
 *
 * It was `wk-getting-started-dismissed`: outside the `web-katrain:` prefix, so
 * nothing that clears this app's storage would clear it, and unversioned, so a
 * change of meaning would have had nowhere to go. The site is served from a
 * github.io user domain, where localStorage is shared with every other project
 * on it, which is what the prefix is for.
 */
const HERO_DISMISSED_KEY = 'web-katrain:hero_dismissed:v1';
type DashboardOverlayKey = keyof Pick<
  GameSettings,
  | 'analysisShowChildren'
  | 'analysisShowEval'
  | 'analysisShowHints'
  | 'analysisShowPolicy'
  | 'analysisShowOwnership'
  | 'analysisShowSwing'
>;

const DASHBOARD_OVERLAY_NAMES: Record<DashboardOverlayKey, PlainMessageKey> = {
  analysisShowChildren: 'overlay.name.children',
  analysisShowEval: 'overlay.name.eval',
  analysisShowHints: 'overlay.name.hints',
  analysisShowPolicy: 'overlay.name.policy',
  analysisShowOwnership: 'overlay.name.ownership',
  analysisShowSwing: 'overlay.name.swing',
};

/** What a game analysis of each kind is called, stopping and in progress. */
const STOP_ANALYSIS_KEYS = {
  quick: 'dashboard.stopAnalysis.quick',
  fast: 'dashboard.stopAnalysis.fast',
  full: 'dashboard.stopAnalysis.full',
  review: 'dashboard.stopAnalysis.review',
} as const satisfies Record<string, PlainMessageKey>;
const PROGRESS_KEYS = {
  quick: 'dashboard.progress.quick',
  fast: 'dashboard.progress.fast',
  full: 'dashboard.progress.full',
  review: 'dashboard.progress.review',
} as const;
type GameAnalysisKind = keyof typeof STOP_ANALYSIS_KEYS;
const readGameAnalysisKind = (type: string | null): GameAnalysisKind | null =>
  type && Object.prototype.hasOwnProperty.call(STOP_ANALYSIS_KEYS, type) ? (type as GameAnalysisKind) : null;

/**
 * The metric strip under the board. It follows live analysis, so it reads its
 * figures from the store itself: the dashboard around it, with the tree, the
 * graph and the panels, does not re-render for every refinement.
 */
const DashboardMetrics = React.memo(function DashboardMetrics({
  boardSize,
  drillHidesAnswer,
  settings,
}: {
  boardSize: number;
  drillHidesAnswer: boolean;
  settings: GameSettings;
}) {
  const t = useT();
  const { winRate, scoreLead, pointsLost } = useLiveEvaluation();
  // A drill asking about this position is asking for exactly this move, so the
  // metric strip has to withhold it too -- hiding the board hints and then
  // printing "BEST MOVE G4" under the board answers the question anyway.
  const bestMove = useGameStore((state) => (drillHidesAnswer ? null : state.currentNode.analysis?.moves?.[0] ?? null));
  // The student-scaled ladder, like the board's dots: the readout, its icon
  // and the legend must not grade one move two ways.
  const evalThresholds = getEffectiveEvalThresholds(settings);
  // Analysis lands on the node in place, so this is read from the store, not
  // memoized on the node.
  const playedBand = useGameStore((state) => classifyNodeMoveQuality(state.currentNode, evalThresholds));
  const isProDetail = settings.analysisExperience === 'pro';
  const pointsLostLabel = typeof pointsLost === 'number' ? summarizePointsLost(pointsLost, t.locale).label : null;
  return (
    <>
      <div className="cb-metric">
        <div className="k">{t('metrics.blackWin')}</div>
        <div className="v win">{winRate != null ? `${(winRate * 100).toFixed(1)}%` : '—'}</div>
        <div className="sub">{formatWinRateFavorLabel(winRate, t.locale)}</div>
      </div>
      <div className="cb-metric">
        <div className="k">{t('metrics.score')}</div>
        <div className="v score">{formatReadableScoreLead(scoreLead, t.locale)}</div>
      </div>
      <div className="cb-metric">
        <div className="k">{t('metrics.bestMove')}</div>
        <div className="v best">{bestMove ? formatMoveLabel(bestMove.x, bestMove.y, boardSize) : '—'}</div>
        <div className="sub" title={bestMove && isProDetail ? t('metrics.bestDetailTitle', { winRate: (bestMove.winRate * 100).toFixed(1), visits: bestMove.visits }) : undefined}>
          {bestMove ? (isProDetail ? t('metrics.bestDetail', { winRate: (bestMove.winRate * 100).toFixed(0), visits: formatVisitCount(bestMove.visits) }) : t('metrics.enginePick')) : ''}
        </div>
      </div>
      <div className="cb-metric">
        <div className="k">{t('metrics.played')}</div>
        <div className="v">
          {pointsLost != null ? (
            <><span className="cb-quality-dot" aria-hidden="true" style={{ background: evalColorForPointsLost(pointsLost, evalThresholds, settings.trainerTheme) }} />{playedBand && <MoveQualityIcon band={playedBand} size={13} label={t(`moveQuality.label.${playedBand}`)} className="cb-quality-icon" />}{pointsLostLabel}</>
          ) : '—'}
        </div>
        <div className={`sub ${pointsLost != null && pointsLost > 1.5 ? 'delta-bad' : 'delta-good'}`}>
          {pointsLost != null ? (pointsLost > 0.05 ? t('metrics.pointsLost', { points: pointsLost.toFixed(1) }) : t('metrics.optimal')) : ''}
        </div>
      </div>
    </>
  );
});

export const DesktopDashboard: React.FC<DesktopDashboardProps> = (props) => {
  const {
    board,
    boardControls,
    blackName, whiteName, blackRank, whiteRank,
    capturedBlack, capturedWhite, komi, boardSize, handicap, rules, result,
    currentPlayer, moveCount, totalMoves, loadedFileName, gameTitle, dirty, drillHidesAnswer,
    hoveredCandidateKey, onHoverCandidate, branchInfo,
    showAnalysis,
    engineState, enginePillLabel, engineMetaTitle, engineBackend, engineModelLabel, analysisCacheSize,
    mode, setMode, isContinuousAnalysis, toggleContinuousAnalysis,
    settings, updateControls, updateSettings,
    isInsertMode, insertProgress, toggleInsertMode, isSelectingRegionOfInterest, startSelectRegionOfInterest,
    hasMoveTimes = false,
    libraryOpen, setLibraryOpen, libraryPanel, libraryWidth, sidebarOpen, setSidebarOpen, focusMode = false,
    isGameAnalysisRunning, gameAnalysisType, gameAnalysisDone, gameAnalysisTotal,
    startQuickGameAnalysis, startFastGameAnalysis, stopGameAnalysis, onClearAnalysisCache, onOpenGameReport, onReviewGame,
    navigateBack, navigateForward, canNavigateBack, canNavigateForward, navigateStart, navigateEnd, navigateToMove,
    jumpBack, jumpForward, findMistake, canFindPreviousMistake, canFindNextMistake, rotateBoard, switchBranch, undoToBranchPoint, makeCurrentNodeMainBranch,
    passTurn, onUndo, onAiMove, onResign, onPlayBest, engineOpponent, onPlayFromHere,
    isTeachMode, onToggleTeachMode,
    onNewGame, onLessons, onPractice, practiceDueCount = 0, practiceCardCount = 0,
    onDrillMistakes, onGuessMove, onProblem, onScoreQuiz, onRankLadder, onProGames, onBatchReview, onProgress, onSaveSgf, saveLabel, onDownloadSgf, onCopySgf, onCopyBoardText, onCopyShareLink, onCopyBoardImage,
    onExportBoardImage, onPrintKifu, onSaveToLibrary, onLoadSgf, onPasteSgf, onScanBoard,
    onSettings, onCommandPalette, onKeyboardHelp, onFindNotes, onAbout,
    toast, headerNotification,
  } = props;
  const t = useT();
  const hasRegionOfInterest = useGameStore((state) => state.regionOfInterest !== null);
  const setRegionOfInterest = useGameStore((state) => state.setRegionOfInterest);
  const rulesLabel = t(`rules.label.${rulesOf(rules).id}`);

  // Game info starts closed: the gamestrip already carries the summary, so this
  // section is here for the fields it does not show and for editing them, and
  // opening it by default would push the game tree down for everyone. The rest
  // start as the layout preset has them -- all open in Pro, the analysis alone
  // in Simple -- and switching preset puts them back to its defaults, so the
  // switch visibly does something rather than waiting for the next visit.
  const surfaces = getLayoutSurfaces(settings.layoutPreset);
  const [sections, setSections] = useState(() => ({ ...surfaces.dashboardSections }));
  const [sectionsPreset, setSectionsPreset] = useState(settings.layoutPreset);
  if (sectionsPreset !== settings.layoutPreset) {
    setSectionsPreset(settings.layoutPreset);
    setSections({ ...surfaces.dashboardSections });
  }
  // Top game-info strip and bottom metrics bar collapse like the side panels so
  // the board can take the full column; reopen handles mirror the edge toggles.
  const [gamestripOpen, setGamestripOpen] = useState(() => {
    return readLocalStorage('web-katrain:dash_gamestrip_open:v1') !== 'false';
  });
  const [commandbarOpen, setCommandbarOpen] = useState(() => {
    return readLocalStorage('web-katrain:dash_commandbar_open:v1') !== 'false';
  });
  useEffect(() => {
    writeLocalStorage('web-katrain:dash_gamestrip_open:v1', String(gamestripOpen));
  }, [gamestripOpen]);
  useEffect(() => {
    writeLocalStorage('web-katrain:dash_commandbar_open:v1', String(commandbarOpen));
  }, [commandbarOpen]);
  // The command bar only holds live analysis metrics, so it stays out of the way
  // entirely while analysis is off — engine state, captures and the "analysis is
  // off" prompt already live in the header pill, the gamestrip and the sidebar.
  // A flag rather than the figures, so the dashboard re-renders when the strip
  // appears or goes, not for every refinement of what it shows.
  const hasAnalysisMetrics = useGameStore(selectHasAnalysisMetrics);
  const commandbarHasContent = hasAnalysisMetrics || isContinuousAnalysis || isGameAnalysisRunning;
  const commandbarVisible = commandbarOpen && showAnalysis && commandbarHasContent;
  // Three states, not two, because the stage reads this to decide whether to
  // hold the bar's footprint: "reserved" means the bar is hidden only because
  // analysis is off, so the board keeps its size across a Tab. "closed" means
  // the user collapsed the bar and wants that space for the board.
  const commandbarState = commandbarVisible ? 'open' : commandbarOpen ? 'reserved' : 'closed';
  const [legend, setLegend] = useState({ winrate: true, score: true, time: false });
  // The legend's swatches are the graph's own line colours, theme by theme.
  const graphTheme = getScoreWinrateGraphTheme(useResolvedUiTheme(settings.uiTheme));
  const [legendOpen, setLegendOpen] = useState(false);
  const [layoutMode, setLayoutMode] = useState<DashboardLayoutMode>(() => {
    if (typeof window === 'undefined') return 'wide';
    return getDashboardLayoutMode(window.innerWidth);
  });
  const [initialWideLibraryOpen] = useState(() => {
    const stored = readLocalStorage(LIBRARY_OPEN_STORAGE_KEY);
    if (stored === 'true') return true;
    if (stored === 'false') return false;
    return libraryOpen;
  });
  const layoutModeRef = useRef<DashboardLayoutMode>(layoutMode);
  const libraryOpenRef = useRef(libraryOpen);
  const wideLibraryOpenRef = useRef(initialWideLibraryOpen);
  const sidebarOpenRef = useRef(sidebarOpen);
  const nonNarrowSidebarOpenRef = useRef(sidebarOpen);
  const [pop, setPop] = useState<{ id: PopoverId; rect: DOMRect; inputMode: PopoverInputMode } | null>(null);
  const popTriggerRef = useRef<HTMLElement | null>(null);
  const [moveInputDraft, setMoveInputDraft] = useState<string | null>(null);
  const moveInputValue = moveInputDraft ?? String(moveCount);

  // ---- first-run hero ----
  const [heroDismissed, setHeroDismissed] = useState(() => readLocalStorage(HERO_DISMISSED_KEY) === 'true');
  const dismissHero = useCallback(() => {
    setHeroDismissed(true);
    writeLocalStorage(HERO_DISMISSED_KEY, 'true');
  }, []);
  // Only on a fresh, untouched game: the board stays playable underneath, and
  // the card hides itself as soon as a move exists or the game has edits.
  const showHero = !heroDismissed && totalMoves === 0 && !dirty;


  useEffect(() => {
    libraryOpenRef.current = libraryOpen;
    if (layoutMode === 'wide') {
      wideLibraryOpenRef.current = libraryOpen;
    }
  }, [layoutMode, libraryOpen]);

  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    if (layoutMode !== 'narrow') {
      nonNarrowSidebarOpenRef.current = sidebarOpen;
    }
  }, [layoutMode, sidebarOpen]);

  // ---- responsive mode ----
  useEffect(() => {
    const apply = () => {
      const nextMode = getDashboardLayoutMode(window.innerWidth);
      const previousMode = layoutModeRef.current;
      layoutModeRef.current = nextMode;
      setLayoutMode(nextMode);
      if (nextMode === previousMode) return;
      if (previousMode === 'wide') {
        wideLibraryOpenRef.current = libraryOpenRef.current;
      }
      if (previousMode !== 'narrow' && nextMode === 'narrow') {
        nonNarrowSidebarOpenRef.current = sidebarOpenRef.current;
        setSidebarOpen(false);
      } else if (previousMode === 'narrow' && nextMode !== 'narrow') {
        setSidebarOpen(nonNarrowSidebarOpenRef.current);
      }
      setLibraryOpen(nextMode === 'wide' ? wideLibraryOpenRef.current : false);
    };
    // Once a frame: a window drag fires resize faster than that.
    const throttle = createFrameThrottle(apply);
    window.addEventListener('resize', throttle.schedule);
    return () => {
      window.removeEventListener('resize', throttle.schedule);
      throttle.cancel();
    };
  }, [setLibraryOpen, setSidebarOpen]);

  const libDrawer = layoutMode !== 'wide';
  const sideDrawer = layoutMode === 'narrow';
  const drawerOpen = (libDrawer && libraryOpen) || (sideDrawer && sidebarOpen);

  const gridTemplateColumns = useMemo(() => {
    const libCol = (!libDrawer && libraryOpen) ? 'var(--library-w)' : '0px';
    const sideCol = (!sideDrawer && sidebarOpen) ? 'var(--sidebar-w)' : '0px';
    return `${libCol} minmax(0,1fr) ${sideCol}`;
  }, [libDrawer, libraryOpen, sideDrawer, sidebarOpen]);
  const dashboardStyle = libraryWidth
    ? ({ '--library-w': `${libraryWidth}px` } as React.CSSProperties)
    : undefined;

  const toggleLibrary = () => {
    const next = !libraryOpen;
    setLibraryOpen(next);
    if (next && layoutMode === 'narrow') setSidebarOpen(false);
  };
  const toggleSidebar = () => {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    if (next && layoutMode === 'narrow') setLibraryOpen(false);
  };

  // ---- popovers ----
  const openPop = (id: Exclude<PopoverId, null>, e: React.MouseEvent) => {
    if (pop?.id === id) {
      setPop(null);
      return;
    }
    popTriggerRef.current = e.currentTarget as HTMLElement;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPop({ id, rect, inputMode: e.detail === 0 ? 'keyboard' : 'pointer' });
  };
  const closePop = useCallback(() => setPop(null), []);
  const chooseModel = () => {
    closePop();
    saveSettingsActiveTab('ai');
    (props.onChooseModel ?? onSettings)();
  };
  const closePopWithFocus = useCallback(() => {
    setPop(null);
    window.setTimeout(() => popTriggerRef.current?.focus({ preventScroll: true }), 0);
  }, []);
  useEffect(() => {
    if (!pop) return;
    const focusableSelector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const getPopoverControls = () => {
      const popover = document.querySelector<HTMLElement>('[data-dashboard-popover="true"]');
      if (!popover) return { popover: null, controls: [] as HTMLElement[] };
      const controls = Array.from(popover.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (el) => el.getClientRects().length > 0
      );
      return { popover, controls };
    };
    const focusPopover = pop.inputMode === 'keyboard'
      ? window.requestAnimationFrame(() => {
          const { popover, controls } = getPopoverControls();
          (controls[0] ?? popover)?.focus({ preventScroll: true });
        })
      : 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePopWithFocus();
        return;
      }
      if (e.key === 'Tab') {
        const { popover, controls } = getPopoverControls();
        if (!popover) return;
        e.preventDefault();
        if (controls.length === 0) {
          popover.focus({ preventScroll: true });
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const idx = active ? controls.indexOf(active) : -1;
        if (idx < 0) {
          (e.shiftKey ? controls[controls.length - 1] : controls[0])?.focus({ preventScroll: true });
        } else {
          const nextIdx = (idx + (e.shiftKey ? -1 : 1) + controls.length) % controls.length;
          controls[nextIdx]?.focus({ preventScroll: true });
        }
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const { popover, controls } = getPopoverControls();
        if (!popover || controls.length === 0) return;
        const active = document.activeElement as HTMLElement | null;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        const idx = active ? controls.indexOf(active) : -1;
        if (idx < 0) {
          (e.key === 'ArrowUp' ? controls[controls.length - 1] : controls[0])?.focus({ preventScroll: true });
        } else {
          const nextIdx = (idx + (e.key === 'ArrowUp' ? -1 : 1) + controls.length) % controls.length;
          controls[nextIdx]?.focus({ preventScroll: true });
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      if (focusPopover) window.cancelAnimationFrame(focusPopover);
      document.removeEventListener('keydown', onKey);
    };
  }, [pop, closePopWithFocus]);

  // Stable, so the memoized switcher skips the dashboard's re-renders.
  const changeLocale = useCallback((appLocale: GameSettings['appLocale']) => updateSettings({ appLocale }), [updateSettings]);

  // ---- command bar metrics ----
  // The point Play best would play, named; the strip under the board reads the
  // rest. Withheld during a drill for the same reason the strip withholds it.
  const bestMove = useGameStore((state) => {
    if (drillHidesAnswer) return null;
    const move = state.currentNode.analysis?.moves?.[0];
    return move ? formatMoveLabel(move.x, move.y, boardSize) : null;
  });
  // The student-scaled ladder, like the board's dots: the readout, its icon
  // and the legend must not grade one move two ways.
  const evalThresholds = getEffectiveEvalThresholds(settings);
  // "Fast review" matches the command bar's name for the same operation;
  // avoid exposing MCTS jargon in one surface and not the other.
  const analysisKind = readGameAnalysisKind(gameAnalysisType);
  const dashboardFastMctsTitle = isGameAnalysisRunning
    ? t(analysisKind ? STOP_ANALYSIS_KEYS[analysisKind] : 'dashboard.stopAnalysis.current')
    : t('dashboard.fastReviewTitle');
  const dashboardFastMctsLabel = isGameAnalysisRunning ? t('dashboard.stopGameAnalysis') : t('dashboard.fastReviewLabel');

  const sectionHead = (
    key: keyof typeof sections,
    title: string,
    iconName: IconName,
    actions?: React.ReactNode
  ) => (
    <div className="section-head">
      <button
        type="button"
        className="section-head-toggle"
        aria-expanded={sections[key]}
        onClick={() => {
        setSections((s) => ({ ...s, [key]: !s[key] }));
      }}
      >
        <span className="chev"><Icon name="chevR" size={13} /></span>
        <span style={{ color: 'var(--muted)', display: 'inline-flex' }}><Icon name={iconName} size={13} /></span>
        <span className="stitle"><span className="seyebrow">{title}</span></span>
      </button>
      {actions ? <div className="saction">{actions}</div> : null}
    </div>
  );

  // ---- overlay toggle helper ----
  // The Swing chip's tooltip, read from the state on every call: analysis is
  // written onto nodes in place, so a memo keyed on the node went stale. A
  // string, so this re-renders only when the text changes.
  const swingSummary = useGameStore((state) =>
    summarizeSwing(state.currentNode, state.settings.analysisSwingCompare, (x, y) => formatMoveLabel(x, y, boardSize), t.locale)
  );
  const onMainLine = useGameStore(selectIsOnMainLine);

  const overlayBtn = (
    keyName: DashboardOverlayKey,
    label: string,
    iconName: IconName,
    disabled?: boolean,
    detail?: string | null
  ) => {
    const on = !!settings[keyName];
    const overlayName = t(DASHBOARD_OVERLAY_NAMES[keyName]);
    const overlayActionLabel = on ? t('overlay.hide', { name: overlayName }) : t('overlay.show', { name: overlayName });
    const topMovesHiddenByPolicy = keyName === 'analysisShowHints' && disabled;
    const overlayTitle = topMovesHiddenByPolicy
      ? t('overlay.hintsHidden')
      : detail
        ? t('overlay.withDetail', { action: overlayActionLabel, detail })
        : overlayActionLabel;
    // No aria-label: the accessible name is the visible chip text, so voice
    // control can act on the word the user reads, and aria-pressed carries the
    // on/off state on its own. A "Hide …"/"Show …" name states it a second
    // time, and reads as a contradiction next to the pressed state.
    return (
      <button
        type="button"
        className={`pbtn${on ? ' on' : ''}`}
        disabled={disabled}
        aria-pressed={on}
        title={overlayTitle}
        onClick={() => updateControls({ [keyName]: !on } as Partial<AnalysisControlsState>)}
      >
        <Icon name={iconName} size={12} />{label}
      </button>
    );
  };

  const showCompactStartStrip = showHero && layoutMode === 'compact' && gamestripOpen;
  // Page-level styles that depend on the dashboard's panels (index.css):
  // where the install card and the error toast may sit.
  useDocumentFlag('dashboard-sidebar', sidebarOpen ? 'open' : null);
  useDocumentFlag('dashboard-gamestrip', gamestripOpen ? 'open' : null);
  useDocumentFlag('dashboard-hero', showHero && !showCompactStartStrip ? 'shown' : null);
  // The install / offline card floats in the board stage's bottom corner. It
  // was placed by the navbar's height alone, which put it over the metrics bar
  // between the stage and the navbar -- the status line the card covered at
  // 1024x768. Publish everything below the stage instead: metrics bar, navbar,
  // whatever else is docked there. The stage resizes whenever any of them do.
  const navbarRef = useRef<HTMLDivElement>(null);
  const boardStageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const stage = boardStageRef.current;
    const update = () => {
      const bottom = stage?.getBoundingClientRect().bottom;
      const inset = bottom == null ? 0 : Math.max(0, window.innerHeight - bottom);
      root.style.setProperty('--dashboard-stage-bottom-inset', `${Math.ceil(inset)}px`);
    };
    update();
    // Each update reads layout and then writes a style; once a frame, rather
    // than for every resize event and observer callback in it.
    const throttle = createFrameThrottle(update);
    const ResizeObserverConstructor = getResizeObserverConstructor();
    const observer = ResizeObserverConstructor && stage ? new ResizeObserverConstructor(throttle.schedule) : null;
    if (observer && stage) observer.observe(stage);
    if (observer && navbarRef.current) observer.observe(navbarRef.current);
    window.addEventListener('resize', throttle.schedule);
    return () => {
      observer?.disconnect();
      throttle.cancel();
      window.removeEventListener('resize', throttle.schedule);
      root.style.removeProperty('--dashboard-stage-bottom-inset');
    };
  }, []);
  const practiceDueBadge = practiceDueBadgeText(practiceDueCount, t.locale);
  const studyItems = buildStudyMenuItems({
    onLessons, onPractice, practiceDueCount, onDrillMistakes, onGuessMove, onProblem, onScoreQuiz, onRankLadder, onProGames, onBatchReview, onProgress,
  }, t.locale);
  const renderStartActions = () => (
    <>
      {onLessons && (
        <button type="button" className="tbtn" onClick={onLessons} title={t('start.learnGoTitle')}>
          <Icon name="book" size={14} /> {t('home.action.learnGo')}
        </button>
      )}
      {onPractice && practiceCardCount > 0 && (
        <button
          type="button"
          className="tbtn"
          onClick={onPractice}
          title={t('start.practiceTitle')}
          aria-label={practiceActionLabel(t('home.action.practice'), practiceDueCount, t.locale)}
          data-dashboard-start-practice="true"
        >
          <Icon name="layers" size={14} /> {t('home.action.practice')}
          {practiceDueBadge && <span className="practice-due-badge" aria-hidden="true">{practiceDueBadge}</span>}
        </button>
      )}
      <button type="button" className="tbtn primary" onClick={() => { dismissHero(); onNewGame(); }}>
        <Icon name="plus" size={14} /> {t('home.action.newGame')}
      </button>
      <button type="button" className="tbtn" onClick={() => { dismissHero(); onLoadSgf(); }}>
        <Icon name="folder" size={14} /> {t('home.action.openGame')}
      </button>
      <button type="button" className="tbtn" onClick={() => { dismissHero(); onPasteSgf(); }}>
        <Icon name="clipboard" size={14} /> {t('home.action.pasteSgf')}
      </button>
      <button type="button" className="tbtn" onClick={() => { dismissHero(); onScanBoard(); }}>
        <Icon name="camera" size={14} /> {t('home.action.photoBoard')}
      </button>
    </>
  );

  return (
    <div
      className="wk-dashboard"
      data-layout={layoutMode}
      data-library={libraryOpen ? 'open' : 'closed'}
      data-sidebar={sidebarOpen ? 'open' : 'closed'}
      data-focus={focusMode ? 'on' : 'off'}
      data-gamestrip={gamestripOpen ? 'open' : 'closed'}
      data-commandbar={commandbarState}
      style={dashboardStyle}
    >
      {/* ============ Header ============ */}
      <header className="header">
        <div className="brand">
          <span className="goban-mark" aria-hidden="true" />
          {/* The app name is the page's only top-level heading; as a span there was
              no h1 at all, so heading-based navigation had nothing to land on.
              .brand-name sets font-size/weight explicitly and Preflight zeroes
              heading margins, so this renders identically. */}
          <h1 className="brand-name">Web <b>KaTrain</b></h1>
        </div>
        <div className="header-divider" />
        <div className="iconcluster" id="wk-file-actions">
          <button type="button" className="iconbtn" title={t('home.action.newGame')} aria-label={t('home.action.newGame')} onClick={onNewGame}><Icon name="plus" /></button>
          <button type="button" className="iconbtn" title={t('dashboard.openGame')} aria-label={t('dashboard.openGame')} onClick={onLoadSgf}><Icon name="folder" /></button>
          <button type="button" className="iconbtn" title={saveLabel ?? t('dashboard.saveSgf')} aria-label={saveLabel ?? t('dashboard.saveSgf')} onClick={onSaveSgf}><Icon name="save" /></button>
          <button
            type="button"
            className={`iconbtn${pop?.id === 'file' ? ' active' : ''}`}
            title={t('dashboard.moreFile')}
            aria-label={t('dashboard.moreFile')}
            aria-haspopup="dialog"
            aria-expanded={pop?.id === 'file'}
            onClick={(e) => openPop('file', e)}
          >
            <Icon name="dots" />
          </button>
        </div>
        <div className="iconcluster" id="wk-util-actions">
          {surfaces.headerPowerTools && <button type="button" className="iconbtn" title={t('dashboard.commandPalette')} aria-label={t('dashboard.commandPalette')} data-command-palette-trigger="true" onClick={onCommandPalette}><Icon name="search" /></button>}
          {/* Always here, unlike the start surface's button: this is where a
              player who has dismissed "Get started" sees cards fall due. */}
          {onPractice && (
            <button
              type="button"
              className="iconbtn"
              title={practiceDueCount > 0 ? t('dashboard.practiceDue', { count: practiceDueCount }) : t('home.action.practice')}
              aria-label={practiceActionLabel(t('home.action.practice'), practiceDueCount, t.locale)}
              onClick={onPractice}
              data-dashboard-practice="true"
            >
              <Icon name="layers" />
              {practiceDueCount > 0 && (
                <span className="practice-due-badge" data-practice-badge="corner" aria-hidden="true">
                  {practiceDueCount > 99 ? '99+' : practiceDueCount}
                </span>
              )}
            </button>
          )}
          <button type="button" className="iconbtn" title={t('home.action.settings')} aria-label={t('home.action.settings')} onClick={onSettings}><Icon name="settings" /></button>
          <button
            type="button"
            className={`iconbtn${pop?.id === 'help' ? ' active' : ''}`}
            title={t('dashboard.help')}
            aria-label={t('dashboard.help')}
            aria-haspopup="dialog"
            aria-expanded={pop?.id === 'help'}
            onClick={(e) => openPop('help', e)}
          >
            <Icon name="help" />
          </button>
        </div>

        {/* The header's spare middle is a flex slot, not empty canvas: routine
            status lands inside it so it is squeezed by the two control
            clusters instead of drawn on top of them. */}
        <div className="header-spacer">{headerNotification}</div>

        <LanguageSwitcher
          appLocale={settings.appLocale}
          onLocaleChange={changeLocale}
          className="dashboard-language-switcher"
        />

        {(surfaces.headerPowerTools || engineState === 'loading' || engineState === 'error') && <button
          type="button"
          className="engine-pill"
          id="wk-engine-pill"
          data-state={engineState}
          aria-haspopup="dialog"
          aria-expanded={pop?.id === 'engine'}
          title={engineMetaTitle}
          onClick={(e) => openPop('engine', e)}
        >
          <span className="dot" />
          <span id="wk-engine-pill-label">{enginePillLabel}</span>
          {/* Model name and hash are developer detail; the pill stays at
              "status · backend" and the popover carries the full identity. */}
          {engineBackend ? (
            <span className="meta" id="wk-engine-pill-meta">
              {formatEngineBackendLabel(engineBackend, t.locale)}
            </span>
          ) : null}
        </button>}
        {surfaces.analysisShortcuts && (
          <button
            type="button"
            className="analyze-toggle"
            aria-pressed={isContinuousAnalysis}
            onClick={() => {
              if (!isContinuousAnalysis) setMode('analyze');
              toggleContinuousAnalysis();
            }}
          >
            <span className="dot" />
            {t('dashboard.analyze')}
          </button>
        )}
        {/* Score quiz, rank ladder, guess the move, problems and the pro
            games were only in the command palette on desktop; the phone
            menu has carried them all along. */}
        {studyItems.length > 0 && (
          <button
            type="button"
            className="tbtn"
            id="wk-study-menu-btn"
            aria-haspopup="dialog"
            aria-expanded={pop?.id === 'study'}
            title={t('dashboard.study')}
            aria-label={t('dashboard.study')}
            onClick={(e) => openPop('study', e)}
          >
            <Icon name="target" size={14} /> <span className="vlabel">{t('dashboard.study')}</span>
          </button>
        )}
        <button
          type="button"
          className="tbtn"
          id="wk-view-menu-btn"
          aria-haspopup="dialog"
          aria-expanded={pop?.id === 'view'}
          onClick={(e) => openPop('view', e)}
        >
          <Icon name="sliders" size={14} /> <span className="vlabel">{t('dashboard.view')}</span>
        </button>
      </header>

      {/* ============ Body ============ */}
      <div className="body" style={{ gridTemplateColumns }}>
        {/* Library */}
        {/* Both sidebars are <aside>, so without distinct labels a screen reader
            announces "complementary" twice with no way to tell them apart. */}
        {/* The docked library is `libraryPanel`, supplied by Layout. There used
            to be a fallback library rendered here for when that prop was
            absent, but Layout gates the panel and `libraryOpen` on exactly the
            same condition, so the fallback could never be on screen -- it just
            rebuilt a search box and a row per saved game into the DOM on every
            render, one of which displayed the literal text "green". */}
        <aside
          aria-label={t('home.action.library')}
          aria-hidden={!libraryOpen}
          inert={!libraryOpen}
          className={`library${libraryPanel ? ' full-library' : ''}${libDrawer ? ' drawer' : ''}${libraryOpen ? ' open' : ''}`}
        >
          {libraryPanel}
        </aside>

        {/* Board column */}
        <main className="board-col">
          {gamestripOpen && (
          <div className={`gamestrip${showCompactStartStrip ? ' start-strip' : ''}`}>
            {showCompactStartStrip ? (
              <div className="compact-start" role="region" aria-label={t('start.region')} data-dashboard-compact-start="true">
                {!onLessons && <span className="compact-start-title">{t('start.title')}</span>}
                <div className="compact-start-actions">{renderStartActions()}</div>
                <button
                  type="button"
                  className="iconbtn compact-start-close"
                  title={t('start.dismiss')}
                  aria-label={t('start.dismissLabel')}
                  onClick={dismissHero}
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ) : (
              <>
                <div className="gs-players">
                  {/* The "to move" pill is drawn by CSS from data-to-move. */}
                  <div className={`gs-player${currentPlayer === 'black' ? ' to-move' : ''}`} data-to-move={t('bottomBar.match.toMove')}>
                    <span className="stone-mini b" />
                    <span className="nm" title={blackName || t('common.black')}>{blackName || t('common.black')}</span>
                    {blackRank ? <span className="rk">{blackRank}</span> : null}
                    {capturedWhite > 0 ? (
                      <span className="cap" title={t('gamestrip.captured', { count: capturedWhite })}>
                        +{capturedWhite}<span className="sr-only"> {t('gamestrip.capturedShort')}</span>
                      </span>
                    ) : null}
                  </div>
                  <div className={`gs-player${currentPlayer === 'white' ? ' to-move' : ''}`} data-to-move={t('bottomBar.match.toMove')}>
                    <span className="stone-mini w" />
                    <span className="nm" title={whiteName || t('common.white')}>{whiteName || t('common.white')}</span>
                    {whiteRank ? <span className="rk">{whiteRank}</span> : null}
                    {capturedBlack > 0 ? (
                      <span className="cap" title={t('gamestrip.captured', { count: capturedBlack })}>
                        +{capturedBlack}<span className="sr-only"> {t('gamestrip.capturedShort')}</span>
                      </span>
                    ) : null}
                  </div>
                </div>
                <span className="gs-sep" />
                <span className="gs-fact gs-fact-primary">{boardSize}×{boardSize}</span>
                <span className="gs-fact">{t('gamestrip.komi')} <b>{komi}</b></span>
                {handicap > 0 ? <span className="gs-fact">{t('gamestrip.handicap', { count: handicap })}</span> : null}
                <span className="gs-fact">{rulesLabel}</span>
                {result ? <span className="gs-result">{result}</span> : null}
                <span className="gs-sep gs-sep-file" />
                <div className="gs-file">
                  <Icon name="book" size={13} />
                  <span className="fn" title={loadedFileName || gameTitle || t('gamestrip.untitled')}>{gameTitle || loadedFileName || t('gamestrip.untitled')}</span>
                </div>
                <span className={`gs-save ${dirty ? 'dirty' : 'saved'}`}>
                  <Icon name={dirty ? 'alert' : 'check'} size={11} />{dirty ? t('gamestrip.unsaved') : t('gamestrip.saved')}
                </span>
                {/* The clock belongs with the game facts; it renders nothing
                    when no time control is configured. */}
                <Timer variant="status" />
              </>
            )}
          </div>
          )}

          <div className="board-stage" ref={boardStageRef} data-board-tooltip-boundary="true">
            {/* Panel toggles: named for the panel, as their label reads, with
                aria-expanded for open or closed. A "Hide …"/"Show …" name that
                was also aria-pressed said the state twice, and contradicted
                itself -- "Hide analysis, pressed". */}
            <button
              type="button"
              className={`edge-toggle left${libraryOpen ? ' open' : ''}`}
              title={libraryOpen ? t('edge.hideLibrary') : t('edge.showLibrary')}
              aria-label={t('edge.library')}
              aria-expanded={libraryOpen}
              onClick={toggleLibrary}
            >
              <Icon name={libraryOpen ? 'chevL' : 'chevR'} size={13} />
              {!libraryOpen && <span className="edge-toggle-label">{t('edge.library')}</span>}
            </button>
            <button
              type="button"
              className={`edge-toggle top${gamestripOpen ? ' open' : ''}`}
              title={gamestripOpen ? t('edge.hideGameInfo') : t('edge.showGameInfo')}
              aria-label={t('edge.gameInfo')}
              aria-expanded={gamestripOpen}
              onClick={() => setGamestripOpen((v) => !v)}
            >
              <Icon name={gamestripOpen ? 'chevU' : 'chevD'} size={13} />
              {!gamestripOpen && <span className="edge-toggle-label">{t('edge.gameInfo')}</span>}
            </button>
            <div className="board-wrap">
              <div className="goban-frame">{board}</div>
            </div>
            {showHero && !showCompactStartStrip && (
              <div
                className="hero-card"
                data-dashboard-hero="true"
                role="region"
                aria-label={t('start.region')}
              >
                <button
                  type="button"
                  className="iconbtn hero-close"
                  title={t('start.dismiss')}
                  aria-label={t('start.dismissLabel')}
                  onClick={dismissHero}
                >
                  <Icon name="x" size={13} />
                </button>
                {!onLessons && <div className="hero-title">{t('start.hero')}</div>}
                <div className="hero-actions">{renderStartActions()}</div>
              </div>
            )}
            <button
              type="button"
              className={`edge-toggle right${sidebarOpen ? ' open' : ''}`}
              title={sidebarOpen ? t('edge.hideAnalysis') : t('edge.showAnalysis')}
              aria-label={t('edge.analysis')}
              aria-expanded={sidebarOpen}
              onClick={toggleSidebar}
            >
              <Icon name={sidebarOpen ? 'chevR' : 'chevL'} size={13} />
              {!sidebarOpen && <span className="edge-toggle-label">{t('edge.analysis')}</span>}
            </button>
            {showAnalysis && commandbarHasContent && (
              <button
                type="button"
                className={`edge-toggle bottom${commandbarOpen ? ' open' : ''}`}
                title={commandbarOpen ? t('edge.hideMetrics') : t('edge.showMetrics')}
                aria-label={t('edge.metrics')}
                aria-expanded={commandbarOpen}
                onClick={() => setCommandbarOpen((v) => !v)}
              >
                <Icon name={commandbarOpen ? 'chevD' : 'chevU'} size={13} />
                {!commandbarOpen && <span className="edge-toggle-label">{t('edge.metrics')}</span>}
              </button>
            )}
          </div>

          {/* Command bar */}
          {commandbarVisible && (
          <div className="commandbar">
            <div className="cb-metrics">
              {showAnalysis ? (
                <DashboardMetrics boardSize={boardSize} drillHidesAnswer={drillHidesAnswer} settings={settings} />
              ) : (
                <>
                  <div className="cb-metric"><div className="k">{t('metrics.analysis')}</div><div className="v">{t('metrics.off')}</div><div className="sub">{t('metrics.enableHint')}</div></div>
                  <div className="cb-metric"><div className="k">{t('home.stat.engine')}</div><div className="v">{engineState === 'ready' ? t('home.engine.idle') : enginePillLabel}</div><div className="sub">{enginePillLabel}</div></div>
                  <div className="cb-metric"><div className="k">{t('metrics.captures')}</div><div className="v">{capturedBlack}·{capturedWhite}</div><div className="sub">{t('metrics.capturesSides')}</div></div>
                </>
              )}
            </div>
          </div>
          )}

          {/* Nav bar */}
          <div className="navbar" ref={navbarRef}>
            <button type="button" className="pass-btn" title={t('shortcut.title', { label: t('nav.pass'), shortcut: 'P' })} onClick={passTurn}>{t('nav.pass')}</button>
            <div className="navgroup">
              <button type="button" className="navbtn navbtn-pair" title={canFindPreviousMistake ? t('nav.previousMistake') : t('nav.noPreviousMistake')} aria-label={t('nav.previousMistake')} onClick={() => findMistake(-1)} disabled={!canFindPreviousMistake}><Icon name="chevL" size={11} /><span className="mistake-dot" /></button>
            </div>
            <span className="nav-divider" />
            <div className="navgroup">
              <button type="button" className="navbtn" title={t('nav.toStart')} aria-label={t('nav.toStart')} onClick={navigateStart} disabled={!canNavigateBack}><Icon name="skipBack" size={15} /></button>
              {surfaces.navSkipButtons && <button type="button" className="navbtn navbtn-skip" title={t('nav.back10')} aria-label={t('nav.back10')} onClick={jumpBack} disabled={!canNavigateBack}><Icon name="fastBack" size={15} /></button>}
              <button type="button" className="navbtn" title={t('nav.back')} aria-label={t('nav.back')} onClick={navigateBack} disabled={!canNavigateBack}><Icon name="chevL" size={15} /></button>
            </div>
            <div className="move-counter">
              <span className="mc-label">{t('nav.move')}</span>
              <input
                type="number"
                value={moveInputValue}
                aria-label={t('nav.moveNumber')}
                title={t('nav.moveNumberTitle')}
                inputMode="numeric"
                min={0}
                max={totalMoves}
                onChange={(e) => setMoveInputDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'e' || e.key === 'E' || e.key === '+' || e.key === '.') {
                    e.preventDefault();
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const trimmedMove = moveInputValue.trim();
                    const n = Number(trimmedMove);
                    if (trimmedMove && Number.isInteger(n)) navigateToMove(Math.max(0, n));
                    setMoveInputDraft(null);
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setMoveInputDraft(null);
                    e.currentTarget.blur();
                  }
                }}
                onBlur={() => setMoveInputDraft(null)}
                onFocus={(e) => {
                  setMoveInputDraft(String(moveCount));
                  e.currentTarget.select();
                }}
              />
              <span>/ {totalMoves}</span>
            </div>
            <div className="navgroup">
              <button type="button" className="navbtn" title={t('nav.forward')} aria-label={t('nav.forward')} onClick={navigateForward} disabled={!canNavigateForward}><Icon name="chevR" size={15} /></button>
              {surfaces.navSkipButtons && <button type="button" className="navbtn navbtn-skip" title={t('nav.forward10')} aria-label={t('nav.forward10')} onClick={jumpForward} disabled={!canNavigateForward}><Icon name="fastFwd" size={15} /></button>}
              <button type="button" className="navbtn" title={t('nav.toEnd')} aria-label={t('nav.toEnd')} onClick={navigateEnd} disabled={!canNavigateForward}><Icon name="skipFwd" size={15} /></button>
            </div>
            <span className="nav-divider" />
            <div className="navgroup">
              <button type="button" className="navbtn navbtn-pair" title={canFindNextMistake ? t('nav.nextMistake') : t('nav.noNextMistake')} aria-label={t('nav.nextMistake')} onClick={() => findMistake(1)} disabled={!canFindNextMistake}><span className="mistake-dot" /><Icon name="chevR" size={11} /></button>
              {surfaces.navRotate && <button type="button" className="navbtn navbtn-rotate" title={t('tools.rotateBoard')} aria-label={t('tools.rotateBoard')} onClick={rotateBoard}><Icon name="rotate" size={15} /></button>}
            </div>
            <span className="nav-divider" />
            <div className="board-tools">
              {/* Simple leaves these two out until one is on -- a shortcut or
                  the palette can still start either, and a mode with no chip
                  showing it would have no visible way back out. */}
              {(surfaces.boardToolChips || isSelectingRegionOfInterest || hasRegionOfInterest) && <button
                type="button"
                className={`board-chip${isSelectingRegionOfInterest || hasRegionOfInterest ? ' on' : ''}`}
                // Both of these switch the board into a different interaction
                // mode and said so only with a CSS class. Every other toggle
                // here — the overlay chips, the legend, the depth presets —
                // carries its state; these two were the outliers.
                aria-pressed={isSelectingRegionOfInterest}
                data-roi-active={hasRegionOfInterest ? 'true' : undefined}
                title={t('boardTool.regionTitle')}
                onClick={startSelectRegionOfInterest}
              >
                <Icon name="target" size={13} /><span className="bc-label">{t('boardTool.region')}</span>
              </button>}
              {hasRegionOfInterest && !isSelectingRegionOfInterest && (
                <button
                  type="button"
                  className="board-chip on"
                  title={t('tools.clearRegion')}
                  aria-label={t('tools.clearRegion')}
                  onClick={() => setRegionOfInterest(null)}
                >
                  <Icon name="x" size={12} /><span className="bc-label">{t('tools.clearRegion')}</span>
                </button>
              )}
              {/* While inserting, this carries the count and warns on an odd
                  one: the continuation can only follow an even number of
                  inserted moves, and the store only said so on the way out,
                  when nothing could be done about it. The classic shell's own
                  status chip carries the same wording. */}
              {(surfaces.boardToolChips || isInsertMode) && <button
                type="button"
                className={`board-chip${isInsertMode ? ' on' : ''}`}
                aria-pressed={isInsertMode}
                title={isInsertMode ? insertProgress.title : t('boardTool.insertTitle')}
                aria-label={isInsertMode ? insertProgress.title : undefined}
                data-insert-progress={isInsertMode ? (insertProgress.warn ? 'odd' : 'even') : undefined}
                style={isInsertMode && insertProgress.warn
                  ? { borderColor: 'var(--ui-warning)', color: 'var(--ui-warning)' }
                  : undefined}
                onClick={toggleInsertMode}
              >
                <Icon name="layers" size={13} />
                <span className="bc-label">{isInsertMode ? insertProgress.label : t('insert.chip')}</span>
              </button>}
              {/* Teach mode had exactly one control in the whole app, in the
                  mobile tools sheet, so on this shell it could be configured in
                  Settings and never switched on. It is a board interaction mode
                  like its neighbours here. */}
              <button
                type="button"
                className={`board-chip${isTeachMode ? ' on' : ''}`}
                aria-pressed={isTeachMode}
                title={isTeachMode ? t('boardTool.teachOnTitle') : t('boardTool.teachOffTitle')}
                onClick={onToggleTeachMode}
              >
                <Icon name="levelUp" size={13} /><span className="bc-label">{t('boardTool.teach')}</span>
              </button>
              {boardControls ? <div className="board-extra-tools">{boardControls}</div> : null}
            </div>
            <div className="playactions">
              {mode === 'play' ? (
                <>
                  <button type="button" className="tbtn" title={canNavigateBack ? t('play.undo') : t('play.noUndo')} onClick={onUndo} disabled={!canNavigateBack}><Icon name="undo" size={14} /><span className="tbtn-label">{t('play.undo')}</span></button>
                  <button type="button" className="tbtn" title={t('tools.aiMove')} onClick={onAiMove}><Icon name="bot" size={14} /><span className="tbtn-label">{t('tools.aiMove')}</span></button>
                  <button type="button" className="tbtn danger" title={t('play.resign')} onClick={onResign}><Icon name="flag" size={14} /><span className="tbtn-label">{t('play.resign')}</span></button>
                </>
              ) : (
                <>
                  <button type="button" className="tbtn" title={t('tools.aiMove')} onClick={onAiMove}><Icon name="bot" size={14} /><span className="tbtn-label">{t('tools.aiMove')}</span></button>
                  {/* Review is where this is wanted: you are reading a game,
                      you reach the move you regret, and you want to try the
                      other one against something that answers back. */}
                  <button
                    type="button"
                    className={`tbtn${engineOpponent ? ' on' : ''}`}
                    aria-pressed={!!engineOpponent}
                    title={engineOpponent
                      ? t(engineOpponent === 'black' ? 'play.stopEngineBlack' : 'play.stopEngineWhite')
                      : t('play.playOnTitle')}
                    onClick={onPlayFromHere}
                  >
                    <Icon name="levelUp" size={14} /><span className="tbtn-label">{t('play.playOn')}</span>
                  </button>
                  {/* Named and disabled from the same reading the command bar
                      shows, so the button cannot promise a move the analysis
                      has not produced. */}
                  <button
                    type="button"
                    className="tbtn primary"
                    disabled={!bestMove}
                    title={bestMove
                      ? t('play.playBestTitle', { move: bestMove })
                      : drillHidesAnswer
                        ? t('candidates.empty.drill')
                        : t('play.playBestNone')}
                    onClick={onPlayBest}
                  >
                    <Icon name="play" size={14} /><span className="tbtn-label">{t('play.playBest')}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </main>

        {/* Analysis sidebar */}
        <aside
          aria-label={t('dashboard.view.analysis')}
          className={`sidebar${sideDrawer ? ' drawer' : ''}${sidebarOpen ? ' open' : ''}`}
        >
          {/* aria-pressed, not just the active class: without it the pair reads
              as two plain buttons, so which mode is on was visible only as an
              underline. "Review" also distinguishes this workspace switch from
              the Analyze engine toggle and the Analysis disclosure below. */}
          <div className="mode-tabs">
            <button type="button" className={`mode-tab${mode === 'play' ? ' active' : ''}`} aria-pressed={mode === 'play'} onClick={() => setMode('play')}>{t('sidebar.play')}</button>
            <button type="button" className={`mode-tab${mode === 'analyze' ? ' active' : ''}`} aria-pressed={mode === 'analyze'} onClick={() => setMode('analyze')}>{t('sidebar.review')}</button>
            <button type="button" className="iconbtn drawer-close" title={t('common.close')} style={{ margin: '6px 6px 6px 0' }} onClick={() => setSidebarOpen(false)}><Icon name="x" size={14} /></button>
          </div>
          <div className="sidebar-scroll">
            {/* The gamestrip above the board is not the whole of this, which is
                what the sidebar used to say it was: it shows the title, size,
                rules, players, komi, captures, handicap, result and save state,
                and it shows all of them read-only. Event, round, date, place and
                the time settings appear nowhere on desktop, and nothing here
                could edit any of it -- a game's own provenance was legible only
                on a phone. */}
            <div className={`section${sections.gameinfo ? ' open' : ''}`}>
              {sectionHead('gameinfo', t('sidebar.gameInfo'), 'info')}
              <div className="section-body">
                <GameInfoPanel />
              </div>
            </div>

            {/* Game tree */}
            <div className={`section${sections.tree ? ' open' : ''}`}>
              {sectionHead('tree', t('sidebar.tree'), 'sitemap')}
              <div className="section-body flush">
                {/* Branch switching only appears once the position actually has
                    sibling branches; permanent disabled chevrons read as broken.
                    The strip itself goes with them — every control inside is
                    branch-only, so on a straight-line game it was a 30px empty
                    band with a rule under it, sitting above the tree. */}
                {branchInfo.hasBranches && (
                  <div className="panel-toolbar">
                    <button type="button" className="pbtn pico" title={t('tree.previousBranch')} aria-label={t('tree.previousBranch')} onClick={() => switchBranch(-1)}><Icon name="chevD" size={12} /></button>
                    <button type="button" className="pbtn pico" title={t('tree.nextBranch')} aria-label={t('tree.nextBranch')} onClick={() => switchBranch(1)}><Icon name="chevR" size={12} /></button>
                    {/* How far past the fork you are, which the chip used to
                        leave out: it read "Branch 1/3" identically at the fork
                        and six moves down the variation, so it could not say
                        whether "Back to branch point" had anywhere to go. The
                        phone's tree toolbar has shown this all along and the
                        number was already on `branchInfo` here.

                        The title lives on a wrapper because `.pbtn:hover`
                        repaints, and this chip is not a button -- the inner
                        span keeps `pointerEvents: 'none'` so hovering explains
                        it without making it look clickable. */}
                    <span
                      title={
                        branchInfo.isAtFork
                          ? t('tree.branchAtFork', { index: branchInfo.currentIndex, total: branchInfo.totalBranches })
                          : t.plural('tree.branchDepth', branchInfo.depthFromBranchRoot, {
                            index: branchInfo.currentIndex,
                            total: branchInfo.totalBranches,
                            count: branchInfo.depthFromBranchRoot,
                          })
                      }
                      style={{ display: 'inline-flex', cursor: 'default' }}
                    >
                      <span className="pbtn" style={{ pointerEvents: 'none' }}>
                        <span style={{ color: 'var(--faint)' }}>{t('tree.branch')}</span>{' '}
                        <span className="mono" style={{ color: 'var(--ink)' }}>{branchInfo.currentIndex}/{branchInfo.totalBranches}</span>
                        {!branchInfo.isAtFork && (
                          <>
                            {' '}
                            <span className="mono" style={{ color: 'var(--ui-accent)' }}>+{branchInfo.depthFromBranchRoot}</span>
                          </>
                        )}
                      </span>
                    </span>
                    <button type="button" className="pbtn pico" title={t('tree.backToBranchPoint')} aria-label={t('tree.backToBranchPoint')} onClick={undoToBranchPoint}><Icon name="levelUp" size={12} /></button>
                    {!onMainLine ? (
                      <button type="button" className="pbtn pico" title={t('tree.makeMain')} aria-label={t('tree.makeMainLabel')} onClick={() => { makeCurrentNodeMainBranch(); if (!isInsertMode) toast(t('editBar.madeMain'), 'success'); }}><Icon name="star" size={12} /></button>
                    ) : null}
                  </div>
                )}
                <div className="tree-region">
                  <MoveTree />
                </div>
              </div>
            </div>

            {/* Analysis */}
            <div className={`section${sections.analysis ? ' open' : ''}`}>
              {sectionHead('analysis', t('sidebar.analysis'), 'chart', (
                <div className="flex items-center gap-1">
                  <AnalysisExperienceToggle />
                  <button
                  type="button"
                  className={`pbtn pico${legendOpen ? ' on' : ''}`}
                  title={legendOpen ? t('legend.hide') : t('legend.show')}
                  aria-label={legendOpen ? t('legend.hide') : t('legend.show')}
                  aria-expanded={legendOpen}
                  aria-controls={legendOpen ? 'dashboard-analysis-quality-legend' : undefined}
                  onClick={() => setLegendOpen((v) => !v)}
                  ><Icon name="info" size={12} /></button>
                </div>
              ))}
              <div className="section-body flush">
                {showAnalysis && (
                  <AnalysisModelNotice modelUrl={settings.katagoModelUrl} modelName={engineModelLabel} onChooseModel={chooseModel} once className="mx-3 my-2" />
                )}
                {/* Review game is this section's one prominent action; the
                    analyst's passes and the report wait under More, in the
                    same three columns they always had. Simple has no More:
                    Review game alone fills the graph and the report. */}
                {mode === 'analyze' && (
                  <ReviewGameEntry
                    variant="dashboard"
                    onReview={onReviewGame}
                    more={surfaces.analysisShortcuts && (
                    <div className="overlay-row overlay-row--actions">
                      <button
                        type="button"
                        className="pbtn"
                        aria-label={t('dashboard.quickGraphLabel')}
                        title={t('dashboard.quickGraphLabel')}
                        onClick={startQuickGameAnalysis}
                      >
                        <Icon name="chart" size={12} />{t('tools.quickGraph')}
                      </button>
                      <button
                        type="button"
                        className={`pbtn${isGameAnalysisRunning ? ' danger' : ''}`}
                        aria-label={dashboardFastMctsLabel}
                        title={dashboardFastMctsTitle}
                        onClick={() => (isGameAnalysisRunning ? stopGameAnalysis() : startFastGameAnalysis())}
                      >
                        <Icon name="gauge" size={12} />{isGameAnalysisRunning ? t('tools.stop') : t('tools.fastReview')}
                      </button>
                      <button
                        type="button"
                        className="pbtn"
                        aria-label={t('dashboard.openReport')}
                        title={t('dashboard.openReport')}
                        onClick={onOpenGameReport}
                      >
                        <Icon name="file" size={12} />{t('home.action.report.short')}
                      </button>
                    </div>
                    )}
                  />
                )}
                {/* Mounted whether or not a review runs, so the live region is
                    in place before its text changes. Quarter steps rather than
                    every position: a 300-move review would otherwise read out
                    300 times. */}
                <div className="sr-only" role="status" aria-live="polite">
                  {isGameAnalysisRunning && gameAnalysisTotal > 0
                    ? t('dashboard.progress.status', { percent: Math.floor((gameAnalysisDone / gameAnalysisTotal) * 4) * 25 })
                    : !isGameAnalysisRunning && gameAnalysisTotal > 0 && gameAnalysisDone >= gameAnalysisTotal
                      ? t('dashboard.progress.finished')
                      : ''}
                </div>
                {isGameAnalysisRunning && (
                  <div className="progress-wrap" style={{ paddingTop: 12 }}>
                    <div
                      className="progress-track"
                      role="progressbar"
                      aria-label={t('review.title')}
                      aria-valuemin={0}
                      aria-valuemax={gameAnalysisTotal}
                      aria-valuenow={gameAnalysisDone}
                      aria-valuetext={t('dashboard.progress.value', { done: gameAnalysisDone, total: gameAnalysisTotal })}
                    >
                      <div className="progress-fill" style={{ width: `${gameAnalysisTotal ? Math.round((gameAnalysisDone / gameAnalysisTotal) * 100) : 0}%` }} />
                    </div>
                    <div className="progress-label">
                      {t(analysisKind ? PROGRESS_KEYS[analysisKind] : 'dashboard.progress.current', { done: gameAnalysisDone, total: gameAnalysisTotal })}
                    </div>
                  </div>
                )}
                <div className="graph-wrap">
                  <ScoreWinrateGraph
                    showScore={legend.score}
                    showWinrate={legend.winrate}
                    showTime={hasMoveTimes && legend.time}
                  />
                </div>
                <div className="graph-legend">
                  <button
                    type="button"
                    className={`lg${legend.winrate ? ' on' : ''}`}
                    aria-pressed={legend.winrate}
                                        title={legend.winrate ? t('graph.hideWinRate') : t('graph.showWinRate')}
                    onClick={() => setLegend((l) => ({ ...l, winrate: !l.winrate }))}
                  >
                    <span className="lg-check" aria-hidden="true"><Icon name="check" size={10} /></span>
                    <span className="sw" aria-hidden="true" style={{ background: graphTheme.winrateColor }} />{t('graph.winRate')}
                  </button>
                  <button
                    type="button"
                    className={`lg${legend.score ? ' on' : ''}`}
                    aria-pressed={legend.score}
                                        title={legend.score ? t('graph.hideScore') : t('graph.showScore')}
                    onClick={() => setLegend((l) => ({ ...l, score: !l.score }))}
                  >
                    <span className="lg-check" aria-hidden="true"><Icon name="check" size={10} /></span>
                    <span className="sw" aria-hidden="true" style={{ background: graphTheme.scoreColor }} />{t('graph.score')}
                  </button>
                  {/* Only offered when the SGF carries a clock. Most local games
                      have none, and a toggle that can only ever draw nothing is
                      worse than no toggle. */}
                  {hasMoveTimes && (
                    <button
                      type="button"
                      className={`lg${legend.time ? ' on' : ''}`}
                      aria-pressed={legend.time}
                                            title={legend.time ? t('graph.hideTime') : t('graph.showTime')}
                      onClick={() => setLegend((l) => ({ ...l, time: !l.time }))}
                    >
                      <span className="lg-check" aria-hidden="true"><Icon name="check" size={10} /></span>
                      <span className="sw" aria-hidden="true" style={{ background: graphTheme.timeColor }} />{t('graph.time')}
                    </button>
                  )}
                </div>
                {/* Overlay toggles and review actions are analyst tooling; the
                    Play tab stays focused on the game itself. */}
                {mode === 'analyze' && (
                <div className="overlay-row overlay-row--toggles">
                  {(surfaces.advancedOverlayToggles || settings.analysisShowChildren) && overlayBtn('analysisShowChildren', t('overlay.children'), 'sitemap')}
                  {overlayBtn('analysisShowEval', t('overlay.dots'), 'circle')}
                  {overlayBtn('analysisShowHints', t('overlay.topMoves'), 'layers', settings.analysisShowPolicy)}
                  {(surfaces.advancedOverlayToggles || settings.analysisShowPolicy) && overlayBtn('analysisShowPolicy', t('overlay.heatmap'), 'grid')}
                  {overlayBtn('analysisShowOwnership', t('overlay.territory'), 'map')}
                  {(surfaces.advancedOverlayToggles || settings.analysisShowSwing) && overlayBtn('analysisShowSwing', t('overlay.swing'), 'chart', false, swingSummary)}
                </div>
                )}
                {legendOpen && (
                  <div id="dashboard-analysis-quality-legend" className="qlegend">
                    <div className="eyebrow">{t('legend.heading')}</div>
                    <p className="qlegend-note">{pointsLostExplanation(t.locale)}</p>
                    <div className="qgrid">
                      {evalLegendRows(evalThresholds, settings.trainerTheme, t).map(([label, color, range]) => (
                        <div className="qi" key={label}>
                          <span className="qd" aria-hidden="true" style={{ background: color }} />
                          <span className="ql">{label}</span>
                          <span className="qr">{range}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {mode === 'analyze' && <TenukiRow className="tenuki-row" />}
                {!showAnalysis && surfaces.analysisShortcuts && (
                  <div className="coach-card">
                    <div className="cc-head">
                      <div className="cc-title">{t('coach.off')}</div>
                      <button
                        type="button"
                        className="pbtn"
                        aria-label={t('coach.turnOnLabel')}
                        onClick={() => {
                          setMode('analyze');
                          if (!isContinuousAnalysis) toggleContinuousAnalysis();
                        }}
                      >
                        <Icon name="chart" size={12} />{t('coach.turnOn')}
                      </button>
                    </div>
                    {/* Says only what stops — the per-move evaluation that follows
                        the cursor. It used to add that a game review still charts
                        the whole game, which the graph's own "Analyze game" button
                        directly above already offers; with no claim left about the
                        graph, the sentence had nothing to correct. */}
                    {t('coach.body')}
                  </div>
                )}
              </div>
            </div>

            {/* Candidates: the engine's moves as rows, for reading five of them
                against each other rather than one hovered circle at a time. */}
            <div className={`section${sections.candidates ? ' open' : ''}`}>
              {/* Saving the position for practice sits with the candidates it
                  will be graded against. */}
              {sectionHead('candidates', t('sidebar.candidates'), 'list', <RememberPositionButton variant="dashboard" />)}
              <div className="section-body flush">
                <CandidateMoveList hoveredKey={hoveredCandidateKey} onHover={onHoverCandidate} />
              </div>
            </div>

            {/* Comment / notes */}
            <div className={`section${sections.notes ? ' open' : ''}`}>
              {sectionHead('notes', t('sidebar.comment'), 'comment', onFindNotes && (
                <button type="button" className="pbtn pico" aria-label={t('notes.findTitle')} title={t('notes.findTitle')} onClick={(event) => onFindNotes(event.currentTarget)}>
                  <Icon name="search" size={13} />
                </button>
              ))}
              <div className="section-body flush">
                {/* "Lock AI details (Play mode)" is a teacher's setting; the
                    other shell honours it, this one used to show the PV and
                    policy text regardless. */}
                <NotesPanel showInfo detailed={!(mode === 'play' && settings.trainerLockAi)} showNotes />
              </div>
            </div>
          </div>
        </aside>

        {/* drawer scrim */}
        {drawerOpen && (
          <div className="drawer-scrim" onClick={() => { setLibraryOpen(false); setSidebarOpen(false); }} />
        )}
      </div>

      {/* ============ Popovers ============ */}
      {pop && <div className="scrim" onClick={closePop} />}
      {pop?.id === 'engine' && (
        <EnginePopover
          rect={pop.rect}
          engineState={engineState}
          backend={engineBackend}
          model={engineModelLabel}
          modelSource={formatEngineModelSource(getEngineModelSource(settings.katagoModelUrl), t.locale)}
          modelUrl={settings.katagoModelUrl}
          onChooseModel={chooseModel}
          cacheSize={analysisCacheSize}
          visits={settings.katagoVisits}
          visitsDisabled={isGameAnalysisRunning}
          onVisitsChange={(katagoVisits) => updateSettings({ katagoVisits })}
          onClearCache={() => { closePop(); onClearAnalysisCache(); }}
        />
      )}
      {pop?.id === 'file' && (
        <div
          className="popover menu"
          style={popoverStyle(pop.rect, 230)}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="false"
          aria-label={t('dashboard.file.label')}
          tabIndex={-1}
          data-dashboard-popover="true"
        >
          {/* The section said Export and offered two of the six ways this app
              can hand out a position; the other four were reachable only from
              the command palette, which is not where someone looks for them. */}
          <div className="menu-section-label">{t('dashboard.file.export')}</div>
          {onDownloadSgf && (
            <button type="button" className="menu-item" onClick={() => { closePop(); onDownloadSgf(); }}>
              <Icon name="download" size={14} /><span className="mi-label">{t('library.menu.downloadSgf')}</span>
            </button>
          )}
          <button type="button" className="menu-item" onClick={() => { closePop(); onCopySgf(); }}>
            <Icon name="copy" size={14} /><span className="mi-label">{t('home.action.copySgf')}</span>
          </button>
          <button type="button" className="menu-item" onClick={() => { closePop(); onCopyBoardText(); }}>
            <Icon name="copy" size={14} /><span className="mi-label">{t('dashboard.file.copyText')}</span>
          </button>
          <button type="button" className="menu-item" onClick={() => { closePop(); onCopyShareLink(); }}>
            <Icon name="link" size={14} /><span className="mi-label">{t('dashboard.file.copyLink')}</span>
          </button>
          <button type="button" className="menu-item" onClick={() => { closePop(); onCopyBoardImage(); }}>
            <Icon name="image" size={14} /><span className="mi-label">{t('dashboard.file.copyImage')}</span>
          </button>
          <button type="button" className="menu-item" onClick={() => { closePop(); onExportBoardImage(); }}>
            <Icon name="download" size={14} /><span className="mi-label">{t('dashboard.file.exportImage')}</span>
          </button>
          <button type="button" className="menu-item" onClick={() => { closePop(); onPrintKifu(); }}>
            <Icon name="file" size={14} /><span className="mi-label">{t('dashboard.file.print')}</span>
          </button>
          <button type="button" className="menu-item" onClick={() => { const trigger = popTriggerRef.current; closePop(); onSaveToLibrary(trigger); }}>
            <Icon name="book" size={14} /><span className="mi-label">{t('dashboard.file.saveLibrary')}</span>
          </button>
          <div className="menu-divider" />
          <div className="menu-section-label">{t('dashboard.file.import')}</div>
          <button type="button" className="menu-item" onClick={() => { const trigger = popTriggerRef.current; closePop(); onPasteSgf(trigger); }}>
            <Icon name="clipboard" size={14} /><span className="mi-label">{t('home.action.pasteSgf')}</span>
          </button>
          {/* No aria-label: the visible "Board from photo" is the name, the way
              the Paste item above it works, and the name every other surface
              uses for this action. The label it used to carry was another
              name, nowhere on screen. */}
          <button type="button" className="menu-item" onClick={() => { const trigger = popTriggerRef.current; closePop(); onScanBoard(trigger); }}>
            <Icon name="camera" size={14} /><span className="mi-label">{t('home.action.photoBoard')}</span>
          </button>
        </div>
      )}
      {pop?.id === 'study' && (
        <div
          className="popover menu"
          style={popoverStyle(pop.rect, 250)}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="false"
          aria-label={t('dashboard.study')}
          tabIndex={-1}
          data-dashboard-popover="true"
          data-dashboard-study-menu="true"
        >
          {studyItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className="menu-item"
              title={item.title}
              aria-label={item.ariaLabel}
              data-study-item={item.id}
              onClick={() => { closePop(); item.run(); }}
            >
              <Icon name={item.icon} size={14} /><span className="mi-label">{item.label}</span>
              {item.badge ? <span className="practice-due-badge" aria-hidden="true">{item.badge}</span> : null}
            </button>
          ))}
        </div>
      )}
      {pop?.id === 'help' && (
        <div
          className="popover menu"
          style={popoverStyle(pop.rect, 230)}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="false"
          aria-label={t('dashboard.help')}
          tabIndex={-1}
          data-dashboard-popover="true"
        >
          <button type="button" className="menu-item" onClick={() => { const trigger = popTriggerRef.current; closePop(); onKeyboardHelp(trigger); }}>
            <Icon name="keyboard" size={14} /><span className="mi-label">{t('dashboard.help.shortcuts')}</span>
          </button>
          <button type="button" className="menu-item" onClick={() => { const trigger = popTriggerRef.current; closePop(); onAbout(trigger); }}>
            <Icon name="info" size={14} /><span className="mi-label">{t('dashboard.help.about')}</span>
          </button>
          <div className="menu-divider" />
          <a
            className="menu-item"
            href={APP_ISSUE_REPORT_URL}
            target="_blank"
            rel="noopener noreferrer"
            title={t('dashboard.help.reportIssueLabel')}
            aria-label={t('dashboard.help.reportIssueLabel')}
            data-dashboard-report-issue="true"
            onClick={closePop}
          >
            <Icon name="bug" />
            <span className="mi-label">{t('dashboard.help.reportIssue')}</span>
          </a>
        </div>
      )}
      {pop?.id === 'view' && (
        <ViewMenu
          rect={pop.rect}
          showCoords={settings.showCoordinates}
          onToggleCoords={() => updateSettings({ showCoordinates: !settings.showCoordinates })}
          libraryOpen={libraryOpen}
          sidebarOpen={sidebarOpen}
          onToggleLibrary={toggleLibrary}
          onToggleSidebar={toggleSidebar}
        />
      )}
    </div>
  );
};

function popoverStyle(rect: DOMRect, width: number): React.CSSProperties {
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
  let top = rect.bottom + 6;
  // best-effort: keep on screen
  if (top + 320 > window.innerHeight - 8) top = Math.max(8, rect.top - 326);
  return { left, top };
}

const EnginePopover: React.FC<{
  rect: DOMRect;
  engineState: EngineState;
  backend: string;
  model: string;
  modelSource: string;
  modelUrl: string;
  onChooseModel: () => void;
  cacheSize: number;
  visits: number;
  visitsDisabled: boolean;
  onVisitsChange: (visits: number) => void;
  onClearCache: () => void;
}> = ({ rect, engineState, backend, model, modelSource, modelUrl, onChooseModel, cacheSize, visits, visitsDisabled, onVisitsChange, onClearCache }) => {
  const t = useT();
  const states: Record<EngineState, [string, string]> = {
    ready: [t('engine.state.ready'), 'var(--green)'],
    running: [t('dashboard.engine.running'), 'var(--live)'],
    loading: [t('engine.state.loading'), 'var(--live)'],
    error: [t('engine.state.error'), 'var(--red)'],
  };
  const [label, color] = states[engineState];
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - 300 - 8));
  return (
    <div
      className="popover"
      style={{ left, top: rect.bottom + 6, maxHeight: `calc(100dvh - ${rect.bottom + 14}px)`, overflowY: 'auto' }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="false"
      aria-label={t('dashboard.engine.label')}
      tabIndex={-1}
      data-dashboard-popover="true"
    >
      <div className="pop-head"><div className="pop-eyebrow">{t('dashboard.engine.eyebrow')}</div><div className="pop-title">{t('dashboard.engine.title')}</div></div>
      <div className="engine-detail">
        <AnalysisModelNotice modelUrl={modelUrl} modelName={model} onChooseModel={onChooseModel} />
        <dl className="ed-grid">
          <div><dt>{t('dashboard.engine.state')}</dt><dd style={{ color }}>{label}</dd></div>
          <div><dt>{t('dashboard.engine.backend')}</dt><dd>{formatEngineBackendLabel(backend, t.locale)}</dd></div>
          <div><dt>{t('dashboard.engine.model')}</dt><dd>{model || '—'}</dd></div>
          <div><dt>{t('dashboard.engine.source')}</dt><dd>{modelSource}</dd></div>
        </dl>
        <div className="ed-row ed-row-depth" data-analysis-live-visit-presets="true">
          <div className="ed-depth-heading">
            <span>{t('dashboard.engine.depth')}</span>
            <span>{t.plural('dashboard.engine.visits', clampAnalysisVisits(visits), { count: clampAnalysisVisits(visits) })}</span>
          </div>
          <div className="depth-presets">
            {ANALYSIS_VISIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`depth-preset${clampAnalysisVisits(visits) === preset ? ' on' : ''}`}
                onClick={() => onVisitsChange(preset)}
                disabled={visitsDisabled}
                aria-pressed={clampAnalysisVisits(visits) === preset}
                data-analysis-live-depth-option={preset}
                title={visitsDisabled ? t('dashboard.engine.depthLocked') : t('dashboard.engine.setDepth', { count: preset })}
              >
                <span className="dp-v">{preset}</span>
                <span className="dp-l">{visitPresetLabel(preset, undefined, t.locale)}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="ed-row">
          <span style={{ color: 'var(--faint)', fontSize: 12 }}>{t('dashboard.engine.cache')}</span>
          {/* The count is the only text here, so without a label the button
              announced as just a number -- and it throws away every cached
              evaluation. */}
          <button
            type="button"
            className="pbtn"
            disabled={cacheSize === 0}
            onClick={onClearCache}
            aria-label={t.plural('dashboard.engine.clearCache', cacheSize, { count: cacheSize })}
            title={t('dashboard.engine.clearCacheTitle')}
          ><Icon name="trash" size={12} /> {cacheSize}</button>
        </div>
      </div>
    </div>
  );
};

const VIEW_MENU_SHORTCUT_IDS = ['toggle-coordinates', 'toggle-library', 'toggle-sidebar'] as const;

const ViewMenu: React.FC<{
  rect: DOMRect;
  showCoords: boolean;
  onToggleCoords: () => void;
  libraryOpen: boolean;
  sidebarOpen: boolean;
  onToggleLibrary: () => void;
  onToggleSidebar: () => void;
}> = ({ rect, showCoords, onToggleCoords, libraryOpen, sidebarOpen, onToggleLibrary, onToggleSidebar }) => {
  const t = useT();
  const shortcutLabels = useShortcutLabels(VIEW_MENU_SHORTCUT_IDS);
  const shortcutText = (id: (typeof VIEW_MENU_SHORTCUT_IDS)[number]) => {
    const label = shortcutLabels[id];
    return label && label !== 'Disabled' ? label : '';
  };
  const item = (label: string, on: boolean | null, kbd: string, onClick: () => void, iconName?: IconName) => (
    <button
      type="button"
      className={`menu-item${on ? ' on' : ''}`}
      aria-pressed={typeof on === 'boolean' ? on : undefined}
      onClick={onClick}
    >
      {iconName ? <Icon name={iconName} size={14} /> : null}
      <span className="mi-label">{label}</span>
      {typeof on === 'boolean' ? <span className="mi-state">{on ? t('dashboard.view.on') : t('dashboard.view.off')}</span> : null}
      {kbd ? <span className="mi-kbd">{kbd}</span> : null}
    </button>
  );
  return (
    <div
      className="popover menu"
      style={popoverStyle(rect, 230)}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="false"
      aria-label={t('dashboard.view.label')}
      tabIndex={-1}
      data-dashboard-popover="true"
    >
      <div className="menu-section-label">{t('dashboard.view.display')}</div>
      {item(t('dashboard.view.coordinates'), showCoords, shortcutText('toggle-coordinates'), onToggleCoords)}
      <div className="menu-divider" />
      <div className="menu-section-label">{t('dashboard.view.layout')}</div>
      {item(t('dashboard.view.library'), libraryOpen, shortcutText('toggle-library'), onToggleLibrary, 'book')}
      {item(t('dashboard.view.analysis'), sidebarOpen, shortcutText('toggle-sidebar'), onToggleSidebar, 'chart')}
      <div className="menu-divider" />
      {/* The only place build metadata lives now that the header chip is gone. */}
      {APP_COMMIT_URL ? (
        <a
          href={APP_COMMIT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="menu-build"
          title={t('dashboard.view.buildTitle', { build: APP_BUILD_LABEL })}
          aria-label={t('dashboard.view.buildLabel', { build: APP_BUILD_LABEL })}
          data-dashboard-build-link="true"
        >
          <Icon name="info" size={12} />
          <span className="menu-build-text">{APP_BUILD_LABEL}</span>
        </a>
      ) : (
        <div className="menu-build" title={APP_BUILD_LABEL} data-dashboard-build-link="true">
          <Icon name="info" size={12} />
          <span className="menu-build-text">{APP_BUILD_LABEL}</span>
        </div>
      )}
    </div>
  );
};
