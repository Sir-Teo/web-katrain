import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaCheck, FaTimes } from 'react-icons/fa';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { requestGuidedReview, useReviewNetwork } from '../store/reviewNetworkStore';
import { ReviewNetworkCard } from './ReviewNetworkCard';
import { DEFAULT_BOARD_SIZE, type BoardDrawing, type CandidateMove, type EditTool, type GameNode } from '../types';
import {
  appendStrokePoint,
  countRegionStones,
  formatRegionOwnership,
  formatRegionStoneCount,
  normalizeRegionRect,
  sumRegionOwnership,
  type RegionRect,
} from '../utils/boardDrawing';
import { getKaTrainEvalColors } from '../utils/katrainTheme';
import {
  hasAdjacentHintLabel,
  policyHeatmapFontSize,
  selectAnalysisHintMoves,
  shouldCollapseHintLabel,
  shouldDropHintLabel,
  usesCompactAnalysisHints,
} from '../utils/analysisHints';
import { gestureForPointer } from '../utils/pointerGesture';
import { publicUrl } from '../utils/publicUrl';
import { getBoardTheme } from '../utils/boardThemes';
import { computeNodePointsLost, getEvaluationClass } from '../utils/nodeAnalysis';
import { getHoshiPoints, normalizeBoardSize } from '../utils/boardSize';
import { expandSgfPointList, sgfCoordToXy } from '../utils/sgf';
import { getHorizontalSwipeNavigationAction } from '../utils/swipeNavigation';
import { buildStonePlacementGrid } from '../utils/stonePlacementMove';
import { getMoveAnimation } from '../utils/moveAnimation';
import {
  getPunishQuizPrompt,
  gradePunishGuess,
  punishQuizPromptText,
  punishQuizVerdictText,
  type PunishQuizVerdict,
} from '../utils/punishQuiz';
import { drillEvaluatingText, drillPromptText, drillRevealText, drillSummaryText, drillVerdictText } from '../utils/mistakeDrill';
import { currentGuidedReviewMoment, isGuidedReviewAsking } from '../utils/guidedReview';
import { classifyNodeMoveQuality, describeMoveQuality } from '../utils/moveQuality';
import { GameReviewOffer, GuidedReviewOverlay } from './GuidedReviewCard';
import { MoveQualityIcon } from './MoveQualityIcon';
import { isReadFirstHiding } from '../utils/readFirst';
import { isValidMove } from '../utils/gameLogic';
import { koReferenceBoard } from '../utils/positionHistory';
import { isSuicideLegal } from '../utils/goRules';
import { getEffectiveEvalThresholds, getEffectiveMistakeThreshold } from '../utils/studentLevel';

/** Shared look for the drill chip's actions, which match the punish quiz's. */
/**
 * The drill strip and the guided-review card are rendered inside the board
 * element, so a click on one of their buttons bubbled into the board's own
 * handlers and also played a stone at the point under the button: "Start
 * review" left the board one move off the position it was asking about.
 * Clicks, taps and the keys that activate a button stop at the overlay. Hover
 * is left alone; the overlay covers whatever the board would preview.
 */
const stopAtOverlay = (event: React.SyntheticEvent) => event.stopPropagation();
const OVERLAY_EVENT_GUARDS = {
  onClick: stopAtOverlay,
  onDoubleClick: stopAtOverlay,
  onContextMenu: stopAtOverlay,
  onPointerDown: stopAtOverlay,
  onPointerUp: stopAtOverlay,
  onTouchStart: stopAtOverlay,
  onTouchEnd: stopAtOverlay,
  onKeyDown: (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  },
};

const DRILL_ACTION_CLASS =
  'min-h-11 shrink-0 rounded-md border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-3 font-semibold text-[var(--ui-accent)] hover:brightness-110 desktop-shell:min-h-8 lg:px-2.5';
import {
  getWheelNavigationAction,
  WHEEL_NAVIGATION_THROTTLE_MS,
} from '../utils/wheelNavigation';
import { getActiveChild, findCurrentLineNodeByPlayedMoves } from '../utils/branchNavigation';
import { fuzzyStoneOffset } from '../utils/fuzzyPlacement';
import { formatBoardMoveLabel, parseGtpMove } from '../lib/gtp';
import { setTimedNotification, type TimedNotificationType } from '../utils/timedNotification';
import { scheduleThemeRepaint } from '../utils/canvasThemeRepaint';
import { lastInputWasPointer } from '../utils/inputModality';
import { claimTapConfirmHint, getTapConfirmAction, type TapConfirmPoint } from '../utils/tapConfirm';
import { getLocalStorage } from '../utils/storage';
import { playNavigationHaptic, playStoneHaptic } from '../utils/haptics';
import { getResizeObserverConstructor } from '../utils/resizeObserver';
import { PlayedStoneTooltip } from './PlayedStoneTooltip';
import { CandidateMoveTooltip } from './CandidateMoveTooltip';
import { useResolvedUiTheme } from '../hooks/useResolvedUiTheme';
import {
  boardKeyboardCursorHandlesKey,
  getInitialBoardKeyboardCursor,
  stepBoardKeyboardCursorOnScreen,
  type BoardKeyboardPoint,
} from '../utils/boardKeyboardNavigation';
import { boardToQaString, countBoardStones } from '../utils/boardQaSnapshot';
import { computeTerritorySwing, hasVisibleSwing, resolveSwingBaseline, swingAlpha } from '../utils/territorySwing';
import { moveHistoryToArray } from '../utils/moveHistory';
import { currentTranslator, useT } from '../i18n/useT';

const OWNERSHIP_COLORS = {
  black: [0.0, 0.0, 0.1, 0.75],
  white: [0.92, 0.92, 1.0, 0.8],
} as const;
const STONE_COLORS = {
  black: [0.05, 0.05, 0.05, 1],
  white: [0.95, 0.95, 0.95, 1],
} as const;
const OWNERSHIP_GAMMA = 1.33;
const EVAL_DOT_MIN_SIZE = 0.25;
const EVAL_DOT_MAX_SIZE = 0.5;
const STONE_SIZE = 0.505; // KaTrain Theme.STONE_SIZE
/**
 * The "if you play elsewhere" marker. Violet is not used by any move-quality
 * tier on the board -- green, red, cyan and amber all already mean something
 * that happened -- so it reads as a move nobody played.
 */
const TENUKI_MARKER_COLOR = 'rgba(168, 85, 247, 0.95)';
const STONE_MIN_ALPHA = 0.85; // KaTrain Theme.STONE_MIN_ALPHA
const MARK_SIZE = 0.42; // KaTrain Theme.MARK_SIZE
const APPROX_BOARD_COLOR = [0.95, 0.75, 0.47, 1] as const;
const REGION_BORDER_COLOR = [64 / 255, 85 / 255, 110 / 255, 1] as const; // KaTrain Theme.REGION_BORDER_COLOR
const NEXT_MOVE_DASH_CONTRAST_COLORS = {
  black: [0.85, 0.85, 0.85, 1],
  white: [0.5, 0.5, 0.5, 1],
} as const; // KaTrain Theme.NEXT_MOVE_DASH_CONTRAST_COLORS
const PASS_CIRCLE_COLOR = [0.45, 0.05, 0.45, 0.7] as const; // KaTrain Theme.PASS_CIRCLE_COLOR
const PASS_CIRCLE_TEXT_COLOR = [0.85, 0.85, 0.85, 1] as const; // KaTrain Theme.PASS_CIRCLE_TEXT_COLOR
const HINTS_LO_ALPHA = 0.6;
const HINTS_ALPHA = 0.8;
const HINT_SCALE = 0.98;
const ALTERNATIVE_HINT_SCALE = 0.82;
const UNCERTAIN_HINT_SCALE = 0.7;
const TOP_MOVE_BORDER_COLOR = [10 / 255, 200 / 255, 250 / 255, 1] as const;
const HINT_TEXT_COLOR = 'black';
const DOT_URL = publicUrl('katrain/dot.png');
const INNER_URL = publicUrl('katrain/inner.png');
const TOPMOVE_URL = publicUrl('katrain/topmove.png');

const parsePercent = (value: string | undefined, fallback = 1): number => {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (trimmed.endsWith('%')) {
    const num = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(num) ? num / 100 : fallback;
  }
  return fallback;
};

const parseEm = (value: string | undefined, base: number): number => {
  if (!value) return 0;
  const trimmed = value.trim();
  if (trimmed === '0') return 0;
  const num = Number.parseFloat(trimmed.replace(/em$/, ''));
  if (!Number.isFinite(num)) return 0;
  return num * base;
};

/**
 * Assigning `ctx.font` is not a property write: the canvas implementation
 * re-resolves the whole font stack behind it, and with the monospace fallback
 * list this board uses that profiled at ~1.6ms a time -- more than everything
 * else the stone layer does put together, paid once per redraw and so once per
 * move navigated. The string is identical from one redraw to the next, so
 * assign it only when it actually changed.
 *
 * The cache is per context and is dropped whenever the backing store is
 * resized, because that resets canvas state -- including the font -- to its
 * defaults. Keep every write to `ctx.font` on a canvas that uses this helper
 * going through it, or the cache will believe a font that has been overwritten.
 */
const lastCanvasFont = new WeakMap<CanvasRenderingContext2D, string>();

function setCanvasFont(ctx: CanvasRenderingContext2D, font: string): void {
  if (lastCanvasFont.get(ctx) === font) return;
  ctx.font = font;
  lastCanvasFont.set(ctx, font);
}

function forgetCanvasFont(ctx: CanvasRenderingContext2D): void {
  lastCanvasFont.delete(ctx);
}

function rgba(color: readonly [number, number, number, number], alphaOverride?: number): string {
  const a = typeof alphaOverride === 'number' ? alphaOverride : color[3];
  return `rgba(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(color[2] * 255)}, ${a})`;
}

function formatVisits(n: number): string {
  if (n < 1000) return String(n);
  if (n < 100_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${Math.round(n / 1_000_000)}M`;
}

function formatLoss(x: number, extraPrecision: boolean): string {
  if (extraPrecision) {
    if (Math.abs(x) < 0.005) return '0.0';
    if (0 < x && x <= 0.995) return `+${x.toFixed(2).slice(1)}`;
    if (-0.995 <= x && x < 0) return `-${x.toFixed(2).slice(2)}`;
  }
  const v = x.toFixed(1);
  return x >= 0 ? `+${v}` : v;
}

function formatScore(x: number): string {
  return x.toFixed(1);
}

function formatWinrate(x: number): string {
  return (x * 100).toFixed(1);
}

function formatDeltaWinrate(x: number): string {
  const pct = x * 100;
  const sign = pct >= 0 ? '+' : '-';
  return `${sign}${Math.abs(pct).toFixed(1)}%`;
}

interface GoBoardProps {
  hoveredMove: CandidateMove | null;
  onHoverMove: (move: CandidateMove | null) => void;
  pvUpToMove: number | null;
  /** Wheel over a hovered candidate steps through its variation. */
  onPvScroll?: (direction: 1 | -1) => void;
  /** Middle-click commits the previewed variation to the move tree. */
  onPvCommit?: () => void;
  /** Step readout shown while the wheel is walking a variation. */
  pvScrollHint?: { shown: number; total: number } | null;
  uiMode: 'play' | 'analyze';
  forcePvOverlay?: boolean;
  scoringMode?: boolean;
  scoreTerritory?: number[][] | null;
  deadStones?: ReadonlySet<string>;
  onToggleDeadStone?: (x: number, y: number) => void;
  /** Lets the guided review's finish screen hand over to the full report. */
  onOpenGameReport?: () => void;
  /** "Review game", for the offer the board makes after an SGF is loaded. */
  onReviewGame?: () => void;
  /** Hold back the offer to review: another tab, or focus mode, is in front. */
  hideReviewOffer?: boolean;
  /**
   * Where a phone or tablet shows the guided review: beside the board, not
   * over it. Without one (the desktop) the card lies on the board.
   */
  reviewDock?: HTMLElement | null;
}

type EditDragState = {
  pointerId: number;
  painted: Set<string>;
};

/** Refuse forward navigation mid-insert, as the keyboard and panels do. */
const refuseNavigationWhileInserting = (): boolean => {
  if (!useGameStore.getState().isInsertMode) return false;
  setTimedNotification(currentTranslator()('toast.finishInserting'), 'error');
  return true;
};

/**
 * The row and column under the cursor or a pending tap. Marked in the board
 * theme's own label colour: the UI accent is chosen for the app's surfaces, and
 * in dark mode it is a pale green that read at about 1.2:1 on the (always
 * light) wood. An underline rather than scale(1.2), which pushed "10"-"19"
 * past the board's left edge.
 */
const ACTIVE_COORDINATE_STYLE: React.CSSProperties = {
  textDecorationLine: 'underline',
  textDecorationThickness: '2px',
  textUnderlineOffset: '2px',
  fontWeight: 900,
};

const GoBoardView: React.FC<GoBoardProps> = ({
  hoveredMove,
  onHoverMove,
  pvUpToMove,
  onPvScroll,
  onPvCommit,
  pvScrollHint = null,
  uiMode,
  forcePvOverlay = false,
  scoringMode = false,
  scoreTerritory = null,
  deadStones,
  onToggleDeadStone,
  onOpenGameReport,
  onReviewGame,
  hideReviewOffer = false,
  reviewDock,
}) => {
  const t = useT();
  const {
    board,
    playMove,
    isEditMode,
    editTool,
    applyEditTool,
    addSegmentMarkup,
    addNodeDrawing,
    toggleBoardPointMarkup,
    moveHistory,
    analysisData,
    isAnalysisMode,
    currentPlayer,
    settings,
    currentNode,
    activeBranchChildIds,
    boardRotation,
    regionOfInterest,
    isSelectingRegionOfInterest,
    setRegionOfInterest,
    isAiPlaying,
    aiColor,
    treeVersion,
    tenukiAnalysis,
    navigateBack,
    navigateForward,
    navigateNextMistake,
    navigatePrevMistake,
    jumpToNode,
    mistakeDrill,
    answerMistakeDrill,
    revealMistakeDrill,
    advanceMistakeDrill,
    resumeMistakeDrill,
    stopMistakeDrill,
    readFirst,
    guidedReview,
    answerGuidedReview,
    reviewOffered,
    dismissReviewOffer,
  } = useGameStore(
    (state) => ({
      board: state.board,
      playMove: state.playMove,
      isEditMode: state.isEditMode,
      editTool: state.editTool,
      applyEditTool: state.applyEditTool,
      addSegmentMarkup: state.addSegmentMarkup,
      addNodeDrawing: state.addNodeDrawing,
      toggleBoardPointMarkup: state.toggleBoardPointMarkup,
      moveHistory: state.moveHistory,
      analysisData: state.analysisData,
      isAnalysisMode: state.isAnalysisMode,
      currentPlayer: state.currentPlayer,
      settings: state.settings,
      currentNode: state.currentNode,
      activeBranchChildIds: state.activeBranchChildIds,
      boardRotation: state.boardRotation,
      regionOfInterest: state.regionOfInterest,
      isSelectingRegionOfInterest: state.isSelectingRegionOfInterest,
      setRegionOfInterest: state.setRegionOfInterest,
      isAiPlaying: state.isAiPlaying,
      aiColor: state.aiColor,
      treeVersion: state.treeVersion,
      tenukiAnalysis: state.tenukiAnalysis,
      navigateBack: state.navigateBack,
      navigateForward: state.navigateForward,
      navigateNextMistake: state.navigateNextMistake,
      navigatePrevMistake: state.navigatePrevMistake,
      jumpToNode: state.jumpToNode,
      mistakeDrill: state.mistakeDrill,
      answerMistakeDrill: state.answerMistakeDrill,
      revealMistakeDrill: state.revealMistakeDrill,
      advanceMistakeDrill: state.advanceMistakeDrill,
      resumeMistakeDrill: state.resumeMistakeDrill,
      stopMistakeDrill: state.stopMistakeDrill,
      readFirst: state.readFirst,
      guidedReview: state.guidedReview,
      answerGuidedReview: state.answerGuidedReview,
      reviewOffered: state.reviewOffer !== null && state.reviewOffer === state.rootNode.id,
      dismissReviewOffer: state.dismissReviewOffer,
    }),
    shallow
  );
  const networkQuestion = useReviewNetwork((state) => state.phase !== 'idle' && state.phase !== 'checking');
  const wheelDeltaRef = useRef(0);
  const wheelThrottleRef = useRef<number | null>(null);
  const editDragRef = useRef<EditDragState | null>(null);

  useEffect(() => {
    return () => {
      if (wheelThrottleRef.current !== null) window.clearTimeout(wheelThrottleRef.current);
    };
  }, []);

  // While Alt/Option is held, momentarily show every returned candidate at full
  // prominence (undim the low-visit "uncertain" hints).
  const [altHeld, setAltHeld] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey) setAltHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt' || !e.altKey) setAltHeld(false);
    };
    const reset = () => setAltHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', reset);
    };
  }, []);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      // Allow browser zoom
      if (e.ctrlKey || e.metaKey) return;
      if (scoringMode) return;
      if (wheelThrottleRef.current !== null) return;

      const { deltaX, deltaY } = e;
      if (deltaX === 0 && deltaY === 0) return;

      const dominantDelta =
        Math.abs(deltaY) >= Math.abs(deltaX) ? deltaY : deltaX;
      wheelDeltaRef.current += dominantDelta;
      const action = getWheelNavigationAction({
        deltaX: 0,
        deltaY: wheelDeltaRef.current,
        shiftKey: e.shiftKey,
      });
      if (!action) return;

      wheelDeltaRef.current = 0;
      wheelThrottleRef.current = window.setTimeout(() => {
        wheelThrottleRef.current = null;
      }, WHEEL_NAVIGATION_THROTTLE_MS);

      // Over a candidate move, the wheel walks its variation instead of the
      // game — the same gesture KaTrain uses to read a sequence out. React's
      // wheel listener is passive, so this consumes the gesture by returning
      // rather than by preventDefault, exactly like the navigation branch.
      if (onPvScroll && hoveredMove?.pv && hoveredMove.pv.length > 0 && (action === 'back' || action === 'forward')) {
        onPvScroll(action === 'forward' ? 1 : -1);
        return;
      }

      // Stepping back undoes inserted moves, as the key does. Anything else
      // walked onto the original line with insert still on, and finishing then
      // copied the continuation onto it.
      if (action !== 'back' && refuseNavigationWhileInserting()) return;

      switch (action) {
        case 'prevMistake':
          navigatePrevMistake();
          break;
        case 'nextMistake':
          navigateNextMistake();
          break;
        case 'back':
          navigateBack();
          break;
        case 'forward':
          navigateForward();
          break;
      }
    },
    [
      navigateBack,
      navigateForward,
      navigateNextMistake,
      navigatePrevMistake,
      scoringMode,
      hoveredMove,
      onPvScroll,
    ]
  );

  // Middle-click over a candidate keeps the variation you are reading: the
  // pointer never leaves the board, and the preview becomes a real branch.
  const handleAuxClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 1) return;
      if (!onPvCommit || !hoveredMove?.pv || hoveredMove.pv.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      onPvCommit();
    },
    [hoveredMove, onPvCommit]
  );

  const visibleAnalysis = analysisData ?? currentNode.analysis ?? null;
  // Analysis mode owns the review overlays until the board temporarily changes
  // verbs. Setup/markup, manual scoring and region selection all need an
  // uncluttered targeting surface: candidate circles, policy heatmaps and eval
  // dots otherwise look like editable/scoring marks. Keep analysis mode itself
  // on so the overlays return as soon as the temporary tool closes. Scoring's
  // territory layer is derived separately below and remains visible.
  const hasAnalysisOverlay =
    isAnalysisMode && !isEditMode && !scoringMode && !isSelectingRegionOfInterest;
  const pvOverlayEnabled = hasAnalysisOverlay || forcePvOverlay;
  const boardSize = normalizeBoardSize(board.length, DEFAULT_BOARD_SIZE);
  const hoshiPoints = useMemo(() => getHoshiPoints(boardSize), [boardSize]);

  const containerRef = useRef<HTMLDivElement>(null);
  const boardSnapshotRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const gridCanvasRef = useRef<HTMLCanvasElement>(null);
  const ownershipCanvasRef = useRef<HTMLCanvasElement>(null);
  const ghostCanvasRef = useRef<HTMLCanvasElement>(null);
  const stonesCanvasRef = useRef<HTMLCanvasElement>(null);
  const markupCanvasRef = useRef<HTMLCanvasElement>(null);
  const lastMoveCanvasRef = useRef<HTMLCanvasElement>(null);
  const ringsCanvasRef = useRef<HTMLCanvasElement>(null);
  const pvCanvasRef = useRef<HTMLCanvasElement>(null);
  const policyCanvasRef = useRef<HTMLCanvasElement>(null);
  const hintsCanvasRef = useRef<HTMLCanvasElement>(null);
  const evalCanvasRef = useRef<HTMLCanvasElement>(null);
  const tenukiCanvasRef = useRef<HTMLCanvasElement>(null);
  const dotImageRef = useRef<HTMLImageElement | null>(null);
  const topMoveImageRef = useRef<HTMLImageElement | null>(null);
  const stoneImagesRef = useRef<{ black: HTMLImageElement[]; white: HTMLImageElement[]; inner: HTMLImageElement | null }>({
    black: [],
    white: [],
    inner: null,
  });
  const [dotTextureVersion, setDotTextureVersion] = useState(0);
  const [topMoveTextureVersion, setTopMoveTextureVersion] = useState(0);
  const [stoneTextureVersion, setStoneTextureVersion] = useState(0);
  // First click of a two-click arrow/line placement (null = waiting for
  // start). Tagged with the tool so a half-drawn segment silently expires
  // when the tool changes or edit mode closes.
  const [pendingSegmentRaw, setPendingSegmentRaw] = useState<{ x: number; y: number; tool: EditTool } | null>(null);
  const isSegmentTool = editTool === 'markup-arrow' || editTool === 'markup-line';
  const isDrawTool = editTool === 'draw-pen' || editTool === 'draw-highlight';
  const isRegionTool = editTool === 'region-count' || editTool === 'region-score';
  const pendingSegment = pendingSegmentRaw && isEditMode && pendingSegmentRaw.tool === editTool ? pendingSegmentRaw : null;

  // Freehand stroke being drawn (pointer captured) and its live render copy.
  const drawStrokeRef = useRef<{ pointerId: number; drawing: BoardDrawing } | null>(null);
  const [liveStroke, setLiveStroke] = useState<BoardDrawing | null>(null);
  // Rectangle drag for the region count / AI-score tools. The ref is the
  // source of truth during the drag (pointer events can outrun renders);
  // the state mirror only drives drawing.
  const regionDragRef = useRef<{
    pointerId: number;
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | null>(null);
  const [regionDrag, setRegionDrag] = useState<{ start: { x: number; y: number }; end: { x: number; y: number } } | null>(null);
  // Tagged with node + tool so the readout expires on navigation or tool change.
  const [regionResultRaw, setRegionResultRaw] = useState<{ rect: RegionRect; text: string; nodeId: string; tool: EditTool } | null>(null);
  const regionResult =
    regionResultRaw && isEditMode && regionResultRaw.tool === editTool && regionResultRaw.nodeId === currentNode.id
      ? regionResultRaw
      : null;

  // Scaled to the student's level, like the dots and the move tree, so the
  // board does not call a move a blunder that the tree calls fine.
  const effectiveMistakeThreshold = getEffectiveMistakeThreshold(settings);

  // One-shot animation when landing on a notable move. Fully derived: the
  // JSX below is keyed by node id, so the CSS animation replays once per
  // visit and ends invisible — no state or timers needed.
  const moveAnimationSpec =
    currentNode.move && currentNode.move.x >= 0 && currentNode.move.y >= 0
      ? getMoveAnimation(currentNode, effectiveMistakeThreshold)
      : null;
  const moveAnimation =
    moveAnimationSpec && currentNode.move
      ? { nodeId: currentNode.id, x: currentNode.move.x, y: currentNode.move.y, spec: moveAnimationSpec }
      : null;

  // Auto-offered "find the punish" quiz when sitting on a blunder in analyze
  // mode. The offer is derived from the position; state only records how the
  // user responded ('armed' redirects the next board click into a graded
  // guess, 'dismissed' hides the chip for this node).
  // A result keeps the verdict rather than its sentence, so the chip follows a
  // change of language.
  const [punishQuizResponse, setPunishQuizResponse] = useState<{
    nodeId: string;
    phase: 'armed' | 'result' | 'dismissed';
    verdict?: PunishQuizVerdict;
  } | null>(null);
  const punishQuizResponseForNode = punishQuizResponse?.nodeId === currentNode.id ? punishQuizResponse : null;
  const punishQuizOffer =
    !punishQuizResponseForNode && uiMode === 'analyze' && !isEditMode && !scoringMode && !isAiPlaying && !guidedReview
      ? getPunishQuizPrompt(currentNode, effectiveMistakeThreshold)
      : null;
  const punishQuiz: { phase: 'offer' | 'armed' | 'result'; text: string } | null =
    punishQuizResponseForNode && punishQuizResponseForNode.phase !== 'dismissed'
      ? {
          phase: punishQuizResponseForNode.phase,
          text: punishQuizResponseForNode.verdict
            ? punishQuizVerdictText(punishQuizResponseForNode.verdict, t.locale)
            : t('punish.armed'),
        }
      : punishQuizOffer
        ? { phase: 'offer', text: punishQuizPromptText(punishQuizOffer, t.locale) }
        : null;
  const dismissPunishQuiz = () => setPunishQuizResponse({ nodeId: currentNode.id, phase: 'dismissed' });

  // The mistake drill puts the board back into a position the player got wrong
  // and asks for a better move. It only owns the board while it is asking about
  // the position currently on it: navigating away leaves the drill running but
  // hands the board back, so a player can look around before answering.
  const drillMistake = mistakeDrill && mistakeDrill.phase !== 'done'
    ? mistakeDrill.mistakes[mistakeDrill.index] ?? null
    : null;
  const drillOnThisPosition = !!drillMistake && drillMistake.parentNodeId === currentNode.id;
  const drillAsking = drillOnThisPosition && mistakeDrill?.phase === 'asking' && !isEditMode && !scoringMode;
  const drillAnswered = drillOnThisPosition && mistakeDrill?.phase === 'answered';
  // The guided review asks the drill's question about its key moments, with
  // the same rule: it owns the board only on the position it is asking about.
  const guidedMoment = currentGuidedReviewMoment(guidedReview);
  const guidedOnThisPosition = !!guidedMoment && guidedMoment.parentNodeId === currentNode.id;
  const guidedAsking = guidedOnThisPosition && isGuidedReviewAsking(guidedReview, currentNode.id) && !isEditMode && !scoringMode;
  const guidedAnswer = guidedOnThisPosition && guidedReview ? guidedReview.answers[guidedMoment!.nodeId] ?? null : null;
  // Read-first: the position is the student's to read before the engine says
  // anything. It hides what a drill hides plus the ownership wash, which is a
  // read of the position the student is meant to make for themselves.
  const readFirstHides = isReadFirstHiding(readFirst, currentNode.id);
  // The overlays that give away what was played here (child rings, the
  // next-move ghost) or where the engine would play (the policy map). A punish
  // quiz is about the reply to a move already on the board, so it keeps them.
  const boardWithholdsAnswer = drillAsking || readFirstHides;
  const resolvedUiTheme = useResolvedUiTheme(settings.uiTheme);
  const [canvasThemeVersion, setCanvasThemeVersion] = useState(0);

  useEffect(() => scheduleThemeRepaint({
    doc: document,
    frames: window,
    Observer: typeof MutationObserver === 'undefined' ? null : MutationObserver,
    repaint: () => setCanvasThemeVersion((version) => version + 1),
  }), [resolvedUiTheme]);
  const [storedPendingTap, setPendingTap] = useState<TapConfirmPoint | null>(null);
  // The ghost stone the one-time "Tap again to place" label belongs to.
  const pendingTap = storedPendingTap?.nodeId === currentNode.id && !isEditMode && !scoringMode ? storedPendingTap : null;
  const [tapHintFor, setTapHintFor] = useState<TapConfirmPoint | null>(null);
  const [isKeyboardCursorActive, setIsKeyboardCursorActive] = useState(false);
  const boardPointerFocusRef = useRef(false);

  const evalThresholds = getEffectiveEvalThresholds(settings);
  const boardTheme = useMemo(() => getBoardTheme(settings.boardTheme), [settings.boardTheme]);
  const evalColors = useMemo(() => getKaTrainEvalColors(settings.trainerTheme), [settings.trainerTheme]);
  const showEvalDotsForPlayer = useMemo(() => {
    if (settings.trainerEvalShowAi) return { black: true, white: true };
    return {
      black: !(isAiPlaying && aiColor === 'black'),
      white: !(isAiPlaying && aiColor === 'white'),
    };
  }, [aiColor, isAiPlaying, settings.trainerEvalShowAi]);

  const toast = useCallback((message: string, type: TimedNotificationType = 'info') => {
    setTimedNotification(message, type);
  }, []);

  const clearPendingTap = useCallback(() => setPendingTap(null), []);

  const cancelTouchGesture = useCallback(
    (suppressClick = false) => {
      swipeStartRef.current = null;
      clearPendingTap();
      if (suppressClick) suppressNextClickRef.current = true;
    },
    [clearPendingTap]
  );

  useEffect(() => {
    const img = new Image();
    img.src = DOT_URL;
    dotImageRef.current = img;
    const handleLoad = () => setDotTextureVersion((v) => v + 1);
    if (img.complete) handleLoad();
    else img.addEventListener('load', handleLoad);
    return () => img.removeEventListener('load', handleLoad);
  }, []);

  useEffect(() => {
    const img = new Image();
    img.src = TOPMOVE_URL;
    topMoveImageRef.current = img;
    const handleLoad = () => setTopMoveTextureVersion((v) => v + 1);
    if (img.complete) handleLoad();
    else img.addEventListener('load', handleLoad);
    return () => img.removeEventListener('load', handleLoad);
  }, []);

  useEffect(() => {
    const buildImages = (paths: Array<string | undefined>) =>
      paths
        .filter((p): p is string => !!p)
        .map((src) => {
          const img = new Image();
          img.src = src;
          return img;
        });

    const blackPaths = [boardTheme.stones.black.image, ...(boardTheme.stones.black.imageVariations ?? [])];
    const whitePaths = [boardTheme.stones.white.image, ...(boardTheme.stones.white.imageVariations ?? [])];
    const black = buildImages(blackPaths);
    const white = buildImages(whitePaths);
    const inner = new Image();
    inner.src = INNER_URL;
    stoneImagesRef.current = { black, white, inner };

    const handleLoad = () => setStoneTextureVersion((v) => v + 1);
    const images = [...black, ...white, inner];
    for (const img of images) {
      if (img.complete) handleLoad();
      else img.addEventListener('load', handleLoad);
    }
    return () => {
      for (const img of images) img.removeEventListener('load', handleLoad);
    };
  }, [boardTheme]);

  // KaTrain grid spacing/margins (see `badukpan.py:get_grid_spaces_margins`).
  const gridSpacesMarginX = useMemo(
    () => (settings.showCoordinates ? { left: 1.5, right: 0.75 } : { left: 0.75, right: 0.75 }),
    [settings.showCoordinates]
  );
  const gridSpacesMarginY = useMemo(
    () => (settings.showCoordinates ? { bottom: 1.5, top: 0.75 } : { bottom: 0.75, top: 0.75 }),
    [settings.showCoordinates]
  );

  const xGridSpaces = (boardSize - 1) + gridSpacesMarginX.left + gridSpacesMarginX.right;
  const yGridSpaces = (boardSize - 1) + gridSpacesMarginY.bottom + gridSpacesMarginY.top;

  // A resize can fire for every pixel of a panel drag. The board only
  // needs to redraw when a whole intersection changes size.
  const measureCell = useCallback((width: number, height: number) => {
    const grid = Math.floor(Math.min(width / xGridSpaces, height / yGridSpaces) + 0.1);
    return Math.max(10, Math.min(80, grid));
  }, [xGridSpaces, yGridSpaces]);
  const [cellSize, setCellSize] = useState(() => measureCell(
    typeof window === 'undefined' ? 640 : Math.max(260, window.innerWidth - 16),
    typeof window === 'undefined' ? 640 : Math.max(260, window.innerHeight - 160),
  ));
  React.useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = ({ width, height }: DOMRectReadOnly) => {
      if (width > 0 && height > 0) setCellSize(measureCell(width, height));
    };
    const measure = () => update(el.getBoundingClientRect());
    measure();
    const Observer = getResizeObserverConstructor();
    if (!Observer) {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new Observer(([entry]) => update(entry?.contentRect ?? el.getBoundingClientRect()));
    observer.observe(el);
    return () => observer.disconnect();
  }, [measureCell]);

  const boardWidth = cellSize * xGridSpaces;
  const boardHeight = cellSize * yGridSpaces;
  const compactAnalysisHints = usesCompactAnalysisHints(cellSize);
  const originX = Math.floor(cellSize * gridSpacesMarginX.left + 0.5);
  const originY = Math.floor(cellSize * gridSpacesMarginY.top + 0.5);
  // Coordinates sit just clear of the edge stones rather than centred in the
  // margin: centred, a two-digit row number reached 0.2 of a cell past the
  // stone's edge -- "13" under the stone on A13 at every board size -- and the
  // bottom letters grazed row 1. A stone reaches 0.5 of a cell out.
  const coordGap = cellSize * 0.56;
  // Keep two-digit ranks clear of the rim. On small boards, labels
  // should stop growing long before they compete with the stones.
  const coordFontSize = Math.min(16, cellSize * 0.65, Math.max(11, cellSize * 0.49));

  const setupOverlayCanvas = useCallback(
    (canvas: HTMLCanvasElement): CanvasRenderingContext2D | null => {
      void canvasThemeVersion;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const width = Math.max(1, boardWidth);
      const height = Math.max(1, boardHeight);
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== pixelWidth) {
        canvas.width = pixelWidth;
        forgetCanvasFont(ctx);
      }
      if (canvas.height !== pixelHeight) {
        canvas.height = pixelHeight;
        forgetCanvasFont(ctx);
      }
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
      return ctx;
    },
    [boardHeight, boardWidth, canvasThemeVersion]
  );

  /**
   * Give back an overlay's backing store when the layer has nothing to draw.
   *
   * The board stacks twelve canvases, and each one that has been through
   * `setupOverlayCanvas` holds width x height x devicePixelRatio squared bytes
   * whether or not anything was ever painted on it. On a 690px board at 2x that
   * is 7.2MB apiece, ~80MB for the stack -- and in an ordinary session most of
   * the layers are empty: no analysis running means no hints, no eval dots, no
   * policy, no child rings, no principal variation.
   *
   * Zeroing the element's size frees the buffer. The next `setupOverlayCanvas`
   * allocates it again, so a layer coming back is one redraw away. The CSS box
   * goes with it, which is what keeps the snapshot compositor from trying to
   * `drawImage` a canvas the specification says it must refuse.
   */
  const releaseOverlayCanvas = useCallback((canvas: HTMLCanvasElement): void => {
    if (canvas.width === 0 && canvas.height === 0) return;
    const ctx = canvas.getContext('2d');
    if (ctx) forgetCanvasFont(ctx);
    canvas.width = 0;
    canvas.height = 0;
    canvas.style.width = '0px';
    canvas.style.height = '0px';
  }, []);

  // KaTrain-style coordinates and rotation behavior.
  const GTP_COORD = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T'] as const;
  const gtpCoord = GTP_COORD.slice(0, boardSize);
  const rotation = boardRotation ?? 0;
  const getXCoordinateText = (i: number): string => {
    if (rotation === 1) return String(i + 1);
    if (rotation === 2) return gtpCoord[boardSize - i - 1] ?? '';
    if (rotation === 3) return String(boardSize - i);
    return gtpCoord[i] ?? '';
  };
  const getYCoordinateText = (displayRowTopToBottom: number): string => {
    const i = boardSize - 1 - displayRowTopToBottom; // KaTrain uses bottom-to-top indexing for y labels.
    if (rotation === 1) return gtpCoord[boardSize - i - 1] ?? '';
    if (rotation === 2) return String(boardSize - i);
    if (rotation === 3) return gtpCoord[i] ?? '';
    return String(i + 1);
  };

  const toDisplay = useCallback((x: number, y: number): { x: number; y: number } => {
    if (rotation === 1) return { x: boardSize - 1 - y, y: x };
    if (rotation === 2) return { x: boardSize - 1 - x, y: boardSize - 1 - y };
    if (rotation === 3) return { x: y, y: boardSize - 1 - x };
    return { x, y };
  }, [boardSize, rotation]);
  // While asking, the drill's rule for its chip: sit on the half of the board
  // away from the move in question, which is where the answer is not. Once
  // answered there is nothing left to give away, and the strip moves to the
  // half holding fewer of the marks it is talking about.
  let guidedPlacement: 'top' | 'bottom' = 'bottom';
  if (guidedMoment) {
    const inLowerHalf = (point: { x: number; y: number }) => toDisplay(point.x, point.y).y * 2 >= boardSize;
    guidedPlacement = inLowerHalf(guidedMoment.played) ? 'top' : 'bottom';
    if (guidedAnswer) {
      const marks = [guidedMoment.played, guidedMoment.best, guidedAnswer.guess].filter(
        (point): point is { x: number; y: number } => !!point && point.x >= 0 && point.y >= 0
      );
      const lower = marks.filter(inLowerHalf).length;
      if (lower * 2 !== marks.length) guidedPlacement = lower * 2 > marks.length ? 'top' : 'bottom';
    }
  }

  const toInternal = useCallback((x: number, y: number): { x: number; y: number } => {
    if (rotation === 1) return { x: y, y: boardSize - 1 - x };
    if (rotation === 2) return { x: boardSize - 1 - x, y: boardSize - 1 - y };
    if (rotation === 3) return { x: boardSize - 1 - y, y: x };
    return { x, y };
  }, [boardSize, rotation]);

  // Theme styling
  const boardColor = boardTheme.board.backgroundColor;
  const lineColor = boardTheme.board.foregroundColor ?? '#000';
  const labelColor = boardTheme.coordColor ?? '#404040';
  const approxBoardColor = boardTheme.board.texture ? rgba(APPROX_BOARD_COLOR) : boardColor;
  const boardTexture = boardTheme.board.texture;

  // Derived from moveHistory or currentNode from store
  const lastMove = moveHistory.at(-1) ?? null;
  const moves = useMemo(() => moveHistoryToArray(moveHistory), [moveHistory]);

  const moveNumbers = useMemo(() => {
    if (!settings.showMoveNumbers) return null;
    const grid: Array<Array<number | null>> = Array.from({ length: boardSize }, () =>
      Array<number | null>(boardSize).fill(null)
    );
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]!;
      if (m.x < 0 || m.y < 0) continue;
      grid[m.y]![m.x] = i + 1;
    }
    return grid;
  }, [boardSize, moves, settings.showMoveNumbers]);

  // Always-on grid of the move number that placed the stone at each point,
  // independent of the move-number display toggle (drives modifier-click jump).
  const placementGrid = useMemo(
    () => buildStonePlacementGrid(moves, boardSize),
    [moves, boardSize]
  );

  // Add PV hangs children on this same node in place, so the tree's version,
  // not the node's identity, says the rings are out of date.
  const childMoveRings = useMemo(() => {
    void treeVersion;
    if (!hasAnalysisOverlay || !settings.analysisShowChildren || boardWithholdsAnswer) return [];
    return currentNode.children
      .map((c) => c.move)
      .filter((m): m is NonNullable<typeof m> => !!m && m.x >= 0 && m.y >= 0);
  }, [boardWithholdsAnswer, currentNode, hasAnalysisOverlay, settings.analysisShowChildren, treeVersion]);

  /**
   * The quality icon on the stone just played. It rides with the eval dots
   * (same switches, same ladder) and adds a shape to their colour, so the
   * verdict on the last move reads without telling green from red. Only the
   * last move: an icon on every dotted stone would bury the board.
   */
  const playedMoveQuality = useMemo(() => {
    // The node's analysis changes in place: with every progress report (the
    // live result) and when the search settles (the tree's version).
    void treeVersion;
    void visibleAnalysis;
    if (!hasAnalysisOverlay || !settings.analysisShowEval || settings.showLastNMistakes === 0) return null;
    const move = currentNode.move;
    if (!move || move.x < 0 || move.y < 0 || board[move.y]?.[move.x] !== move.player) return null;
    if (!showEvalDotsForPlayer[move.player]) return null;
    const band = classifyNodeMoveQuality(currentNode, evalThresholds);
    if (!band) return null;
    return { x: move.x, y: move.y, band, label: describeMoveQuality(band, computeNodePointsLost(currentNode)) };
  }, [
    board,
    currentNode,
    evalThresholds,
    hasAnalysisOverlay,
    settings.analysisShowEval,
    settings.showLastNMistakes,
    showEvalDotsForPlayer,
    treeVersion,
    visibleAnalysis,
  ]);

  const analysisHintMoves = useMemo(
    () => selectAnalysisHintMoves(visibleAnalysis?.moves ?? [], compactAnalysisHints),
    [compactAnalysisHints, visibleAnalysis]
  );

  const bestHintMoveCoords = useMemo(() => {
    if (!hasAnalysisOverlay || !settings.analysisShowHints || settings.analysisShowPolicy) return null;
    const best = analysisHintMoves.find((m) => m.order === 0);
    return best ? { x: best.x, y: best.y } : null;
  }, [analysisHintMoves, hasAnalysisOverlay, settings.analysisShowHints, settings.analysisShowPolicy]);

  const showOwnership = hasAnalysisOverlay && settings.analysisShowOwnership && !readFirstHides;
  const editSetupPlayer: 'black' | 'white' | null =
    editTool === 'setup-black' ? 'black' : editTool === 'setup-white' ? 'white' : null;
  const analysisTerritory =
    showOwnership && visibleAnalysis && (visibleAnalysis.ownershipMode ?? 'root') !== 'none' ? visibleAnalysis.territory : null;
  const parentTerritory =
    showOwnership && currentNode.parent?.analysis && (currentNode.parent.analysis.ownershipMode ?? 'root') !== 'none'
      ? currentNode.parent.analysis.territory
      : null;
  const territory = (scoringMode ? scoreTerritory : null) ?? analysisTerritory ?? parentTerritory ?? null;
  // While a punish-quiz guess is armed, hide hints so the answer isn't on screen.
  const punishQuizArmed = punishQuiz?.phase === 'armed';
  // A drill that is still asking hides every overlay that would answer it: the
  // hints and the policy heatmap say where the engine wants to play, and the
  // child rings and next-move ghost say what was played. Read-first (which the
  // guided review switches on for its moments) closes the same gate.
  const hidesAnswer = punishQuizArmed || drillAsking || readFirstHides;
  // Tell the panels too: the answer is this node's candidate list.
  const setPunishQuizArmedNodeId = useGameStore((s) => s.setPunishQuizArmedNodeId);
  const armedNodeId = punishQuizArmed ? currentNode.id : null;
  useEffect(() => {
    setPunishQuizArmedNodeId(armedNodeId);
  }, [armedNodeId, setPunishQuizArmedNodeId]);
  useEffect(() => () => setPunishQuizArmedNodeId(null), [setPunishQuizArmedNodeId]);
  /**
   * What the move that reached this position changed, rather than who owns
   * what now. Both maps have to come from a real analysis of their own node --
   * the `parentTerritory` fallback above exists so the wash survives a node
   * that has not been read yet, and differencing a map against itself would
   * paint a confident blank board.
   *
   * Gated on `hidesAnswer` with the hints: the swing is drawn from the played
   * move, so during a drill it is the answer.
   */
  // Analysis lands on the node in place; without the version the wash waited
  // for a move away and back.
  const territorySwing = useMemo(() => {
    void treeVersion;
    void visibleAnalysis;
    if (!hasAnalysisOverlay || !settings.analysisShowSwing || scoringMode || hidesAnswer) return null;
    const after = currentNode.analysis;
    if (!after || (after.ownershipMode ?? 'root') === 'none') return null;
    const baseline = resolveSwingBaseline(currentNode, settings.analysisSwingCompare, (x, y) =>
      formatBoardMoveLabel({ x, y }, boardSize)
    );
    if (baseline.kind === 'unavailable') return null;
    const swing = computeTerritorySwing(baseline.territory, after.territory);
    return hasVisibleSwing(swing) ? swing : null;
  }, [
    boardSize,
    currentNode,
    hasAnalysisOverlay,
    hidesAnswer,
    scoringMode,
    settings.analysisShowSwing,
    settings.analysisSwingCompare,
    treeVersion,
    visibleAnalysis,
  ]);
  const shouldShowPolicy = settings.analysisShowPolicy && !boardWithholdsAnswer;
  const shouldShowHints =
    hasAnalysisOverlay && !!visibleAnalysis && settings.analysisShowHints && !settings.analysisShowPolicy && !hidesAnswer;
  const canHoverAnalysisMove = hasAnalysisOverlay && !!visibleAnalysis && (shouldShowHints || shouldShowPolicy);
  const hoverMoveMap = useMemo(() => {
    if (!canHoverAnalysisMove || !visibleAnalysis) return null;
    const map = new Map<string, CandidateMove>();
    const moves = shouldShowHints ? analysisHintMoves : visibleAnalysis.moves;
    for (const move of moves) {
      if (move.x < 0 || move.y < 0) continue;
      map.set(`${move.x},${move.y}`, move);
    }
    return map;
  }, [analysisHintMoves, canHoverAnalysisMove, shouldShowHints, visibleAnalysis]);

  const [roiDrag, setRoiDrag] = useState<{ start: { x: number; y: number }; end: { x: number; y: number } } | null>(
    null
  );
  const [cursorPt, setCursorPt] = useState<BoardKeyboardPoint | null>(null);
  const boardCursorStatusId = React.useId();
  const boardCursorAnnouncement = (() => {
    if (!isKeyboardCursorActive || !cursorPt) return t('board.cursorHint');
    const stone = board[cursorPt.y]?.[cursorPt.x];
    const point = formatBoardMoveLabel({ x: cursorPt.x, y: cursorPt.y }, boardSize);
    if (stone === 'black') return t('board.cursor.black', { point });
    if (stone === 'white') return t('board.cursor.white', { point });
    return t('board.cursor.empty', { point });
  })();
  // Hover affordances are for pointers that can hover. A touch "hover" is just
  // the moment before a tap, so showing them there flashes a tooltip over the
  // stone the player is trying to place.
  const [hoverFromHoveringPointer, setHoverFromHoveringPointer] = useState(false);

  /**
   * The move number of the stone under the cursor, when hovering one is
   * meaningful. Modifier-click-to-jump has worked on stones for a while with
   * nothing on screen to say so; this is what advertises it. Suppressed in edit
   * and scoring mode, where that click does something else entirely.
   */
  /**
   * Display-space row and column under the cursor, so their coordinate labels
   * can light up. Reading "is that R16 or Q16?" by eye across nineteen lines is
   * the kind of small friction that never quite goes away; this answers it
   * without the reader having to count. Not gated on a mouse: keyboard board
   * navigation sets the same cursor and benefits just as much.
   */
  const cursorCoordinate = useMemo(
    () => (cursorPt ? toDisplay(cursorPt.x, cursorPt.y) : null),
    [cursorPt, toDisplay]
  );

  const hoveredStoneMoveNumber = useMemo(() => {
    if (!hoverFromHoveringPointer || !cursorPt || isEditMode || scoringMode) return null;
    if (!board[cursorPt.y]?.[cursorPt.x]) return null;
    const placedAt = placementGrid[cursorPt.y]?.[cursorPt.x];
    return placedAt != null && placedAt > 0 ? placedAt : null;
  }, [board, cursorPt, hoverFromHoveringPointer, isEditMode, placementGrid, scoringMode]);

  /**
   * What that move cost, when we have already analyzed it. KaTrain shows a
   * played move's statistics on click; the same number is more useful sitting
   * in the tooltip that is already following the cursor.
   */
  const hoveredStonePointsLost = useMemo(() => {
    if (hoveredStoneMoveNumber === null) return null;
    let node: GameNode | null = currentNode;
    while (node && node.gameState.moveHistory.length > hoveredStoneMoveNumber) node = node.parent;
    if (!node || node.gameState.moveHistory.length !== hoveredStoneMoveNumber) return null;
    const lost = computeNodePointsLost(node);
    return typeof lost === 'number' && Number.isFinite(lost) ? lost : null;
  }, [currentNode, hoveredStoneMoveNumber]);

  useEffect(() => {
    if (!canHoverAnalysisMove && hoveredMove) onHoverMove(null);
  }, [canHoverAnalysisMove, hoveredMove, onHoverMove]);

  useEffect(() => {
    const canvas = gridCanvasRef.current;
    if (!canvas) return;
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const startX = originX;
    const startY = originY;
    const endX = originX + cellSize * (boardSize - 1);
    const endY = originY + cellSize * (boardSize - 1);
    ctx.lineWidth = 1;
    ctx.strokeStyle = lineColor;
    ctx.beginPath();
    for (let i = 0; i < boardSize; i++) {
      const x = originX + i * cellSize + 0.5;
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
      const y = originY + i * cellSize + 0.5;
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    ctx.fillStyle = lineColor;
    const r = cellSize * 0.1;
    for (const [hx, hy] of hoshiPoints) {
      const d = toDisplay(hx, hy);
      const cx = originX + d.x * cellSize;
      const cy = originY + d.y * cellSize;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [boardSize, cellSize, hoshiPoints, lineColor, originX, originY, setupOverlayCanvas, toDisplay]);

  useEffect(() => {
    const canvas = stonesCanvasRef.current;
    if (!canvas) return;
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const blackImages = stoneImagesRef.current.black;
    const whiteImages = stoneImagesRef.current.white;
    const stoneRadius = cellSize * STONE_SIZE;
    const stoneDiameter = 2 * stoneRadius;
    const fontSize = stoneDiameter * 0.9;

    // Everything a stone's geometry depends on is a property of its colour and
    // the cell size, not of where the stone sits. Reading it per stone meant
    // parsing the same handful of theme strings -- each one a trim, a regex and
    // a parseFloat -- 361 times a redraw, which profiled as the largest single
    // cost of navigating a move.
    const stoneStyleFor = (config: typeof boardTheme.stones.black) => {
      const diameter = stoneDiameter * parsePercent(config.size, 1);
      return {
        diameter,
        radius: diameter / 2,
        offsetX: parseEm(config.imageOffsetX, stoneDiameter),
        offsetY: parseEm(config.imageOffsetY, stoneDiameter),
        shadowColor: config.shadowColor && config.shadowColor !== 'transparent' ? config.shadowColor : null,
        shadowOffsetX: parseEm(config.shadowOffsetX, stoneDiameter),
        shadowOffsetY: parseEm(config.shadowOffsetY, stoneDiameter),
        shadowBlur: parseEm(config.shadowBlur, stoneDiameter),
        borderWidth: parseEm(config.borderWidth, stoneDiameter),
        borderColor: config.borderColor,
        fillStyle: config.backgroundColor ?? null,
      };
    };
    const blackStyle = stoneStyleFor(boardTheme.stones.black);
    const whiteStyle = stoneStyleFor(boardTheme.stones.white);
    const blackFill = blackStyle.fillStyle ?? rgba(STONE_COLORS.black);
    const whiteFill = whiteStyle.fillStyle ?? rgba(STONE_COLORS.white);
    const blackMarkStyle = rgba(STONE_COLORS.black);
    const whiteMarkStyle = rgba(STONE_COLORS.white);
    // The ownership mark's outline is the midpoint of the two stone colours, so
    // it is the same colour whichever side owns the point.
    const markOutlineStyle = rgba([
      (STONE_COLORS.black[0] + STONE_COLORS.white[0]) / 2,
      (STONE_COLORS.black[1] + STONE_COLORS.white[1]) / 2,
      (STONE_COLORS.black[2] + STONE_COLORS.white[2]) / 2,
      1,
    ]);
    const readsOwnership = scoringMode || showOwnership;

    if (settings.showMoveNumbers) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      setCanvasFont(
        ctx,
        `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`
      );
    }

    for (let y = 0; y < boardSize; y++) {
      for (let x = 0; x < boardSize; x++) {
        const cell = board[y]?.[x] ?? null;
        if (!cell) continue;
        const d = toDisplay(x, y);
        const cx = originX + d.x * cellSize;
        const cy = originY + d.y * cellSize;
        const style = cell === 'black' ? blackStyle : whiteStyle;
        const radius = style.radius;
        const fuzzy = fuzzyStoneOffset(boardSize, x, y, settings.fuzzyStonePlacement);
        const stoneCx = cx + fuzzy.dxFactor * stoneDiameter;
        const stoneCy = cy + fuzzy.dyFactor * stoneDiameter;
        const left = stoneCx - radius + style.offsetX;
        const top = stoneCy - radius + style.offsetY;

        const isDeadScoringStone = scoringMode && !!deadStones?.has(`${x},${y}`);
        const ownershipVal = readsOwnership && territory ? (territory[y]?.[x] ?? 0) : null;
        const ownershipAbs = ownershipVal !== null ? Math.min(1, Math.abs(ownershipVal)) : 0;
        const owner =
          ownershipVal !== null
            ? ownershipVal > 0
              ? 'black'
              : 'white'
            : null;
        const stoneAlpha =
          isDeadScoringStone
            ? 0.45
            : ownershipVal !== null && owner
            ? cell === owner
              ? STONE_MIN_ALPHA + (1 - STONE_MIN_ALPHA) * ownershipAbs
              : STONE_MIN_ALPHA
            : 1;
        const showMark = ownershipVal !== null && owner && cell !== owner && ownershipAbs > 0;

        ctx.globalAlpha = stoneAlpha;
        const moveNumber = moveNumbers?.[y]?.[x];
        const imageList = cell === 'black' ? blackImages : whiteImages;
        const variantIndex = imageList.length > 0
          ? Math.abs(((moveNumber ?? 0) + x * 7 + y * 13) % imageList.length)
          : 0;
        const img = imageList[variantIndex];
        ctx.save();
        if (style.shadowColor) {
          ctx.shadowColor = style.shadowColor;
          ctx.shadowOffsetX = style.shadowOffsetX;
          ctx.shadowOffsetY = style.shadowOffsetY;
          ctx.shadowBlur = style.shadowBlur;
        }
        if (img && img.complete && img.naturalWidth > 0) {
          ctx.drawImage(img, left, top, style.diameter, style.diameter);
        } else {
          ctx.beginPath();
          ctx.fillStyle = cell === 'black' ? blackFill : whiteFill;
          ctx.arc(stoneCx, stoneCy, radius, 0, Math.PI * 2);
          ctx.fill();
          if (style.borderWidth > 0 && style.borderColor) {
            ctx.lineWidth = style.borderWidth;
            ctx.strokeStyle = style.borderColor;
            ctx.stroke();
          }
        }
        ctx.restore();
        ctx.globalAlpha = 1;

        if (showMark) {
          const markSize = Math.max(0, MARK_SIZE * ownershipAbs * stoneDiameter);
          if (markSize > 0) {
            ctx.fillStyle = owner === 'black' ? blackMarkStyle : whiteMarkStyle;
            ctx.strokeStyle = markOutlineStyle;
            const markLeft = stoneCx - markSize / 2;
            const markTop = stoneCy - markSize / 2;
            ctx.fillRect(markLeft, markTop, markSize, markSize);
            ctx.strokeRect(markLeft, markTop, markSize, markSize);
          }
        }

        if (isDeadScoringStone) {
          const cross = stoneDiameter * 0.28;
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineWidth = Math.max(2, stoneDiameter * 0.075);
          ctx.strokeStyle = 'rgba(12, 18, 28, 0.62)';
          ctx.beginPath();
          ctx.moveTo(stoneCx - cross, stoneCy - cross);
          ctx.lineTo(stoneCx + cross, stoneCy + cross);
          ctx.moveTo(stoneCx + cross, stoneCy - cross);
          ctx.lineTo(stoneCx - cross, stoneCy + cross);
          ctx.stroke();
          ctx.lineWidth = Math.max(2, stoneDiameter * 0.052);
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.96)';
          ctx.beginPath();
          ctx.moveTo(stoneCx - cross, stoneCy - cross);
          ctx.lineTo(stoneCx + cross, stoneCy + cross);
          ctx.moveTo(stoneCx + cross, stoneCy - cross);
          ctx.lineTo(stoneCx - cross, stoneCy + cross);
          ctx.stroke();
          ctx.restore();
        }

        if (settings.showMoveNumbers && moveNumber != null) {
          ctx.fillStyle = 'rgba(217,173,102,0.8)';
          ctx.fillText(String(moveNumber), stoneCx, stoneCy);
        }
      }
    }
  }, [
    board,
    boardSize,
    boardTheme,
    cellSize,
    deadStones,
    moveNumbers,
    originX,
    originY,
    scoringMode,
    showOwnership,
    settings.analysisShowOwnership,
    settings.fuzzyStonePlacement,
    settings.showMoveNumbers,
    setupOverlayCanvas,
    stoneTextureVersion,
    territory,
    toDisplay,
  ]);

  useEffect(() => {
    const canvas = markupCanvasRef.current;
    if (!canvas) return;
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const props = currentNode.properties ?? {};
    const fontFamily =
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
    const radius = cellSize * 0.27;
    const lineWidth = Math.max(2, cellSize * 0.045);

    const pointFromCoord = (coord: string): { x: number; y: number; cx: number; cy: number; stone: 'black' | 'white' | null } | null => {
      const { x, y } = sgfCoordToXy(coord);
      if (x < 0 || y < 0 || x >= boardSize || y >= boardSize) return null;
      const d = toDisplay(x, y);
      return {
        x,
        y,
        cx: originX + d.x * cellSize,
        cy: originY + d.y * cellSize,
        stone: board[y]?.[x] ?? null,
      };
    };

    const colorsForStone = (stone: 'black' | 'white' | null) => {
      if (stone === 'black') {
        return {
          main: 'rgba(255,255,255,0.94)',
          halo: 'rgba(0,0,0,0.45)',
          fill: 'rgba(12,18,28,0.36)',
        };
      }
      return {
        main: 'rgba(20,28,40,0.94)',
        halo: 'rgba(255,255,255,0.72)',
        fill: stone === 'white' ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.64)',
      };
    };

    const strokeWithHalo = (draw: () => void, colors: ReturnType<typeof colorsForStone>) => {
      ctx.lineWidth = lineWidth + 2;
      ctx.strokeStyle = colors.halo;
      draw();
      ctx.stroke();
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = colors.main;
      draw();
      ctx.stroke();
    };

    const drawTriangle = (coord: string) => {
      const pt = pointFromCoord(coord);
      if (!pt) return;
      const colors = colorsForStone(pt.stone);
      const draw = () => {
        ctx.beginPath();
        ctx.moveTo(pt.cx, pt.cy - radius);
        ctx.lineTo(pt.cx + radius * 0.9, pt.cy + radius * 0.58);
        ctx.lineTo(pt.cx - radius * 0.9, pt.cy + radius * 0.58);
        ctx.closePath();
      };
      strokeWithHalo(draw, colors);
    };

    const drawSquare = (coord: string) => {
      const pt = pointFromCoord(coord);
      if (!pt) return;
      const colors = colorsForStone(pt.stone);
      const size = radius * 1.6;
      strokeWithHalo(() => {
        ctx.beginPath();
        ctx.rect(pt.cx - size / 2, pt.cy - size / 2, size, size);
      }, colors);
    };

    const drawCircle = (coord: string) => {
      const pt = pointFromCoord(coord);
      if (!pt) return;
      const colors = colorsForStone(pt.stone);
      strokeWithHalo(() => {
        ctx.beginPath();
        ctx.arc(pt.cx, pt.cy, radius * 0.86, 0, Math.PI * 2);
      }, colors);
    };

    const drawCross = (coord: string) => {
      const pt = pointFromCoord(coord);
      if (!pt) return;
      const colors = colorsForStone(pt.stone);
      strokeWithHalo(() => {
        ctx.beginPath();
        ctx.moveTo(pt.cx - radius * 0.78, pt.cy - radius * 0.78);
        ctx.lineTo(pt.cx + radius * 0.78, pt.cy + radius * 0.78);
        ctx.moveTo(pt.cx + radius * 0.78, pt.cy - radius * 0.78);
        ctx.lineTo(pt.cx - radius * 0.78, pt.cy + radius * 0.78);
      }, colors);
    };

    const drawLabel = (value: string) => {
      const sep = value.indexOf(':');
      if (sep < 0) return;
      const coord = value.slice(0, sep);
      const label = value.slice(sep + 1).trim();
      if (!label) return;
      const pt = pointFromCoord(coord);
      if (!pt) return;
      const colors = colorsForStone(pt.stone);
      const bgRadius = Math.max(radius * 0.98, cellSize * 0.18);
      ctx.beginPath();
      ctx.arc(pt.cx, pt.cy, bgRadius, 0, Math.PI * 2);
      ctx.fillStyle = colors.fill;
      ctx.fill();
      ctx.lineWidth = Math.max(1, lineWidth * 0.5);
      ctx.strokeStyle = colors.halo;
      ctx.stroke();

      const fontSize = Math.max(10, Math.min(cellSize * 0.42, label.length > 2 ? (cellSize * 0.86) / label.length : cellSize * 0.42));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      setCanvasFont(ctx, `800 ${fontSize}px ${fontFamily}`);
      ctx.lineWidth = Math.max(2, fontSize * 0.16);
      ctx.strokeStyle = colors.halo;
      ctx.strokeText(label, pt.cx, pt.cy + fontSize * 0.02);
      ctx.fillStyle = colors.main;
      ctx.fillText(label, pt.cx, pt.cy + fontSize * 0.02);
    };

    const forEachPoint = (coord: string, draw: (coord: string) => void) => {
      if (!coord.includes(':')) {
        draw(coord);
        return;
      }
      for (const point of expandSgfPointList(coord, boardSize)) {
        draw(`${String.fromCharCode(97 + point.x)}${String.fromCharCode(97 + point.y)}`);
      }
    };

    const drawSegment = (value: string, withArrow: boolean) => {
      const sep = value.indexOf(':');
      if (sep < 0) return;
      const a = pointFromCoord(value.slice(0, sep));
      const b = pointFromCoord(value.slice(sep + 1));
      if (!a || !b) return;
      const colors = colorsForStone(null);
      ctx.lineCap = 'round';
      strokeWithHalo(() => {
        ctx.beginPath();
        ctx.moveTo(a.cx, a.cy);
        ctx.lineTo(b.cx, b.cy);
      }, colors);
      if (withArrow) {
        const angle = Math.atan2(b.cy - a.cy, b.cx - a.cx);
        const head = Math.max(cellSize * 0.3, radius);
        const spread = Math.PI / 7;
        strokeWithHalo(() => {
          ctx.beginPath();
          ctx.moveTo(b.cx, b.cy);
          ctx.lineTo(b.cx - head * Math.cos(angle - spread), b.cy - head * Math.sin(angle - spread));
          ctx.moveTo(b.cx, b.cy);
          ctx.lineTo(b.cx - head * Math.cos(angle + spread), b.cy - head * Math.sin(angle + spread));
        }, colors);
      }
      ctx.lineCap = 'butt';
    };

    for (const coord of props.TR ?? []) forEachPoint(coord, drawTriangle);
    for (const coord of props.SQ ?? []) forEachPoint(coord, drawSquare);
    for (const coord of props.CR ?? []) forEachPoint(coord, drawCircle);
    for (const coord of props.MA ?? []) forEachPoint(coord, drawCross);
    for (const value of props.AR ?? []) drawSegment(value, true);
    for (const value of props.LN ?? []) drawSegment(value, false);
    for (const label of props.LB ?? []) drawLabel(label);

    // Freehand pen/highlighter strokes (committed + the one being drawn).
    const drawFreehand = (drawing: BoardDrawing) => {
      if (drawing.points.length < 2) return;
      const trace = () => {
        ctx.beginPath();
        drawing.points.forEach((p, i) => {
          const d = toDisplay(p.x, p.y);
          const px = originX + d.x * cellSize;
          const py = originY + d.y * cellSize;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
      };
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (drawing.kind === 'highlight') {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.38)';
        ctx.lineWidth = Math.max(8, cellSize * 0.6);
        trace();
        ctx.stroke();
      } else {
        // Classic red teaching pen with a light halo so it reads on black stones.
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = Math.max(3.5, cellSize * 0.11);
        trace();
        ctx.stroke();
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.95)';
        ctx.lineWidth = Math.max(2, cellSize * 0.07);
        trace();
        ctx.stroke();
      }
      ctx.restore();
    };
    for (const drawing of currentNode.drawings ?? []) drawFreehand(drawing);
    if (liveStroke) drawFreehand(liveStroke);

    // Region-inspection rectangle (while dragging and for the last readout).
    const activeRegion = regionDrag ? normalizeRegionRect(regionDrag.start, regionDrag.end) : regionResult?.rect ?? null;
    if (activeRegion && isRegionTool) {
      const a = toDisplay(activeRegion.xMin, activeRegion.yMin);
      const b = toDisplay(activeRegion.xMax, activeRegion.yMax);
      const left = originX + Math.min(a.x, b.x) * cellSize - cellSize * 0.45;
      const top = originY + Math.min(a.y, b.y) * cellSize - cellSize * 0.45;
      const width = Math.abs(a.x - b.x) * cellSize + cellSize * 0.9;
      const height = Math.abs(a.y - b.y) * cellSize + cellSize * 0.9;
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.10)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
      ctx.lineWidth = Math.max(1.5, cellSize * 0.05);
      ctx.fillRect(left, top, width, height);
      ctx.strokeRect(left, top, width, height);
      ctx.restore();
    }

    // Pending start of a two-click arrow/line placement.
    if (pendingSegment && isSegmentTool) {
      const d = toDisplay(pendingSegment.x, pendingSegment.y);
      const cx = originX + d.x * cellSize;
      const cy = originY + d.y * cellSize;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(4, radius * 0.55), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56,189,248,0.9)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.stroke();
    }
  }, [
    board,
    boardSize,
    cellSize,
    currentNode,
    originX,
    originY,
    setupOverlayCanvas,
    toDisplay,
    treeVersion,
    pendingSegment,
    isSegmentTool,
    liveStroke,
    regionDrag,
    regionResult,
    isRegionTool,
  ]);

  useEffect(() => {
    const canvas = ghostCanvasRef.current;
    if (!canvas) return;
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;
    if (isSelectingRegionOfInterest) return;
    if (scoringMode) return;

    const blackImages = stoneImagesRef.current.black;
    const whiteImages = stoneImagesRef.current.white;
    const stoneRadius = cellSize * STONE_SIZE;
    const stoneDiameter = 2 * stoneRadius;

    const drawGhost = (x: number, y: number, player: typeof currentPlayer, alpha = 0.6) => {
      const d = toDisplay(x, y);
      const stoneConfig = player === 'black' ? boardTheme.stones.black : boardTheme.stones.white;
      const scale = parsePercent(stoneConfig.size, 1);
      const diameter = stoneDiameter * scale;
      const radius = diameter / 2;
      const offsetX = parseEm(stoneConfig.imageOffsetX, stoneDiameter);
      const offsetY = parseEm(stoneConfig.imageOffsetY, stoneDiameter);
      const left = originX + d.x * cellSize - radius + offsetX;
      const top = originY + d.y * cellSize - radius + offsetY;
      ctx.save();
      ctx.globalAlpha = alpha;
      const imageList = player === 'black' ? blackImages : whiteImages;
      const img = imageList[0];
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, left, top, diameter, diameter);
      } else {
        ctx.beginPath();
        ctx.fillStyle = rgba(player === 'black' ? STONE_COLORS.black : STONE_COLORS.white);
        ctx.arc(left + radius, top + radius, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const drawEditPreview = (x: number, y: number) => {
      const d = toDisplay(x, y);
      const cx = originX + d.x * cellSize;
      const cy = originY + d.y * cellSize;
      const r = Math.max(8, cellSize * 0.25);
      const accent = 'rgba(34,197,94,0.92)';
      const halo = 'rgba(0,0,0,0.45)';
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, cellSize * 0.045);
      ctx.strokeStyle = halo;
      ctx.fillStyle = 'rgba(34,197,94,0.18)';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.28, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = accent;
      if (editTool === 'setup-erase' || editTool === 'marker-erase') {
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.08, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.75, cy - r * 0.75);
        ctx.lineTo(cx + r * 0.75, cy + r * 0.75);
        ctx.moveTo(cx + r * 0.75, cy - r * 0.75);
        ctx.lineTo(cx - r * 0.75, cy + r * 0.75);
        ctx.stroke();
      } else if (editTool === 'marker-triangle') {
        ctx.beginPath();
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx + r * 0.88, cy + r * 0.58);
        ctx.lineTo(cx - r * 0.88, cy + r * 0.58);
        ctx.closePath();
        ctx.stroke();
      } else if (editTool === 'marker-square') {
        ctx.strokeRect(cx - r * 0.75, cy - r * 0.75, r * 1.5, r * 1.5);
      } else if (editTool === 'marker-circle') {
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
        ctx.stroke();
      } else if (editTool === 'marker-cross') {
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.75, cy - r * 0.75);
        ctx.lineTo(cx + r * 0.75, cy + r * 0.75);
        ctx.moveTo(cx + r * 0.75, cy - r * 0.75);
        ctx.lineTo(cx - r * 0.75, cy + r * 0.75);
        ctx.stroke();
      } else if (editTool === 'label-alpha' || editTool === 'label-number') {
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.04, 0, Math.PI * 2);
        ctx.stroke();
        setCanvasFont(ctx, `800 ${Math.max(10, cellSize * 0.34)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = accent;
        ctx.fillText(editTool === 'label-alpha' ? 'A' : '1', cx, cy + 1);
      }
      ctx.restore();
    };

    if (isEditMode) {
      if (editSetupPlayer && cursorPt) {
        const existing = board[cursorPt.y]?.[cursorPt.x] ?? null;
        drawGhost(cursorPt.x, cursorPt.y, editSetupPlayer, existing === editSetupPlayer ? 0.25 : 0.68);
      } else if (cursorPt) {
        drawEditPreview(cursorPt.x, cursorPt.y);
      }
      return;
    }

    if (pendingTap && pendingTap.player === currentPlayer && !board[pendingTap.y]?.[pendingTap.x]) {
      drawGhost(pendingTap.x, pendingTap.y, pendingTap.player, 0.72);
    }

    if (cursorPt && !board[cursorPt.y]?.[cursorPt.x]) {
      const isPendingPoint = pendingTap && pendingTap.x === cursorPt.x && pendingTap.y === cursorPt.y;
      if (
        !isPendingPoint &&
        isValidMove(board, cursorPt.x, cursorPt.y, currentPlayer, koReferenceBoard(currentNode), {
          multiStoneSuicideLegal: isSuicideLegal(settings.gameRules),
        })
      ) {
        drawGhost(cursorPt.x, cursorPt.y, currentPlayer, 0.6);
      }
    }

    if (pvOverlayEnabled && hoveredMove && (!hoveredMove.pv || hoveredMove.pv.length === 0)) {
      if (hoveredMove.x >= 0 && hoveredMove.y >= 0) {
        drawGhost(hoveredMove.x, hoveredMove.y, currentPlayer, 0.6);
      }
    }

    if (settings.showNextMovePreview && !boardWithholdsAnswer) {
      const nextMove = getActiveChild(currentNode, activeBranchChildIds)?.move;
      if (nextMove && nextMove.x >= 0 && nextMove.y >= 0 && !board[nextMove.y]?.[nextMove.x]) {
        drawGhost(nextMove.x, nextMove.y, nextMove.player, 0.35);
      }
    }
  }, [
    boardWithholdsAnswer,
    board,
    cellSize,
    cursorPt,
    currentPlayer,
    editTool,
    editSetupPlayer,
    isEditMode,
    hoveredMove,
    isAnalysisMode,
    isSelectingRegionOfInterest,
    originX,
    originY,
    pendingTap,
    pvOverlayEnabled,
    setupOverlayCanvas,
    stoneTextureVersion,
    toDisplay,
    boardTheme,
    currentNode,
    activeBranchChildIds,
    settings.gameRules,
    settings.showNextMovePreview,
    scoringMode,
  ]);

  useEffect(() => {
    const canvas = lastMoveCanvasRef.current;
    if (!canvas) return;
    const cell = lastMove && lastMove.x >= 0 && lastMove.y >= 0 ? board[lastMove.y]?.[lastMove.x] : null;
    if (!lastMove || !cell) {
      releaseOverlayCanvas(canvas);
      return;
    }
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const d = toDisplay(lastMove.x, lastMove.y);
    const stoneDiameter = 2 * (cellSize * STONE_SIZE);
    const innerDiameter = stoneDiameter * 0.8;
    const left = originX + d.x * cellSize - innerDiameter / 2;
    const top = originY + d.y * cellSize - innerDiameter / 2;
    const color = cell === 'black' ? rgba(STONE_COLORS.white) : rgba(STONE_COLORS.black);
    const innerImg = stoneImagesRef.current.inner;

    if (innerImg && innerImg.complete && innerImg.naturalWidth > 0) {
      ctx.drawImage(innerImg, left, top, innerDiameter, innerDiameter);
      ctx.save();
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = color;
      ctx.fillRect(left, top, innerDiameter, innerDiameter);
      ctx.restore();
    } else {
      const r = innerDiameter / 2;
      ctx.beginPath();
      ctx.arc(left + r, top + r, r, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, cellSize * 0.04);
      ctx.stroke();
    }

    // Standout-move halo: the last move matched the engine's top choice.
    const bestCandidate = currentNode.parent?.analysis?.moves?.find((m) => m.order === 0);
    if (bestCandidate && bestCandidate.x === lastMove.x && bestCandidate.y === lastMove.y) {
      const haloRadius = stoneDiameter / 2 + Math.max(1, cellSize * 0.02);
      ctx.beginPath();
      ctx.arc(originX + d.x * cellSize, originY + d.y * cellSize, haloRadius, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(TOP_MOVE_BORDER_COLOR);
      ctx.lineWidth = Math.max(1.5, cellSize * 0.05);
      ctx.stroke();
    }
  }, [board, cellSize, currentNode, lastMove, originX, originY, setupOverlayCanvas, stoneTextureVersion, toDisplay, releaseOverlayCanvas]);

  useEffect(() => {
    const canvas = ringsCanvasRef.current;
    if (!canvas) return;
    if (!hasAnalysisOverlay || !settings.analysisShowChildren || childMoveRings.length === 0) {
      releaseOverlayCanvas(canvas);
      return;
    }
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const strokeWidth = Math.max(1, cellSize * 0.04);
    const ringRadius = Math.max(0, cellSize * STONE_SIZE - strokeWidth);
    if (ringRadius <= 0) return;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';

    for (const m of childMoveRings) {
      const d = toDisplay(m.x, m.y);
      const cx = originX + d.x * cellSize;
      const cy = originY + d.y * cellSize;
      const isBest = !!bestHintMoveCoords && bestHintMoveCoords.x === m.x && bestHintMoveCoords.y === m.y;
      const showContrast = !isBest;
      const dashDeg = showContrast ? 18 : 10;
      const circumference = 2 * Math.PI * ringRadius;
      const dash = (circumference * dashDeg) / 360;
      const gap = (circumference * (30 - dashDeg)) / 360;
      const stoneCol = rgba(m.player === 'black' ? STONE_COLORS.black : STONE_COLORS.white);
      const contrastCol = rgba(NEXT_MOVE_DASH_CONTRAST_COLORS[m.player]);

      if (showContrast) {
        ctx.setLineDash([]);
        ctx.strokeStyle = contrastCol;
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.setLineDash([dash, gap]);
      ctx.strokeStyle = stoneCol;
      ctx.beginPath();
      ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }, [
    releaseOverlayCanvas,
    bestHintMoveCoords,
    cellSize,
    childMoveRings,
    hasAnalysisOverlay,
    originX,
    originY,
    settings.analysisShowChildren,
    setupOverlayCanvas,
    toDisplay,
  ]);

  const childMoveCoords = useMemo(() => {
    void treeVersion;
    const set = new Set<string>();
    for (const c of currentNode.children) {
      const m = c.move;
      if (!m || m.x < 0 || m.y < 0) continue;
      set.add(`${m.x},${m.y}`);
    }
    return set;
  }, [currentNode, treeVersion]);

  const eventToInternal = (
    e: { clientX: number; clientY: number; currentTarget: HTMLDivElement }
  ): { x: number; y: number } | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Use Math.round to find the nearest intersection
    const displayCol = Math.round((x - originX) / cellSize);
    const displayRow = Math.round((y - originY) / cellSize);

    if (displayCol >= 0 && displayCol < boardSize && displayRow >= 0 && displayRow < boardSize) {
      const { x: col, y: row } = toInternal(displayCol, displayRow);
      if (col < 0 || col >= boardSize || row < 0 || row >= boardSize) return null;
      return { x: col, y: row };
    }
    return null;
  };

  // Like eventToInternal but keeps fractional positions (freehand drawing);
  // toInternal is a pure linear map so it works with floats.
  const eventToInternalFloat = (
    e: { clientX: number; clientY: number; currentTarget: HTMLDivElement }
  ): { x: number; y: number } | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    const displayX = (e.clientX - rect.left - originX) / cellSize;
    const displayY = (e.clientY - rect.top - originY) / cellSize;
    if (displayX < -0.5 || displayY < -0.5 || displayX > boardSize - 0.5 || displayY > boardSize - 0.5) return null;
    return toInternal(displayX, displayY);
  };

  const samePoint = (
    a: { x: number; y: number } | null,
    b: { x: number; y: number } | null
  ): boolean => (a?.x === b?.x && a?.y === b?.y);
  const editDragKey = (pt: { x: number; y: number }): string => `${pt.x},${pt.y}`;

  const tryPlayPoint = useCallback(
    (pt: { x: number; y: number }): boolean => {
      // KaTrain minimal_time_use enforcement in byo-yomi (Play mode only).
      const isAiTurn = isAiPlaying && aiColor === currentPlayer;
      const { timerPaused: isTimerPaused, timerMainTimeUsedSeconds } = useGameStore.getState();
      if (uiMode === 'play' && !isAiTurn && !isTimerPaused && currentNode.children.length === 0) {
        const mainSeconds = Math.max(0, Math.floor((settings.timerMainTimeMinutes ?? 0) * 60));
        const mainRemaining = mainSeconds - Math.max(0, timerMainTimeUsedSeconds ?? 0);
        const minUse = Math.max(0, Math.floor(settings.timerMinimalUseSeconds ?? 0));
        const used = Math.max(0, currentNode.timeUsedSeconds ?? 0);
        if (minUse > 0 && mainRemaining <= 0 && used < minUse) {
          toast(t.plural('toast.minThink', minUse, { count: minUse }), 'info');
          clearPendingTap();
          return false;
        }
      }

      const beforeNodeId = useGameStore.getState().currentNode.id;
      playMove(pt.x, pt.y);
      const didMove = useGameStore.getState().currentNode.id !== beforeNodeId;
      if (didMove && settings.hapticFeedback) playStoneHaptic();
      clearPendingTap();
      return didMove;
    },
    [
      aiColor,
      clearPendingTap,
      currentNode.children.length,
      currentNode.timeUsedSeconds,
      currentPlayer,
      isAiPlaying,
      playMove,
      settings.hapticFeedback,
      settings.timerMainTimeMinutes,
      settings.timerMinimalUseSeconds,
      t,
      toast,
      uiMode,
    ]
  );

  const activateKeyboardCursor = useCallback(() => {
    setIsKeyboardCursorActive(true);
    setCursorPt((prev) => {
      const next = getInitialBoardKeyboardCursor(prev, boardSize);
      return samePoint(prev, next) ? prev : next;
    });
  }, [boardSize]);

  const handleBoardFocus = () => {
    // Focus also arrives from code, as when a dialog closes. After a touch or a
    // click that is no one steering by keyboard, and the cursor ring it drew
    // mid-board read as the answer to a review's question.
    if (boardPointerFocusRef.current || lastInputWasPointer()) {
      boardPointerFocusRef.current = true;
      setIsKeyboardCursorActive(false);
      return;
    }
    activateKeyboardCursor();
  };

  const handleBoardBlur = () => {
    boardPointerFocusRef.current = false;
    setIsKeyboardCursorActive(false);
  };

  /**
   * A drill or an armed punish quiz takes the point as its answer, and the
   * point is not played. True when one did. Shared by click, tap and Enter:
   * held in the click handler alone, a tap on a phone -- whose touchend
   * cancels the click -- played the guess as a move while the drill went on
   * asking.
   */
  const answerQuizAt = (pt: { x: number; y: number }): boolean => {
    // A drill comes before the punish quiz because it is something the player
    // deliberately started, and before playing a move because answering must
    // not add the guess to the game tree.
    if (drillAsking) {
      if (!board[pt.y]?.[pt.x]) answerMistakeDrill(pt.x, pt.y); // an occupied point is not an answer
      return true;
    }
    if (guidedAsking) {
      if (!board[pt.y]?.[pt.x]) answerGuidedReview(pt.x, pt.y);
      return true;
    }
    if (punishQuiz?.phase === 'armed') {
      if (board[pt.y]?.[pt.x]) return true; // occupied points are not a legal guess
      const verdict = gradePunishGuess(currentNode, pt);
      if (verdict) {
        setPunishQuizResponse({ nodeId: currentNode.id, phase: 'result', verdict });
      } else {
        dismissPunishQuiz();
      }
      return true;
    }
    return false;
  };

  const handleBoardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // Read before anything clears it: this is the only record of whether the
    // board was reached by Tab or by a click, and the two want opposite things
    // from the arrow keys.
    const pointerFocused = boardPointerFocusRef.current;

    const movement: Record<string, [number, number] | undefined> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    const delta = movement[event.key];
    const cursorOwnsKey = boardKeyboardCursorHandlesKey(event.key, {
      active: isKeyboardCursorActive,
      pointerFocused,
    });
    if (delta) {
      // Left for the app's move navigation when the board was only clicked.
      if (!cursorOwnsKey) return;
      boardPointerFocusRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopPropagation();
      clearPendingTap();
      setIsKeyboardCursorActive(true);
      setCursorPt((prev) => stepBoardKeyboardCursorOnScreen(prev, boardSize, delta[0], delta[1], toDisplay, toInternal));
      return;
    }

    if (event.key === 'Escape') {
      if (regionResult || punishQuiz) {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopPropagation();
        setRegionResultRaw(null);
        if (punishQuiz) dismissPunishQuiz();
        return;
      }
      if (!isKeyboardCursorActive && !cursorPt) return;
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopPropagation();
      clearPendingTap();
      setIsKeyboardCursorActive(false);
      setCursorPt(null);
      return;
    }

    if (event.key !== 'Enter' && event.key !== ' ') return;
    // Same rule: Enter is the global "AI move" shortcut when the cursor is off.
    if (!cursorOwnsKey) return;
    // A region is chosen by dragging, as clicks and taps already respect;
    // Enter played a stone with the selection still armed.
    if (isSelectingRegionOfInterest) return;
    boardPointerFocusRef.current = false;
    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopPropagation();
    clearPendingTap();
    const pt = getInitialBoardKeyboardCursor(cursorPt, boardSize);
    setIsKeyboardCursorActive(true);
    setCursorPt(pt);

    if (scoringMode) {
      if (board[pt.y]?.[pt.x]) onToggleDeadStone?.(pt.x, pt.y);
      return;
    }
    if (isEditMode) {
      applyEditTool(pt.x, pt.y);
      return;
    }
    if (answerQuizAt(pt)) return;
    tryPlayPoint(pt);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      cancelTouchGesture(true);
      return;
    }
    if (scoringMode || isEditMode || isSelectingRegionOfInterest) {
      swipeStartRef.current = null;
      return;
    }
    const touch = e.touches.item(0);
    if (!touch) return;
    swipeStartRef.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, time: Date.now() };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) cancelTouchGesture(true);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length > 0) {
      cancelTouchGesture(true);
      return;
    }
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;

    let endX: number | null = null;
    let endY: number | null = null;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const candidate = e.changedTouches.item(i);
      if (candidate?.identifier === start.id) {
        endX = candidate.clientX;
        endY = candidate.clientY;
        break;
      }
    }
    if (endX == null || endY == null) {
      const fallback = e.changedTouches.item(0);
      if (!fallback) return;
      endX = fallback.clientX;
      endY = fallback.clientY;
    }

    const action = getHorizontalSwipeNavigationAction({
      startX: start.x,
      startY: start.y,
      endX,
      endY,
      startTimeMs: start.time,
      endTimeMs: Date.now(),
      isEditMode,
      isSelectingRegionOfInterest,
    });
    if (action) {
      e.preventDefault();
      e.stopPropagation();
      suppressNextClickRef.current = true;
      clearPendingTap();
      const beforeNodeId = useGameStore.getState().currentNode.id;
      if (action === 'next') {
        if (refuseNavigationWhileInserting()) return;
        navigateForward();
      } else navigateBack();
      const didNavigate = useGameStore.getState().currentNode.id !== beforeNodeId;
      if (didNavigate && settings.hapticFeedback) playNavigationHaptic();
      return;
    }

    if (uiMode !== 'play' || scoringMode || isEditMode || isSelectingRegionOfInterest) return;

    const tapDistance = Math.hypot(endX - start.x, endY - start.y);
    e.preventDefault();
    e.stopPropagation();
    suppressNextClickRef.current = true;

    if (tapDistance > Math.max(10, cellSize * 0.35)) {
      clearPendingTap();
      return;
    }

    const pt = eventToInternal({ clientX: endX, clientY: endY, currentTarget: e.currentTarget });
    if (pt && answerQuizAt(pt)) {
      clearPendingTap();
      return;
    }
    if (!pt || board[pt.y]?.[pt.x]) {
      clearPendingTap();
      return;
    }

    const confirmAction = getTapConfirmAction(pendingTap, pt, currentPlayer, currentNode.id);
    if (confirmAction.type === 'commit') {
      tryPlayPoint(pt);
      return;
    }

    // The pending stone is the ghost. A cursor left here as well kept a second
    // ghost on the board after the first was gone.
    setCursorPt(null);
    setPendingTap(confirmAction.pending);
    if (claimTapConfirmHint(getLocalStorage())) setTapHintFor(confirmAction.pending);
  };

  const handleTouchCancel = () => {
    cancelTouchGesture(true);
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (isSelectingRegionOfInterest) return;
    const pt = eventToInternal(e);
    if (!pt) return;

    // Cmd/Alt-click a stone to jump to the move that placed it. The placement
    // grid numbers real moves only, so resolve the node by played-move count —
    // step-based navigation would misjump when setup stones precede the move.
    if ((e.metaKey || e.altKey) && !isEditMode && !scoringMode) {
      const placedAt = placementGrid[pt.y]?.[pt.x];
      if (placedAt != null && placedAt > 0) {
        const target = findCurrentLineNodeByPlayedMoves(currentNode, placedAt, activeBranchChildIds);
        if (target && target.id !== currentNode.id) jumpToNode(target);
        return;
      }
    }

    if (scoringMode) {
      if (board[pt.y]?.[pt.x]) onToggleDeadStone?.(pt.x, pt.y);
      return;
    }

    if (isEditMode) {
      // Segment, freehand, and region tools are handled on pointer events.
      if (isSegmentTool || isDrawTool || isRegionTool) return;
      applyEditTool(pt.x, pt.y);
      return;
    }

    if (answerQuizAt(pt)) return;
    tryPlayPoint(pt);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const pt = eventToInternal(e);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    suppressNextClickRef.current = true;
    if (scoringMode || isSelectingRegionOfInterest) return;
    toggleBoardPointMarkup(pt.x, pt.y);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Every press starts clean. The flag is for the click a gesture itself
    // synthesises, but a right-click or a cancelled touchend set it with no
    // click to follow, and it swallowed the next real one: a right-click mark,
    // then a left click that placed no stone.
    suppressNextClickRef.current = false;
    if (e.button === 1 && onPvCommit && hoveredMove?.pv?.length) {
      // Suppress browser autoscroll before auxclick keeps the continuation.
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    boardPointerFocusRef.current = true;
    setIsKeyboardCursorActive(false);

    if (isEditMode && !scoringMode && !isSelectingRegionOfInterest) {
      // Freehand pen/highlighter: capture the pointer and record the stroke.
      if (isDrawTool) {
        const start = eventToInternalFloat(e);
        if (!start) return;
        e.preventDefault();
        e.stopPropagation();
        suppressNextClickRef.current = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore browsers that do not keep capture for this pointer.
        }
        const drawing: BoardDrawing = { kind: editTool === 'draw-pen' ? 'pen' : 'highlight', points: [start] };
        drawStrokeRef.current = { pointerId: e.pointerId, drawing };
        setLiveStroke({ kind: drawing.kind, points: [...drawing.points] });
        return;
      }
      // Region inspection tools: drag a rectangle, result computed on release.
      if (isRegionTool) {
        const start = eventToInternal(e);
        if (!start) return;
        e.preventDefault();
        e.stopPropagation();
        suppressNextClickRef.current = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore.
        }
        regionDragRef.current = { pointerId: e.pointerId, start, end: start };
        setRegionResultRaw(null);
        setRegionDrag({ start, end: start });
        return;
      }
      const pt = eventToInternal(e);
      if (!pt) return;
      // Arrow/line tools are two-click: first press sets the start, second commits.
      if (isSegmentTool) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClickRef.current = true;
        if (!pendingSegment) {
          setPendingSegmentRaw({ ...pt, tool: editTool });
        } else {
          if (pendingSegment.x !== pt.x || pendingSegment.y !== pt.y) {
            addSegmentMarkup(editTool === 'markup-arrow' ? 'AR' : 'LN', pendingSegment.x, pendingSegment.y, pt.x, pt.y);
          }
          setPendingSegmentRaw(null);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      suppressNextClickRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore browsers that do not keep capture for this pointer.
      }
      setCursorPt(pt);
      editDragRef.current = { pointerId: e.pointerId, painted: new Set([editDragKey(pt)]) };
      applyEditTool(pt.x, pt.y);
      return;
    }

    if (!isSelectingRegionOfInterest) return;
    const pt = eventToInternal(e);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setRoiDrag({ start: pt, end: pt });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // A pen hovers the way a mouse does — an Apple Pencil or a Surface pen
    // reports a position without contact — so it gets the same feedback. Only
    // touch is excluded, where a "hover" is really a press and the readout
    // would sit under the finger making it.
    setHoverFromHoveringPointer(e.pointerType !== 'touch');
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const displayCol = Math.round((localX - originX) / cellSize);
    const displayRow = Math.round((localY - originY) / cellSize);
    let pt: { x: number; y: number } | null = null;
    if (displayCol >= 0 && displayCol < boardSize && displayRow >= 0 && displayRow < boardSize) {
      const internal = toInternal(displayCol, displayRow);
      if (internal.x >= 0 && internal.x < boardSize && internal.y >= 0 && internal.y < boardSize) {
        pt = internal;
      }
    }
    setCursorPt((prev) => (samePoint(prev, pt) ? prev : pt));
    const activeStroke = gestureForPointer(drawStrokeRef.current, e.pointerId);
    if (activeStroke) {
      const floatPt = eventToInternalFloat(e);
      if (floatPt && appendStrokePoint(activeStroke.drawing.points, floatPt)) {
        setLiveStroke({ kind: activeStroke.drawing.kind, points: [...activeStroke.drawing.points] });
      }
      if (hoveredMove) onHoverMove(null);
      return;
    }
    const activeRegionDrag = gestureForPointer(regionDragRef.current, e.pointerId);
    if (activeRegionDrag) {
      if (pt && !samePoint(activeRegionDrag.end, pt)) {
        activeRegionDrag.end = pt;
        setRegionDrag({ start: activeRegionDrag.start, end: pt });
      }
      if (hoveredMove) onHoverMove(null);
      return;
    }
    if (scoringMode) {
      if (hoveredMove) onHoverMove(null);
      return;
    }
    const activeEditDrag = gestureForPointer(editDragRef.current, e.pointerId);
    if (activeEditDrag && isEditMode && !isSelectingRegionOfInterest) {
      if (pt) {
        const key = editDragKey(pt);
        if (!activeEditDrag.painted.has(key)) {
          activeEditDrag.painted.add(key);
          applyEditTool(pt.x, pt.y, { paintOnly: true });
        }
      }
      if (hoveredMove) onHoverMove(null);
      return;
    }
    if (!isSelectingRegionOfInterest) {
      if (canHoverAnalysisMove && hoverMoveMap && pt) {
        const move = hoverMoveMap.get(`${pt.x},${pt.y}`) ?? null;
        if (move) {
          const isBest = move.order === 0;
          const lowVisitsThreshold = Math.max(1, settings.trainerLowVisits);
          const uncertain =
            shouldShowHints && move.visits < lowVisitsThreshold && !isBest && !childMoveCoords.has(`${move.x},${move.y}`);
          const policyPrior = visibleAnalysis?.policy?.[move.y * boardSize + move.x] ?? move.prior ?? 0;
          const policyScale = policyPrior > 0.01 * 0.01 ? 0.95 : 0.5;
          const scale = shouldShowHints
            ? (isBest ? HINT_SCALE : uncertain ? UNCERTAIN_HINT_SCALE : ALTERNATIVE_HINT_SCALE)
            : HINT_SCALE * policyScale;
          const radius = cellSize * STONE_SIZE * scale;
          const d = toDisplay(move.x, move.y);
          const cx = originX + d.x * cellSize;
          const cy = originY + d.y * cellSize;
          const dx = localX - cx;
          const dy = localY - cy;
          const inHint = dx * dx + dy * dy <= radius * radius;
          if (inHint) {
            // The displayed preview may still belong to the candidate list.
            // Record this board hover even at the same coordinate so clearing
            // the list's preview cannot erase the handoff. An unchanged
            // coordinate is a no-op for the parent's selection setter.
            onHoverMove(move);
          } else if (hoveredMove) {
            onHoverMove(null);
          }
        } else if (hoveredMove) {
          onHoverMove(null);
        }
      } else if (hoveredMove) {
        onHoverMove(null);
      }
      return;
    }
    if (!roiDrag) return;
    if (!pt) return;
    setRoiDrag((prev) => {
      if (!prev) return prev;
      if (samePoint(prev.end, pt)) return prev;
      return { ...prev, end: pt };
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const activeStroke = gestureForPointer(drawStrokeRef.current, e.pointerId);
    if (activeStroke) {
      const { drawing } = activeStroke;
      drawStrokeRef.current = null;
      suppressNextClickRef.current = true;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore.
      }
      setLiveStroke(null);
      if (drawing.points.length >= 2) {
        addNodeDrawing({ kind: drawing.kind, points: [...drawing.points] });
      }
      return;
    }

    const drag = gestureForPointer(regionDragRef.current, e.pointerId);
    if (drag) {
      regionDragRef.current = null;
      suppressNextClickRef.current = true;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore.
      }
      const end = eventToInternal(e) ?? drag.end;
      const rect = normalizeRegionRect(drag.start, end);
      setRegionDrag(null);
      // Ownership for the AI readout ignores the overlay toggle: use the
      // current node's analysis, falling back to the parent's.
      const inspectTerritory =
        (visibleAnalysis && (visibleAnalysis.ownershipMode ?? 'root') !== 'none' ? visibleAnalysis.territory : null) ??
        (currentNode.parent?.analysis && (currentNode.parent.analysis.ownershipMode ?? 'root') !== 'none'
          ? currentNode.parent.analysis.territory
          : null);
      const text =
        editTool === 'region-count'
          ? formatRegionStoneCount(countRegionStones(board, rect), t.locale)
          : formatRegionOwnership(sumRegionOwnership(inspectTerritory, rect), t.locale);
      setRegionResultRaw({ rect, text, nodeId: currentNode.id, tool: editTool });
      return;
    }

    if (gestureForPointer(editDragRef.current, e.pointerId)) {
      editDragRef.current = null;
      suppressNextClickRef.current = true;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore.
      }
      return;
    }

    if (!isSelectingRegionOfInterest) return;
    if (!roiDrag) return;
    const pt = eventToInternal(e) ?? roiDrag.end;
    setRoiDrag(null);
    // The browser still fires a click after a drag that starts and ends on the
    // board, so without this, finishing a region selection also played a stone
    // at the release point — leaving an unwanted move and an unsaved game. The
    // edit and draw gestures above suppress it the same way.
    suppressNextClickRef.current = true;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore.
    }

    const xMin = Math.min(roiDrag.start.x, pt.x);
    const xMax = Math.max(roiDrag.start.x, pt.x);
    const yMin = Math.min(roiDrag.start.y, pt.y);
    const yMax = Math.max(roiDrag.start.y, pt.y);
    setRegionOfInterest({ xMin, xMax, yMin, yMax });
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gestureForPointer(editDragRef.current, e.pointerId)) {
      editDragRef.current = null;
    }
    if (gestureForPointer(drawStrokeRef.current, e.pointerId)) {
      drawStrokeRef.current = null;
      setLiveStroke(null);
    }
    if (gestureForPointer(regionDragRef.current, e.pointerId)) {
      regionDragRef.current = null;
      setRegionDrag(null);
    }
    if (roiDrag) setRoiDrag(null);
  };

  const handlePointerLeave = () => {
    setCursorPt(null);
    if (hoveredMove) onHoverMove(null);
  };

  const ownershipTexture = useMemo(() => {
    // The swing and the ownership wash are the same visual channel -- a tint on
    // an intersection saying who has it -- so they share the layer rather than
    // stacking into mud. Swing wins while it is on, and says so in its label.
    const swingGrid = territorySwing?.grid ?? null;
    if (!swingGrid && !scoringMode && (!hasAnalysisOverlay || !settings.analysisShowOwnership)) return null;
    const source = swingGrid ?? territory;
    if (!source) return null;
    const peak = territorySwing?.peak ?? 0;

    const width = boardSize + 2;
    const height = boardSize + 2;
    const bytes = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const displayX = x - 1;
        const displayY = y - 1;

        const inBoard = displayX >= 0 && displayX < boardSize && displayY >= 0 && displayY < boardSize;
        const clampedDisplayX = Math.max(0, Math.min(displayX, boardSize - 1));
        const clampedDisplayY = Math.max(0, Math.min(displayY, boardSize - 1));
        const internal = toInternal(clampedDisplayX, clampedDisplayY);

        const val = source[internal.y]?.[internal.x] ?? 0;
        const base = val > 0 ? OWNERSHIP_COLORS.black : OWNERSHIP_COLORS.white;
        // The swing is normalised against its own peak: an endgame exchange
        // moves ownership by a fraction of what a capture does, and against a
        // fixed scale it would render as a blank board.
        let alpha = inBoard ? (swingGrid ? swingAlpha(val, peak) : Math.abs(val)) : 0;
        if (alpha > 1) alpha = 1;
        alpha = alpha ** (1 / OWNERSHIP_GAMMA);
        alpha = base[3] * alpha;

        const idx = 4 * (y * width + x);
        bytes[idx] = Math.round(base[0] * 255);
        bytes[idx + 1] = Math.round(base[1] * 255);
        bytes[idx + 2] = Math.round(base[2] * 255);
        bytes[idx + 3] = Math.round(alpha * 255);
      }
    }

    return { width, height, bytes };
  }, [boardSize, hasAnalysisOverlay, scoringMode, settings.analysisShowOwnership, territory, territorySwing, toInternal]);

  useEffect(() => {
    const canvas = ownershipCanvasRef.current;
    if (!canvas || !ownershipTexture) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = ownershipTexture.width;
    canvas.height = ownershipTexture.height;
    ctx.putImageData(new ImageData(ownershipTexture.bytes, ownershipTexture.width, ownershipTexture.height), 0, 0);
  }, [ownershipTexture]);

  useEffect(() => {
    const canvas = evalCanvasRef.current;
    if (!canvas) return;
    if (!hasAnalysisOverlay || !settings.analysisShowEval || settings.showLastNMistakes === 0) {
      releaseOverlayCanvas(canvas);
      return;
    }
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;
    // The last move's dot reads this node's analysis, which progress reports
    // replace before the search settles and the tree's version moves.
    void treeVersion;
    void visibleAnalysis;

    const dotImg = dotImageRef.current;
    let node: GameNode | null = currentNode;
    let count = 0;
    let realizedPointsLost: number | null = null;

    const stoneRadius = cellSize * STONE_SIZE;

    const parentRealizedPointsLost = (n: GameNode): number | null => {
      const move = n.move;
      const parentParent = n.parent?.parent;
      const score = n.analysis?.rootScoreLead;
      const parentParentScore = parentParent?.analysis?.rootScoreLead;
      if (!move || !parentParent) return null;
      if (typeof score !== 'number' || typeof parentParentScore !== 'number') return null;
      const sign = move.player === 'black' ? 1 : -1;
      return sign * (score - parentParentScore);
    };

    while (node && node.parent && count < settings.showLastNMistakes) {
      const move = node.move;
      if (!move || move.x < 0 || move.y < 0) {
        realizedPointsLost = parentRealizedPointsLost(node);
        node = node.parent;
        count++;
        continue;
      }

      if (!showEvalDotsForPlayer[move.player]) {
        realizedPointsLost = parentRealizedPointsLost(node);
        node = node.parent;
        count++;
        continue;
      }

      if (board[move.y]?.[move.x] !== move.player) {
        realizedPointsLost = parentRealizedPointsLost(node);
        node = node.parent;
        count++;
        continue;
      }

      const pointsLost = computeNodePointsLost(node);

      if (pointsLost !== null) {
        const cls = getEvaluationClass(pointsLost, evalThresholds, evalColors.length);
        if (settings.trainerShowDots?.[cls] === false) {
          realizedPointsLost = parentRealizedPointsLost(node);
          node = node.parent;
          count++;
          continue;
        }
        const color = rgba(evalColors[cls]!);
        let evalScale = 1;
        if (pointsLost && realizedPointsLost) {
          if (pointsLost <= 0.5 && realizedPointsLost <= 1.5) evalScale = 0;
          else evalScale = Math.min(1, Math.max(0, realizedPointsLost / pointsLost));
        }
        const evalRadius = Math.sqrt(Math.max(0, Math.min(1, evalScale)));
        const dotRadius = stoneRadius * (EVAL_DOT_MIN_SIZE + evalRadius * (EVAL_DOT_MAX_SIZE - EVAL_DOT_MIN_SIZE));
        const size = Math.max(2, 2 * dotRadius);
        const d = toDisplay(move.x, move.y);
        const cx = originX + d.x * cellSize;
        const cy = originY + d.y * cellSize;

        ctx.beginPath();
        ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        if (dotImg && dotImg.complete && dotImg.naturalWidth > 0) {
          ctx.save();
          ctx.globalCompositeOperation = 'multiply';
          ctx.beginPath();
          ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(dotImg, cx - size / 2, cy - size / 2, size, size);
          ctx.restore();
        }

        ctx.beginPath();
        ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      realizedPointsLost = parentRealizedPointsLost(node);
      node = node.parent;
      count++;
    }
  }, [
    releaseOverlayCanvas,
    board,
    cellSize,
    currentNode,
    evalColors,
    evalThresholds,
    hasAnalysisOverlay,
    originX,
    originY,
    settings.analysisShowEval,
    settings.showLastNMistakes,
    settings.trainerShowDots,
    setupOverlayCanvas,
    showEvalDotsForPlayer,
    toDisplay,
    dotTextureVersion,
    treeVersion,
    visibleAnalysis,
  ]);

  useEffect(() => {
    const canvas = policyCanvasRef.current;
    if (!canvas) return;
    // With the human SL net loaded, the same overlay can show how a player of the
    // configured rank would move instead of the engine's own policy.
    const humanPolicy = visibleAnalysis?.humanPolicy;
    const policy =
      settings.analysisPolicySource === 'human' && humanPolicy ? humanPolicy : visibleAnalysis?.policy;
    if (!hasAnalysisOverlay || !shouldShowPolicy || !visibleAnalysis || !policy) {
      releaseOverlayCanvas(canvas);
      return;
    }
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    let best = 0;
    for (let i = 0; i < boardSize * boardSize; i++) {
      const v = policy[i] ?? -1;
      if (v > best) best = v;
    }

    const textLb = 0.01 * 0.01;
    const stoneRadius = cellSize * STONE_SIZE;
    const bgRadius = stoneRadius * HINT_SCALE * 0.98;
    const policyFont = (size: number) =>
      `${size}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const moveMap = new Map<string, CandidateMove>();
    for (const move of visibleAnalysis.moves) {
      if (move.x >= 0 && move.y >= 0) moveMap.set(`${move.x},${move.y}`, move);
    }
    const heatmapMetric = settings.analysisPolicyMetric ?? 'policy';
    const sign = currentPlayer === 'black' ? 1 : -1;
    const getPolicyLabel = (x: number, y: number, p: number): string => {
      if (heatmapMetric === 'delta_score') {
        const move = moveMap.get(`${x},${y}`);
        return move ? formatLoss(-move.pointsLost, settings.trainerExtraPrecision) : '';
      }
      if (heatmapMetric === 'delta_winrate') {
        const move = moveMap.get(`${x},${y}`);
        if (!move) return '';
        const winRateLost = move.winRateLost ?? sign * (visibleAnalysis.rootWinRate - move.winRate);
        return formatDeltaWinrate(-winRateLost);
      }
      return `${(100 * p).toFixed(2)}`.slice(0, 4) + '%';
    };

    // Size the numbers against the longest label this metric actually produces,
    // so they never run into the next cell's. Labels are collected up front
    // because the font depends on all of them.
    const labels = new Map<number, string>();
    let longestLabel = '';
    for (let y = 0; y < boardSize; y++) {
      for (let x = 0; x < boardSize; x++) {
        const idx = y * boardSize + x;
        const p = policy[idx] ?? -1;
        if (p <= textLb) continue;
        const label = getPolicyLabel(x, y, p);
        if (!label) continue;
        labels.set(idx, label);
        if (label.length > longestLabel.length) longestLabel = label;
      }
    }
    setCanvasFont(ctx, policyFont(1));
    const fontSize = longestLabel ? policyHeatmapFontSize(cellSize, ctx.measureText(longestLabel).width) : null;
    setCanvasFont(ctx, policyFont(fontSize ?? 1));

    for (let y = 0; y < boardSize; y++) {
      for (let x = 0; x < boardSize; x++) {
        const p = policy[y * boardSize + x] ?? -1;
        if (p < 0) continue;
        const d = toDisplay(x, y);
        const polOrder = Math.max(0, 5 + Math.trunc(Math.log10(Math.max(1e-9, p - 1e-9))));
        const col = evalColors[Math.min(evalColors.length - 1, polOrder)]!;
        const labelRaw = labels.get(y * boardSize + x) ?? '';
        // A point worth labelling still gets the full-size swatch even when the
        // cell is too small to print the number — the swatch size carries the
        // probability, so shrinking it would misreport the position.
        const hasLabel = labelRaw.length > 0;
        const showText = hasLabel && fontSize !== null;
        const scale = hasLabel ? 0.95 : 0.5;
        const coloredRadius = stoneRadius * HINT_SCALE * scale;
        const isBest = best > 0 && p === best;
        const cx = originX + d.x * cellSize;
        const cy = originY + d.y * cellSize;

        if (showText) {
          ctx.beginPath();
          ctx.arc(cx, cy, bgRadius, 0, Math.PI * 2);
          ctx.fillStyle = approxBoardColor;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(cx, cy, coloredRadius, 0, Math.PI * 2);
        ctx.fillStyle = rgba(col, 0.5);
        ctx.fill();
        if (isBest) {
          ctx.strokeStyle = rgba(TOP_MOVE_BORDER_COLOR, 0.5);
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        if (showText) {
          ctx.fillStyle = 'black';
          ctx.fillText(labelRaw, cx, cy);
        }
      }
    }
  }, [
    shouldShowPolicy,
    releaseOverlayCanvas,
    approxBoardColor,
    boardSize,
    cellSize,
    evalColors,
    hasAnalysisOverlay,
    originX,
    originY,
    currentPlayer,
    settings.analysisPolicyMetric,
    settings.analysisShowPolicy,
    settings.analysisPolicySource,
    settings.trainerExtraPrecision,
    setupOverlayCanvas,
    toDisplay,
    visibleAnalysis,
  ]);

  /**
   * The opponent's reply if the side to move plays elsewhere, from the
   * play-elsewhere search. A dashed ring rather than a filled marker: every
   * solid mark on this board stands for something that happened, and this move
   * was never played. Its own layer so it survives the hint layer redrawing.
   */
  useEffect(() => {
    const canvas = tenukiCanvasRef.current;
    if (!canvas) return;
    const tenuki = tenukiAnalysis?.nodeId === currentNode.id ? tenukiAnalysis : null;
    const follow = tenuki?.status === 'ready' ? tenuki.followUp : null;
    if (!follow || follow.x < 0 || follow.y < 0) {
      releaseOverlayCanvas(canvas);
      return;
    }
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const d = toDisplay(follow.x, follow.y);
    const cx = originX + d.x * cellSize;
    const cy = originY + d.y * cellSize;
    // Outside a top-move hint circle (HINT_SCALE 0.98), so on the point they
    // usually share the ring encircles the hint instead of crowding it.
    const radius = cellSize * STONE_SIZE * (HINT_SCALE + 0.34);
    const dash = Math.max(2.5, cellSize * 0.16);

    ctx.save();
    ctx.setLineDash([dash, dash * 0.8]);
    // A dark backing stroke first: the ring has to stay legible over a played
    // stone of either colour as well as over bare wood.
    ctx.lineWidth = Math.max(3.5, cellSize * 0.15);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = Math.max(2, cellSize * 0.095);
    ctx.strokeStyle = TENUKI_MARKER_COLOR;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }, [cellSize, currentNode.id, originX, originY, setupOverlayCanvas, tenukiAnalysis, toDisplay, releaseOverlayCanvas]);

  useEffect(() => {
    const canvas = hintsCanvasRef.current;
    if (!canvas) return;
    const moves = analysisHintMoves;
    if (!shouldShowHints || !visibleAnalysis || moves.length === 0) {
      releaseOverlayCanvas(canvas);
      return;
    }
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const topMoveImg = topMoveImageRef.current;
    const lowVisitsThreshold = Math.max(1, settings.trainerLowVisits);
    const primary = settings.trainerTopMovesShow;
    const secondary = settings.trainerTopMovesShowSecondary;
    const availableMetrics = [primary, secondary].filter((opt) => opt !== 'top_move_nothing');
    const show = compactAnalysisHints ? availableMetrics.slice(0, 1) : availableMetrics;
    const showText = show.length > 0;
    const sign = currentPlayer === 'black' ? 1 : -1;
    const stoneRadius = cellSize * STONE_SIZE;
    const fontFamily =
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
    const baseFontSize = 10;
    const subFontSize = 9;
    const baseFont = `700 ${baseFontSize}px ${fontFamily}`;
    const subFont = `700 ${subFontSize}px ${fontFamily}`;

    const getLabel = (move: CandidateMove, opt: typeof primary): string => {
      switch (opt) {
        case 'top_move_delta_score':
          return formatLoss(-move.pointsLost, settings.trainerExtraPrecision);
        case 'top_move_score':
          return formatScore(sign * move.scoreLead);
        case 'top_move_winrate': {
          const playerWinRate = currentPlayer === 'black' ? move.winRate : 1 - move.winRate;
          return formatWinrate(playerWinRate);
        }
        case 'top_move_delta_winrate': {
          const winRateLost = move.winRateLost ?? sign * (visibleAnalysis.rootWinRate - move.winRate);
          return formatDeltaWinrate(-winRateLost);
        }
        case 'top_move_visits':
          return formatVisits(move.visits);
        case 'top_move_nothing':
          return '';
      }
    };

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Which points end up carrying text, so a crowded candidate can tell.
    // Labels use a fixed 10/9px, so on a normal 19x19 board a two-line label is
    // taller and wider than the cell it sits in. Spilling onto empty wood is
    // fine; spilling into the neighbour's label is not, and joseki candidates
    // cluster on adjacent points — the two labels overlapped into an
    // unreadable blob. Those pairs drop to the primary metric only.
    const labelledPoints = new Set<string>();
    if (showText) {
      for (const move of moves) {
        const isBest = move.order === 0;
        const uncertain =
          !altHeld && move.visits < lowVisitsThreshold && !isBest && !childMoveCoords.has(`${move.x},${move.y}`);
        if (uncertain) continue;
        const d = toDisplay(move.x, move.y);
        labelledPoints.add(`${d.x},${d.y}`);
      }
    }
    // Single-metric labels have no secondary line to shed, so a crowded cluster
    // is resolved by rank instead: the moves arrive best-first, and a label that
    // outgrows its cell yields to one a neighbour already drew.
    const singleMetric = show.length === 1;
    const drawnHintLabels = new Set<string>();

    for (const move of moves) {
      const d = toDisplay(move.x, move.y);
      const isBest = move.order === 0;
      // Alt held → treat every candidate as certain so low-visit hints render fully.
      const uncertain =
        !altHeld && move.visits < lowVisitsThreshold && !isBest && !childMoveCoords.has(`${move.x},${move.y}`);
      const scale = isBest ? HINT_SCALE : uncertain ? UNCERTAIN_HINT_SCALE : ALTERNATIVE_HINT_SCALE;
      let singleLabel: string | null = null;
      if (singleMetric && showText && !uncertain) {
        setCanvasFont(ctx, baseFont);
        const candidate = getLabel(move, show[0] as typeof primary);
        const drop = shouldDropHintLabel(
          ctx.measureText(candidate).width,
          cellSize,
          hasAdjacentHintLabel(drawnHintLabels, d.x, d.y)
        );
        if (!drop) {
          singleLabel = candidate;
          drawnHintLabels.add(`${d.x},${d.y}`);
        }
      }
      const textOn = singleMetric ? singleLabel !== null : !uncertain && showText;
      const alpha = uncertain ? HINTS_LO_ALPHA : HINTS_ALPHA;
      if (scale <= 0) continue;

      const cls = getEvaluationClass(move.pointsLost, evalThresholds, evalColors.length);
      const col = evalColors[cls]!;
      const bg = rgba(col, alpha);

      const evalSize = stoneRadius * scale;
      const size = 2 * evalSize;
      const cx = originX + d.x * cellSize;
      const cy = originY + d.y * cellSize;
      const left = cx - evalSize;
      const top = cy - evalSize;

      if (textOn) {
        ctx.beginPath();
        ctx.arc(cx, cy, evalSize * 0.98, 0, Math.PI * 2);
        ctx.fillStyle = approxBoardColor;
        ctx.fill();
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, evalSize, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = bg;
      ctx.fill();
      if (topMoveImg && topMoveImg.complete && topMoveImg.naturalWidth > 0) {
        ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(topMoveImg, left, top, size, size);
      }
      ctx.restore();

      if (isBest) {
        ctx.beginPath();
        ctx.arc(cx, cy, evalSize - 1, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(TOP_MOVE_BORDER_COLOR);
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (textOn) {
        ctx.fillStyle = HINT_TEXT_COLOR;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.lineWidth = 2.5;
        ctx.lineJoin = 'round';
        if (singleMetric) {
          setCanvasFont(ctx, baseFont);
          const label = singleLabel ?? '';
          ctx.strokeText(label, cx, cy);
          ctx.fillText(label, cx, cy);
        } else {
          const primaryLabel = getLabel(move, show[0] as typeof primary);
          const secondaryLabel = getLabel(move, show[1] as typeof primary);
          setCanvasFont(ctx, subFont);
          const secondaryWidth = ctx.measureText(secondaryLabel).width;
          setCanvasFont(ctx, baseFont);
          const primaryWidth = ctx.measureText(primaryLabel).width;
          const collapse = shouldCollapseHintLabel(
            Math.max(primaryWidth, secondaryWidth),
            baseFontSize + subFontSize,
            cellSize,
            hasAdjacentHintLabel(labelledPoints, d.x, d.y)
          );

          if (collapse) {
            ctx.strokeText(primaryLabel, cx, cy);
            ctx.fillText(primaryLabel, cx, cy);
          } else {
            ctx.strokeText(primaryLabel, cx, cy - baseFontSize * 0.35);
            ctx.fillText(primaryLabel, cx, cy - baseFontSize * 0.35);
            setCanvasFont(ctx, subFont);
            ctx.globalAlpha = 0.9;
            ctx.strokeText(secondaryLabel, cx, cy + subFontSize * 0.55);
            ctx.fillText(secondaryLabel, cx, cy + subFontSize * 0.55);
            ctx.globalAlpha = 1;
          }
        }
      }
    }
  }, [
    releaseOverlayCanvas,
    altHeld,
    analysisHintMoves,
    approxBoardColor,
    cellSize,
    childMoveCoords,
    compactAnalysisHints,
    currentPlayer,
    evalColors,
    evalThresholds,
    originX,
    originY,
    settings.trainerExtraPrecision,
    settings.trainerLowVisits,
    settings.trainerTopMovesShow,
    settings.trainerTopMovesShowSecondary,
    setupOverlayCanvas,
    shouldShowHints,
    topMoveTextureVersion,
    toDisplay,
    visibleAnalysis,
  ]);

  const pvMoves = useMemo(() => {
    const pv = hoveredMove?.pv;
    if (!pvOverlayEnabled || !pv || pv.length === 0) return [];

    const upToMove = typeof pvUpToMove === 'number' ? pvUpToMove : pv.length;
    const opp: typeof currentPlayer = currentPlayer === 'black' ? 'white' : 'black';
    const moves: Array<{ x: number; y: number; player: typeof currentPlayer; idx: number }> = [];
    for (let i = 0; i < pv.length; i++) {
      if (i > upToMove) break;
      const m = parseGtpMove(pv[i]!, boardSize);
      if (!m || m.kind !== 'move') continue;
      const d = toDisplay(m.x, m.y);
      moves.push({ x: d.x, y: d.y, player: i % 2 === 0 ? currentPlayer : opp, idx: i + 1 });
    }
    return moves;
  }, [boardSize, hoveredMove, pvOverlayEnabled, pvUpToMove, currentPlayer, toDisplay]);

  // Where the hovered line's stones sit, for the tooltip to keep off them.
  const pvMovePoints = useMemo(
    () => pvMoves.map((move) => ({ x: originX + move.x * cellSize, y: originY + move.y * cellSize })),
    [cellSize, originX, originY, pvMoves]
  );

  useEffect(() => {
    const canvas = pvCanvasRef.current;
    const container = boardSnapshotRef.current ?? containerRef.current;
    if (!canvas) return;
    if (!pvOverlayEnabled || pvMoves.length === 0) {
      releaseOverlayCanvas(canvas);
      if (container) {
        container.dataset.pvRendered = String(Date.now());
        container.dataset.pvCount = '0';
      }
      return;
    }
    const ctx = setupOverlayCanvas(canvas);
    if (!ctx) return;

    const blackImages = stoneImagesRef.current.black;
    const whiteImages = stoneImagesRef.current.white;
    const stoneRadius = cellSize * STONE_SIZE;
    const size = 2 * stoneRadius + 1;
    const fontSize = cellSize / 1.45;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    setCanvasFont(ctx, `bold ${fontSize}px sans-serif`);

    for (const m of pvMoves) {
      const left = originX + m.x * cellSize - stoneRadius - 1;
      const top = originY + m.y * cellSize - stoneRadius;
      const imageList = m.player === 'black' ? blackImages : whiteImages;
      const img = imageList[0];
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, left, top, size, size);
      } else {
        ctx.beginPath();
        ctx.fillStyle = rgba(m.player === 'black' ? STONE_COLORS.black : STONE_COLORS.white);
        ctx.arc(left + size / 2, top + size / 2, stoneRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = m.player === 'black' ? 'white' : 'black';
      ctx.fillText(String(m.idx), left + size / 2, top + size / 2);
    }
    if (container) {
      container.dataset.pvRendered = String(Date.now());
      container.dataset.pvCount = String(pvMoves.length);
    }
  }, [
    releaseOverlayCanvas,
    cellSize,
    pvOverlayEnabled,
    originX,
    originY,
    pvMoves,
    setupOverlayCanvas,
    stoneTextureVersion,
  ]);

  const roiRect = useMemo(() => {
    const roi =
      roiDrag
        ? {
          xMin: Math.min(roiDrag.start.x, roiDrag.end.x),
          xMax: Math.max(roiDrag.start.x, roiDrag.end.x),
          yMin: Math.min(roiDrag.start.y, roiDrag.end.y),
          yMax: Math.max(roiDrag.start.y, roiDrag.end.y),
        }
        : regionOfInterest;
    if (!roi) return null;
    const a = toDisplay(roi.xMin, roi.yMin);
    const b = toDisplay(roi.xMax, roi.yMax);
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    return {
      left: originX + minX * cellSize - cellSize / 3,
      top: originY + minY * cellSize - cellSize / 3,
      width: (maxX - minX) * cellSize + (2 / 3) * cellSize,
      height: (maxY - minY) * cellSize + (2 / 3) * cellSize,
    };
  }, [cellSize, originX, originY, regionOfInterest, roiDrag, toDisplay]);

  // Anchor for the region-inspection readout chip: centered above the
  // rectangle, clamped so it never leaves the board area.
  const regionChip = useMemo(() => {
    if (!regionResult) return null;
    const a = toDisplay(regionResult.rect.xMin, regionResult.rect.yMin);
    const b = toDisplay(regionResult.rect.xMax, regionResult.rect.yMax);
    const centerX = originX + ((Math.min(a.x, b.x) + Math.max(a.x, b.x)) / 2) * cellSize;
    const top = Math.max(cellSize * 0.9, originY + Math.min(a.y, b.y) * cellSize - cellSize * 0.55);
    return { left: centerX, top, text: regionResult.text };
  }, [cellSize, originX, originY, regionResult, toDisplay]);

  const passCircle = useMemo(() => {
    const m = lastMove;
    if (!m || m.x >= 0 || m.y >= 0) return null;
    // Not while counting. The marker is 22.7% of the board at 0.7 alpha, and
    // scoring is when the board most needs reading: on a 9x9 it covers the
    // middle intersections, which is where a beginner may have to decide
    // whether a group is dead. Clicks already pass through it; sight does not.
    // Nothing is lost -- the game strip says "Game ended" and the score panel
    // is open on top of it.
    if (scoringMode) return null;
    const cx = originX + ((boardSize - 1) / 2) * cellSize;
    const cy = originY + ((boardSize - 1) / 2) * cellSize;
    const size = Math.min(boardWidth, boardHeight) * 0.227;
    return { cx, cy, size };
  }, [boardHeight, boardWidth, boardSize, cellSize, lastMove, originX, originY, scoringMode]);

  const pendingTapMarker = useMemo(() => {
    if (!pendingTap) return null;
    if (pendingTap.player !== currentPlayer) return null;
    if (board[pendingTap.y]?.[pendingTap.x]) return null;
    const d = toDisplay(pendingTap.x, pendingTap.y);
    const size = Math.max(22, Math.min(34, cellSize * 0.72));
    const left = originX + d.x * cellSize + cellSize * 0.18;
    const top = originY + d.y * cellSize - cellSize * 0.82;
    // The one-time label sits above the check mark, or under the stone when
    // the point is on the top rows; it hangs off whichever side of the point
    // has more board.
    const hint = tapHintFor === pendingTap
      ? {
          top: top > 30 ? top - 28 : originY + d.y * cellSize + cellSize * 0.6,
          left: d.x < boardSize / 2 ? Math.max(4, originX + d.x * cellSize - cellSize * 0.5) : undefined,
          right: d.x < boardSize / 2 ? undefined : Math.max(4, boardWidth - (left + size)),
        }
      : null;
    return { left, top, size, hint };
  }, [board, boardSize, boardWidth, cellSize, currentPlayer, originX, originY, pendingTap, tapHintFor, toDisplay]);

  const keyboardCursorMarker = useMemo(() => {
    if (!isKeyboardCursorActive || !cursorPt) return null;
    const d = toDisplay(cursorPt.x, cursorPt.y);
    const size = Math.max(16, cellSize * 0.7);
    return {
      left: originX + d.x * cellSize - size / 2,
      top: originY + d.y * cellSize - size / 2,
      size,
    };
  }, [cellSize, cursorPt, isKeyboardCursorActive, originX, originY, toDisplay]);
  const boardTouchAction = isEditMode || scoringMode || isSelectingRegionOfInterest ? 'none' : 'pan-x pan-y pinch-zoom';
  const boardQaString = useMemo(() => boardToQaString(board), [board]);
  const boardStoneCount = useMemo(() => countBoardStones(board), [board]);
  const boardQaProps = currentNode.properties ?? {};

  return (
    <div
      ref={containerRef}
      className="go-board-container w-full h-full min-w-0 max-w-full overflow-hidden flex items-center justify-center"
      data-board-container="true"
    >
      {/* `shrink-0` keeps the board square. `cellSize` rounds *up* (the `+ 0.1`
          above), so the board can come out up to a tenth of a cell -- about 2px
          on 19x19 -- wider than this flex container. As a shrinkable item the
          width absorbed that overflow while `items-center` left the height
          alone: measured at 1024x768, a board styled 465.75px square laid out
          464 x 465.75, and the canvases, which keep their full styled width,
          lost their right edge to the container's `overflow: hidden`. Held at
          its own size the overflow is split by `justify-center` and falls in
          the board's own 0.75-cell margin instead of on the grid. The mobile
          edit/scoring overlays already pinned this element the same way in
          index.css; this is the general case. */}
      <div
        className={[
          'relative shadow-lg rounded-sm select-none shrink-0',
          isEditMode || scoringMode ? 'cursor-crosshair' : 'cursor-pointer',
        ].join(' ')}
        data-board-snapshot="true"
        data-board-input-mode={isKeyboardCursorActive ? 'keyboard' : 'pointer'}
        data-board-theme={settings.boardTheme}
        data-board-size={boardSize}
        data-board-cell-size={cellSize}
        data-board-origin-x={originX}
        data-board-origin-y={originY}
        data-board-move-count={moveHistory.length}
        data-board-current-player={currentPlayer}
        data-board-stone-count={boardStoneCount}
        data-board-stones={boardQaString}
        data-board-triangles={(boardQaProps.TR ?? []).join(',')}
        data-board-squares={(boardQaProps.SQ ?? []).join(',')}
        data-board-circles={(boardQaProps.CR ?? []).join(',')}
        data-board-crosses={(boardQaProps.MA ?? []).join(',')}
        data-board-labels={(boardQaProps.LB ?? []).join(',')}
        data-analysis-hint-mode={compactAnalysisHints ? 'compact' : 'full'}
        data-analysis-hint-count={shouldShowHints ? analysisHintMoves.length : 0}
        ref={boardSnapshotRef}
        style={{
          width: boardWidth,
          height: boardHeight,
          backgroundColor: boardColor,
          backgroundImage: boardTexture ? `url('${boardTexture}')` : undefined,
          backgroundSize: boardTexture ? '100% 100%' : undefined,
          backgroundRepeat: boardTexture ? 'no-repeat' : undefined,
          overflow: 'hidden',
          outline: isKeyboardCursorActive ? '2px solid var(--ui-accent)' : 'none',
          outlineOffset: isKeyboardCursorActive ? 2 : undefined,
          touchAction: boardTouchAction,
        }}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
        onFocus={handleBoardFocus}
        onBlur={handleBoardBlur}
        onKeyDown={handleBoardKeyDown}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        onWheel={handleWheel}
        onAuxClick={handleAuxClick}
        tabIndex={0}
        // The board takes its own arrow keys, so it is an application to
        // assistive tech, and says where its cursor is: moving it was visual
        // only, and nothing told a screen-reader user which point they were on.
        role="application"
        aria-roledescription={t('board.label')}
        aria-label={t('board.label')}
        aria-describedby={boardCursorStatusId}
      >
        <span id={boardCursorStatusId} className="sr-only" aria-live="polite">
          {boardCursorAnnouncement}
        </span>
        {/* Region of interest (KaTrain-style) */}
        {roiRect && (
          <div
            className="absolute pointer-events-none z-30"
            style={{
              left: roiRect.left,
              top: roiRect.top,
              width: roiRect.width,
              height: roiRect.height,
              border: `${roiDrag || isSelectingRegionOfInterest ? Math.max(1, cellSize * 0.07) : Math.max(1, cellSize * 0.045)}px solid ${rgba(REGION_BORDER_COLOR)}`,
              boxShadow: 'none',
              background: 'transparent',
            }}
          />
        )}

        {/* Region-inspection readout (stone count / AI score) */}
        {regionChip && (
          <div
            className="absolute z-30 pointer-events-none"
            style={{ left: regionChip.left, top: regionChip.top, transform: 'translate(-50%, -100%)' }}
            role="status"
            data-region-readout
          >
            <div className="ui-panel border rounded-md px-2 py-1 text-xs font-semibold shadow-lg whitespace-nowrap">
              {regionChip.text}
            </div>
          </div>
        )}

        {/* Mistake drill: the answer, once the player has committed to one. */}
        {drillAnswered && drillMistake && (() => {
          const best = currentNode.analysis?.moves?.find((move) => move.order === 0) ?? currentNode.analysis?.moves?.[0];
          const marks: Array<{ key: string; x: number; y: number; label: string; tone: 'best' | 'played' }> = [];
          if (best && best.x >= 0 && best.y >= 0) {
            marks.push({ key: 'best', x: best.x, y: best.y, label: t('drill.mark.engine'), tone: 'best' });
          }
          marks.push({ key: 'played', x: drillMistake.played.x, y: drillMistake.played.y, label: t('drill.mark.played'), tone: 'played' });
          return marks.map((mark) => {
            const d = toDisplay(mark.x, mark.y);
            return (
              <div
                key={mark.key}
                className="drill-mark"
                data-drill-mark={mark.tone}
                data-drill-label-below={d.y === 0 ? 'true' : undefined}
                style={{
                  left: originX + d.x * cellSize,
                  top: originY + d.y * cellSize,
                  width: cellSize * 0.92,
                  height: cellSize * 0.92,
                }}
              >
                <span className="drill-mark-label">{mark.label}</span>
              </div>
            );
          });
        })()}

        {/* Mistake drill: the guess being searched, so the wait has a place. */}
        {drillAsking && mistakeDrill?.pendingGuess && (() => {
          const d = toDisplay(mistakeDrill.pendingGuess.x, mistakeDrill.pendingGuess.y);
          return (
            <div
              className="drill-mark"
              data-drill-mark="pending"
              data-drill-label-below={d.y === 0 ? 'true' : undefined}
              style={{
                left: originX + d.x * cellSize,
                top: originY + d.y * cellSize,
                width: cellSize * 0.92,
                height: cellSize * 0.92,
              }}
            >
              <span className="drill-mark-label">{t('drill.mark.you')}</span>
            </div>
          );
        })()}

        {/* Guided review: once answered, the engine's move, the move played
            and the student's own guess, each labelled; points that coincide
            share one ring. */}
        {guidedOnThisPosition && guidedAnswer && guidedMoment && (() => {
          const marks = new Map<string, { x: number; y: number; labels: string[]; tone: 'best' | 'played' | 'guess' }>();
          const add = (point: { x: number; y: number }, label: string, tone: 'best' | 'played' | 'guess') => {
            if (point.x < 0 || point.y < 0) return;
            const key = `${point.x},${point.y}`;
            const existing = marks.get(key);
            if (existing) existing.labels.push(label);
            else marks.set(key, { x: point.x, y: point.y, labels: [label], tone });
          };
          add(guidedMoment.best, t('drill.mark.engine'), 'best');
          add(guidedMoment.played, t('drill.mark.played'), 'played');
          if (guidedAnswer.guess) add(guidedAnswer.guess, t('drill.mark.you'), 'guess');
          return [...marks.entries()].map(([key, mark]) => {
            const d = toDisplay(mark.x, mark.y);
            return (
              <div
                key={key}
                className="drill-mark"
                data-drill-mark={mark.tone}
                data-guided-review-mark={mark.tone}
                data-drill-label-below={d.y === 0 ? 'true' : undefined}
                style={{
                  left: originX + d.x * cellSize,
                  top: originY + d.y * cellSize,
                  width: cellSize * 0.92,
                  height: cellSize * 0.92,
                }}
              >
                <span className="drill-mark-label">{mark.labels.join(' · ')}</span>
              </div>
            );
          });
        })()}

        {/* The played move's quality icon, at the stone's shoulder so the
            last-move marker and the eval dot stay visible. */}
        {playedMoveQuality && !isEditMode && !scoringMode && (() => {
          const d = toDisplay(playedMoveQuality.x, playedMoveQuality.y);
          const size = Math.max(11, Math.round(cellSize * 0.42));
          return (
            <div
              className="move-quality-badge"
              data-move-quality-badge={playedMoveQuality.band}
              style={{ left: originX + d.x * cellSize + cellSize * 0.34, top: originY + d.y * cellSize - cellSize * 0.34 }}
            >
              <MoveQualityIcon band={playedMoveQuality.band} size={size} label={playedMoveQuality.label} />
            </div>
          );
        })()}

        {/* Guided review: a card over the board for the summary and the finish
            screen, a strip on the far side from the move for each moment. */}
        {guidedReview && !mistakeDrill && !isEditMode && !scoringMode && (() => {
          // A question about the position, and the progress before it, sit in
          // the dock where there is one: on a phone a strip over the board hid
          // a third of the stones it asked about. The summary and the finish
          // screen ask nothing, and take the whole stage.
          const docked = !!reviewDock && (guidedReview.phase === 'moment' || guidedReview.phase === 'analyzing');
          const host = (
            <div
              className={
                docked
                  ? 'guided-review-docked'
                  : guidedReview.phase === 'moment'
                    ? [
                        'absolute left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1rem)] max-w-[34rem]',
                        guidedPlacement === 'top' ? 'top-3' : 'bottom-3',
                      ].join(' ')
                    : 'guided-review-host absolute inset-2 z-40 flex items-center justify-center'
              }
              data-guided-review-host={guidedReview.phase}
              {...OVERLAY_EVENT_GUARDS}
            >
              <GuidedReviewOverlay placement={guidedPlacement} onOpenGameReport={onOpenGameReport} />
            </div>
          );
          return reviewDock ? createPortal(host, reviewDock) : host;
        })()}

        {networkQuestion && !guidedReview && !mistakeDrill && !isEditMode && !scoringMode && (
          <div className="guided-review-host absolute inset-2 z-40 flex items-center justify-center" {...OVERLAY_EVENT_GUARDS}>
            <ReviewNetworkCard />
          </div>
        )}

        {/* After an SGF is loaded: the offer to review it (see loadGame). */}
        {reviewOffered && !hideReviewOffer && !networkQuestion && !guidedReview && !mistakeDrill && !isEditMode && !scoringMode && (
          <div className="absolute left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1rem)] max-w-[34rem] bottom-3" {...OVERLAY_EVENT_GUARDS}>
            <GameReviewOffer
              onReview={() => (onReviewGame ? onReviewGame() : void requestGuidedReview())}
              onDismiss={dismissReviewOffer}
            />
          </div>
        )}

        {/* Mistake drill chip */}
        {mistakeDrill && !isEditMode && !scoringMode && (
          /* The chip covers part of the board, so put it on the half the
             question is not about: the move being drilled sits next to the area
             the answer is in, and on a 9x9 a chip over the wrong corner hides
             the point being asked for. */
          <div
            className={[
              'absolute left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1rem)] max-w-[34rem]',
              drillMistake && toDisplay(drillMistake.played.x, drillMistake.played.y).y * 2 >= boardSize
                ? 'top-3'
                : 'bottom-3',
            ].join(' ')}
            data-mistake-drill={mistakeDrill.phase}
            {...OVERLAY_EVENT_GUARDS}
          >
            {/* Wrapping, not truncating: the prompt is the question being asked
                and must be readable in full. `basis-48` gives the text a share
                worth having before the actions wrap to their own row, which is
                what stops a phone squeezing it into a one-word column as tall
                as the board. */}
            <div className="ui-panel border rounded-lg shadow-xl pl-3 pr-1 py-1.5 text-xs font-semibold flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 flex-1 basis-48" role="status">
                {mistakeDrill.phase === 'done'
                  ? drillSummaryText(mistakeDrill.solvedIds.length, mistakeDrill.mistakes.length, t.locale)
                  : !drillOnThisPosition
                    ? t('drill.paused', { index: mistakeDrill.index + 1, total: mistakeDrill.mistakes.length })
                    : mistakeDrill.phase === 'asking'
                      ? mistakeDrill.pendingGuess
                        ? drillEvaluatingText(t.locale)
                        : drillPromptText(drillMistake!, mistakeDrill.index, mistakeDrill.mistakes.length, t.locale)
                      : mistakeDrill.revealed
                        ? drillRevealText(drillMistake!, currentNode, t.locale)
                        : drillVerdictText(mistakeDrill.verdict!, t.locale)}
                {/* Said once, where the miss is read, so the player knows the
                    position will come back rather than wondering where it went. */}
                {drillAnswered && mistakeDrill.savedForPractice ? `${t.sentenceGap}${t('drill.saved')}` : null}
              </span>
              {/* One group, so the actions wrap together instead of leaving the
                  close button stranded on a row of its own. */}
              <span className="ml-auto flex shrink-0 items-center gap-1">
              {mistakeDrill.phase !== 'done' && !drillOnThisPosition && (
                <button type="button" className={DRILL_ACTION_CLASS} onClick={resumeMistakeDrill}>
                  {t('review.action.resume')}
                </button>
              )}
              {drillAsking && (
                <button type="button" className={DRILL_ACTION_CLASS} onClick={revealMistakeDrill}>
                  {t('review.action.showMe')}
                </button>
              )}
              {drillAnswered && (
                <button type="button" className={DRILL_ACTION_CLASS} onClick={advanceMistakeDrill}>
                  {mistakeDrill.index + 1 >= mistakeDrill.mistakes.length ? t('review.action.finish') : t('review.action.next')}
                </button>
              )}
              <button
                type="button"
                aria-label={t('drill.end')}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface)] hover:text-[var(--ui-text)] desktop-shell:h-8 desktop-shell:w-8"
                onClick={stopMistakeDrill}
              >
                <FaTimes size={11} />
              </button>
              </span>
            </div>
          </div>
        )}

        {/* Auto-offered "find the punish" quiz chip */}
        {punishQuiz && !mistakeDrill && !guidedReview && !isEditMode && !scoringMode && (
          <div
            /* w-max: an absolutely positioned box at left 50% shrinks to fit
               the space right of that point, so without an explicit width the
               chip could never be wider than half the board and the prompt
               truncated to "find the pu…" on every desktop. */
            className="absolute left-1/2 bottom-3 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 z-40"
            data-punish-quiz={punishQuiz.phase}
          >
            <div className="ui-panel border rounded-lg shadow-xl pl-3 pr-1 py-1.5 text-xs font-semibold flex items-center gap-2">
              {/* Wrap rather than truncate on a board too narrow for the line:
                  the prompt is the question, and "find the pu…" asks nothing. */}
              <span className="min-w-0">{punishQuiz.text}</span>
              {punishQuiz.phase === 'offer' && (
                <button
                  type="button"
                  className="min-h-11 shrink-0 rounded-md border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-3 font-semibold text-[var(--ui-accent)] hover:brightness-110 desktop-shell:min-h-8 lg:px-2.5"
                  onClick={() =>
                    setPunishQuizResponse({ nodeId: currentNode.id, phase: 'armed' })
                  }
                >
                  {t('punish.tryIt')}
                </button>
              )}
              <button
                type="button"
                aria-label={t('punish.dismiss')}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface)] hover:text-[var(--ui-text)] desktop-shell:h-8 desktop-shell:w-8"
                onClick={dismissPunishQuiz}
              >
                <FaTimes size={11} />
              </button>
            </div>
          </div>
        )}

        {/* One-shot notable-move animation (score-loss pill / set-up sparkle) */}
        {moveAnimation && (() => {
          const d = toDisplay(moveAnimation.x, moveAnimation.y);
          const cx = originX + d.x * cellSize;
          const cy = originY + d.y * cellSize;
          return (
            <div key={moveAnimation.nodeId} className="move-anim" style={{ left: cx, top: cy - cellSize * 0.7 }} data-move-anim={moveAnimation.spec.kind}>
              {moveAnimation.spec.kind === 'score-loss' ? (
                <div className={`move-anim-pill${moveAnimation.spec.severe ? ' move-anim-pill--severe' : ''}`}>
                  {moveAnimation.spec.label}
                </div>
              ) : (
                <div className="move-anim-sparkle" style={{ fontSize: Math.max(12, cellSize * 0.5) }}>
                  <span style={{ left: -cellSize * 0.75, top: -cellSize * 0.15 }}>✦</span>
                  <span style={{ left: cellSize * 0.35, top: -cellSize * 0.35 }}>✦</span>
                  <span style={{ left: -cellSize * 0.15, top: cellSize * 0.25 }}>✦</span>
                </div>
              )}
            </div>
          );
        })()}

        {/* Coordinates */}
        {settings.showCoordinates && (
          <>
            {/* Bottom Labels (KaTrain draws x coords at the bottom edge) */}
            {Array.from({ length: boardSize }).map((_, i) => (
              <div
                key={`bottom-${i}`}
                /* No opacity here: each board theme's coordColor carries its own
                   alpha, and multiplying the two dropped coordinate contrast as
                   low as 1.8:1 against the wood. */
                className="absolute font-semibold tabular-nums tracking-tight"
                style={{
                  left: originX + i * cellSize,
                  top: originY + (boardSize - 1) * cellSize + coordGap,
                  transform: 'translate(-50%, 0)',
                  lineHeight: 1,
                  fontSize: coordFontSize,
                  color: labelColor,
                  ...(cursorCoordinate?.x === i ? ACTIVE_COORDINATE_STYLE : null),
                  textAlign: 'center',
                  zIndex: 4,
                }}
                data-coordinate-active={cursorCoordinate?.x === i ? 'true' : undefined}
              >
                {getXCoordinateText(i)}
              </div>
            ))}
            {/* Left Labels (KaTrain draws y coords at the left edge) */}
            {Array.from({ length: boardSize }).map((_, i) => (
              <div
                key={`left-${i}`}
                /* No opacity here: each board theme's coordColor carries its own
                   alpha, and multiplying the two dropped coordinate contrast as
                   low as 1.8:1 against the wood. */
                className="absolute font-semibold tabular-nums tracking-tight"
                style={{
                  left: originX - coordGap,
                  top: originY + i * cellSize,
                  transform: 'translate(-100%, -50%)',
                  lineHeight: 1,
                  fontSize: coordFontSize,
                  color: labelColor,
                  ...(cursorCoordinate?.y === i ? ACTIVE_COORDINATE_STYLE : null),
                  textAlign: 'right',
                  zIndex: 4,
                }}
                data-coordinate-active={cursorCoordinate?.y === i ? 'true' : undefined}
              >
                {getYCoordinateText(i)}
              </div>
            ))}
          </>
        )}


        {/* Grid + Hoshi */}
        <canvas
          ref={gridCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 2,
          }}
        />

        {/* Ownership / Territory Overlay (KaTrain-style) */}
        {ownershipTexture && (
          <canvas
            ref={ownershipCanvasRef}
            className="absolute pointer-events-none"
            style={{
              left: originX - cellSize * 1.5,
              top: originY - cellSize * 1.5,
              width: cellSize * (boardSize + 2),
              height: cellSize * (boardSize + 2),
              zIndex: 3,
            }}
          />
        )}

        {/* Ghost Stones */}
        <canvas
          ref={ghostCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 5,
          }}
        />

        {pendingTapMarker && (
          <div
            className="absolute pointer-events-none grid place-items-center rounded-full border border-white/75 bg-emerald-500 text-white shadow-[0_8px_20px_rgba(0,0,0,0.35)]"
            data-tap-confirm="true"
            aria-hidden="true"
            style={{
              left: pendingTapMarker.left,
              top: pendingTapMarker.top,
              width: pendingTapMarker.size,
              height: pendingTapMarker.size,
              zIndex: 22,
            }}
          >
            <FaCheck size={Math.max(10, pendingTapMarker.size * 0.48)} aria-hidden="true" />
          </div>
        )}
        {pendingTapMarker?.hint && (
          <div
            className="absolute pointer-events-none whitespace-nowrap rounded-full bg-[var(--ui-panel)] px-2.5 py-1 text-xs font-semibold text-[var(--ui-text)] shadow-[0_6px_18px_rgba(0,0,0,0.3)] ring-1 ring-[var(--ui-border)]"
            data-tap-confirm-hint="true"
            role="status"
            style={{
              top: pendingTapMarker.hint.top,
              left: pendingTapMarker.hint.left,
              right: pendingTapMarker.hint.right,
              zIndex: 23,
            }}
          >
            {t('board.tapAgain')}
          </div>
        )}

        {keyboardCursorMarker && (
          <div
            className="absolute pointer-events-none rounded-full border-2 border-[var(--ui-accent)] shadow-[0_0_0_2px_rgba(0,0,0,0.35),0_0_18px_rgba(34,197,94,0.45)]"
            data-board-keyboard-cursor="true"
            aria-hidden="true"
            style={{
              left: keyboardCursorMarker.left,
              top: keyboardCursorMarker.top,
              width: keyboardCursorMarker.size,
              height: keyboardCursorMarker.size,
              zIndex: 23,
            }}
          />
        )}

        {/* Policy Overlay (KaTrain-style) */}
        <canvas
          ref={policyCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 16,
          }}
        />

        {/* Stones */}
        <canvas
          ref={stonesCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 8,
          }}
        />

        {/* SGF Markers and Labels */}
        <canvas
          ref={markupCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 15,
          }}
        />

        {/* Evaluation Dots (KaTrain-style) */}
        <canvas
          ref={evalCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 12,
          }}
        />

        {/* Last Move Marker (KaTrain-style) */}
        <canvas
          ref={lastMoveCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 13,
          }}
        />

        {/* Where the opponent would play if you played elsewhere. */}
        <canvas
          ref={tenukiCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 18,
          }}
        />
        {/* PV Overlay (Hover) */}
        <canvas
          ref={pvCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 20,
          }}
        />

        {/* Children Overlay (Q) */}
        <canvas
          ref={ringsCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 14,
          }}
        />

        {/* Pass Circle (KaTrain-style) */}
        {passCircle && (
          <div
            className="absolute pointer-events-none rounded-full flex items-center justify-center"
            style={{
              left: passCircle.cx - passCircle.size / 2,
              top: passCircle.cy - passCircle.size / 2,
              width: passCircle.size,
              height: passCircle.size,
              backgroundColor: rgba(PASS_CIRCLE_COLOR),
              zIndex: 18,
            }}
          >
            <div
              style={{
                color: rgba(PASS_CIRCLE_TEXT_COLOR),
                fontSize: passCircle.size * 0.25,
                lineHeight: 1,
                fontWeight: 700,
                whiteSpace: 'nowrap',
              }}
            >
              {t('nav.pass')}
            </div>
          </div>
        )}

        {/* Hints / Top Moves (E) */}
        <canvas
          ref={hintsCanvasRef}
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: 0,
            width: boardWidth,
            height: boardHeight,
            zIndex: 16,
          }}
        />

        {/* Played-stone tooltip. Yields to the candidate tooltip below, which
            says more about the same point. */}
        {hoveredStoneMoveNumber !== null && !(hasAnalysisOverlay && hoveredMove) && cursorPt && (
          (() => {
            const d = toDisplay(cursorPt.x, cursorPt.y);
            return (
              <PlayedStoneTooltip
                boardRef={boardSnapshotRef}
                anchorX={originX + d.x * cellSize}
                anchorY={originY + d.y * cellSize}
                cellSize={cellSize}
                boardWidth={boardWidth}
                boardHeight={boardHeight}
                moveNumber={hoveredStoneMoveNumber}
              >
                <span className="font-semibold whitespace-nowrap">
                  {t('board.stoneTip.move', { number: hoveredStoneMoveNumber })}
                </span>
                {/* Spaces between the parts stay outside the nowrap spans: they
                    are where the line may break when the tooltip is narrowed. */}
                {hoveredStonePointsLost !== null && ' '}
                {hoveredStonePointsLost !== null && (
                  <span
                    className="ui-text-faint whitespace-nowrap"
                    style={hoveredStonePointsLost >= 0.5 ? { color: 'var(--ui-danger)' } : undefined}
                  >
                    {'· '}
                    {hoveredStonePointsLost >= 0.05
                      ? t('metrics.pointsLost', { points: hoveredStonePointsLost.toFixed(1) })
                      : t('board.stoneTip.noLoss')}
                  </span>
                )}
                {hoverFromHoveringPointer && (
                  <>
                    {' '}
                    <span className="ui-text-faint whitespace-nowrap">
                      {'· '}
                      {t('board.stoneTip.jump')}
                    </span>
                  </>
                )}
              </PlayedStoneTooltip>
            );
          })()
        )}

      </div>
      {hasAnalysisOverlay && hoverFromHoveringPointer && hoveredMove && hoveredMove.x >= 0 && hoveredMove.y >= 0 && (() => {
        const point = toDisplay(hoveredMove.x, hoveredMove.y);
        return <CandidateMoveTooltip boardRef={boardSnapshotRef} anchorX={originX + point.x * cellSize} anchorY={originY + point.y * cellSize} cellSize={cellSize} boardSize={boardSize} move={hoveredMove} pvScrollHint={pvScrollHint} pvPoints={pvMovePoints} />;
      })()}
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const GoBoard = React.memo(GoBoardView);
