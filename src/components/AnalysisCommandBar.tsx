import React from 'react';
import type { AnalysisExperience } from '../types';
import {
  FaChartBar,
  FaExchangeAlt,
  FaFileAlt,
  FaLayerGroup,
  FaMap,
  FaPlay,
  FaRobot,
  FaSearch,
  FaSquare,
  FaThLarge,
  FaTimes,
  FaCopy,
  FaChevronDown,
  FaChevronLeft,
  FaChevronRight,
  FaChevronUp,
} from 'react-icons/fa';
import type { AnalysisControlsState, UiMode } from './layout/types';
import { formatAnalysisScoreLead, formatAnalysisWinRate, summarizePointsLost } from '../utils/analysisSummary';
import { useGameStore } from '../store/gameStore';
import { useLiveEvaluation } from '../store/derivedSelectors';
import {
  getPolicyHeatmapMetricLabel,
  getTopMoveMetricLabel,
  nextPolicyHeatmapMetric,
  nextTopMoveMetric,
} from '../utils/topMoveMetric';
import { getCurrentNodeBestMoveSummary } from '../utils/bestMoveSummary';
import { areEngineHintsHidden } from '../utils/readFirst';
import { summarizeGameAnalysisProgress } from '../utils/gameAnalysisProgress';
import { getEngineStatusSummary } from '../utils/engineStatusSummary';
import {
  ANALYSIS_MIN_VISITS,
  ANALYSIS_VISIT_PRESETS,
  ANALYSIS_VISIT_SLIDER_MAX,
  ANALYSIS_VISIT_SLIDER_MIN,
  clampAnalysisVisits,
  formatVisitCount,
  mergeVisitPresets,
  sliderValueToVisitCount,
  visitCountToSliderValue,
  visitPresetDescription,
  visitPresetLabel,
  visitSliderFillPercent,
} from '../utils/visitPresets';
import { ENGINE_MAX_VISITS } from '../engine/katago/limits';
import { getNextMoveQuality, getPlayedMoveQuality } from '../utils/playedMoveQuality';
import { copyTextToClipboard } from '../utils/clipboard';
import { formatEngineErrorReport } from '../utils/engineDiagnostics';
import { setTimedNotification } from '../utils/timedNotification';
import { currentTranslator, useT } from '../i18n/useT';
import { getCurrentLineNodes } from '../utils/branchNavigation';
import { isReportReadyAnalysis, summarizeAnalysisCoverage } from '../utils/analysisCoverage';
import { getFastReviewButtonState } from '../utils/fastReviewButtonState';

interface AnalysisCommandBarProps {
  mode: UiMode;
  isAnalysisMode: boolean;
  /** The top bar carries its own Analyze toggle; only show ours when it is hidden. */
  showLiveToggle?: boolean;
  statusText: string;
  engineDot: string;
  engineStatus: 'idle' | 'loading' | 'ready' | 'error';
  engineError: string | null;
  engineBackend: string | null;
  engineModelLabel: string | null;
  requestedBackend: string;
  modelUrl: string;
  winRate: number | null;
  scoreLead: number | null;
  pointsLost: number | null;
  analysisControls: AnalysisControlsState;
  updateControls: (partial: Partial<AnalysisControlsState>) => void;
  toggleAnalysisMode: () => void;
  isGameAnalysisRunning: boolean;
  gameAnalysisType: string | null;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
  startFastGameAnalysis: (opts?: { moveRange?: [number, number] | null }) => void;
  stopGameAnalysis: () => void;
  onOpenGameReport: () => void;
  /** Test/embedding override; the application normally uses the persisted setting. */
  analysisExperienceOverride?: AnalysisExperience;
  /**
   * Phone portrait: render one 44px row -- win rate, score and `compactSlot`
   * (the candidate chips) -- instead of the full bar. See
   * shouldCompactMobileAnalysis.
   */
  compact?: boolean;
  /** Shown beside the readouts in the compact row. */
  compactSlot?: React.ReactNode;
  /** When given, the bar offers a control that switches between the two. */
  onToggleCompact?: () => void;
}

type HorizontalScrollEdges = { overflow: boolean; atStart: boolean; atEnd: boolean };

const INITIAL_SCROLL_EDGES: HorizontalScrollEdges = { overflow: false, atStart: true, atEnd: true };

function horizontalOverflowLabel(edges: HorizontalScrollEdges): 'none' | 'left' | 'right' | 'both' {
  if (!edges.overflow) return 'none';
  if (edges.atStart) return 'right';
  if (edges.atEnd) return 'left';
  return 'both';
}

function useHorizontalScrollEdges(enabled: boolean) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = React.useState<HorizontalScrollEdges>(INITIAL_SCROLL_EDGES);
  const updateScrollEdges = React.useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const maxScrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const next = {
      overflow: maxScrollLeft > 2,
      atStart: scroller.scrollLeft <= 2,
      atEnd: scroller.scrollLeft >= maxScrollLeft - 2,
    };
    setScrollEdges((current) =>
      current.overflow === next.overflow && current.atStart === next.atStart && current.atEnd === next.atEnd
        ? current
        : next
    );
  }, []);

  React.useEffect(() => {
    if (!enabled) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    updateScrollEdges();
    scroller.addEventListener('scroll', updateScrollEdges, { passive: true });
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollEdges);
    resizeObserver?.observe(scroller);
    for (const child of Array.from(scroller.children)) resizeObserver?.observe(child);
    const mutationObserver =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(updateScrollEdges);
    mutationObserver?.observe(scroller, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', updateScrollEdges);
    return () => {
      scroller.removeEventListener('scroll', updateScrollEdges);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', updateScrollEdges);
    };
  }, [enabled, updateScrollEdges]);

  return { scrollRef, scrollEdges };
}

export const AnalysisCommandBar: React.FC<AnalysisCommandBarProps> = ({
  mode,
  isAnalysisMode,
  showLiveToggle = true,
  statusText,
  engineDot,
  engineStatus,
  engineError,
  engineBackend,
  engineModelLabel,
  requestedBackend,
  modelUrl,
  winRate,
  scoreLead,
  pointsLost,
  analysisControls,
  updateControls,
  toggleAnalysisMode,
  isGameAnalysisRunning,
  gameAnalysisType,
  gameAnalysisDone,
  gameAnalysisTotal,
  startFastGameAnalysis,
  stopGameAnalysis,
  onOpenGameReport,
  analysisExperienceOverride,
  compact = false,
  compactSlot = null,
  onToggleCompact,
}) => {
  const t = useT();
  const topMoveMetric = useGameStore((state) => state.settings.trainerTopMovesShow);
  const policyHeatmapMetric = useGameStore((state) => state.settings.analysisPolicyMetric);
  const katagoVisits = useGameStore((state) => state.settings.katagoVisits);
  const analysisExperience = useGameStore((state) => state.settings.analysisExperience);
  // Coach keeps this bar to what a move costs; the metric cyclers and the
  // visit count are engine vocabulary and wait for Pro.
  const isPro = (analysisExperienceOverride ?? analysisExperience) === 'pro';
  const showAnalysisBar = useGameStore((state) => state.settings.showAnalysisBar);
  const currentNode = useGameStore((state) => state.currentNode);
  const drillHidesAnswer = useGameStore((state) => areEngineHintsHidden(state, state.currentNode.id));
  const treeVersion = useGameStore((state) => state.treeVersion);
  // Progress replaces this while the node's own record changes in place.
  const liveAnalysis = useGameStore((state) => state.analysisData);
  const activeBranchChildIds = useGameStore((state) => state.activeBranchChildIds);
  const updateSettings = useGameStore((state) => state.updateSettings);
  const depthButtonRef = React.useRef<HTMLButtonElement>(null);
  const depthPopoverRef = React.useRef<HTMLDivElement>(null);
  const depthInputRef = React.useRef<HTMLInputElement>(null);
  const depthCloseButtonRef = React.useRef<HTMLButtonElement>(null);
  const depthPopoverId = React.useId();
  const depthPopoverTitleId = React.useId();
  const [depthPopoverOpen, setDepthPopoverOpen] = React.useState(false);
  const [depthDraft, setDepthDraft] = React.useState('');
  const [depthHintVisits, setDepthHintVisits] = React.useState<number | null>(null);
  const [reviewStartedAt, setReviewStartedAt] = React.useState<number | null>(null);
  // A new run can replace a running one without the running flag ever going
  // false, so the start time also resets when the kind of run changes or its
  // count goes backwards. Otherwise the new run's rate took in the old run's
  // elapsed time: 13 of 121 after 2s read "ETA 1m 27s" for a 19s job.
  const reviewRunRef = React.useRef<{ type: unknown; done: number } | null>(null);
  const [reviewNow, setReviewNow] = React.useState(0);
  const [engineErrorCopied, setEngineErrorCopied] = React.useState(false);
  const shouldShow =
    showAnalysisBar &&
    (mode === 'analyze' ||
      isAnalysisMode ||
      isGameAnalysisRunning ||
      typeof winRate === 'number' ||
      typeof scoreLead === 'number');
  const { scrollRef: metricsRef, scrollEdges: metricScrollEdges } = useHorizontalScrollEdges(shouldShow);
  const { scrollRef: actionsRef, scrollEdges: actionScrollEdges } = useHorizontalScrollEdges(shouldShow);

  const pointsSummary = summarizePointsLost(pointsLost, t.locale);
  const gameProgress = isGameAnalysisRunning && gameAnalysisTotal > 0
    ? summarizeGameAnalysisProgress({
        done: gameAnalysisDone,
        total: gameAnalysisTotal,
        startedAtMs: reviewStartedAt,
        nowMs: reviewNow,
        locale: t.locale,
      })
    : null;
  // Counted the way the panel's button counts it: a Quick graph leaves an
  // analysis on every node but no candidates, and read as "Reviewed" here,
  // disabling the one Fast review entry point on tablets and phones.
  const analysisCoverage = summarizeAnalysisCoverage(getCurrentLineNodes(currentNode, activeBranchChildIds), {
    isAnalyzed: (node) => isReportReadyAnalysis(node.analysis),
  });
  const fastReviewButton = getFastReviewButtonState({
    isGameAnalysisRunning,
    gameProgress,
    analysisCoverage,
    locale: t.locale,
  });
  const liveButtonLabel = isAnalysisMode ? t('analysisBar.liveOn') : t('dashboard.analyze');
  const engineSummary = React.useMemo(() => getEngineStatusSummary({
    status: engineStatus,
    error: engineError,
    requestedBackend,
    activeBackend: engineBackend,
    modelLabel: engineModelLabel,
    modelUrl,
    locale: t.locale,
  }), [engineBackend, engineError, engineModelLabel, engineStatus, modelUrl, requestedBackend, t.locale]);
  const engineStatusTitle = [statusText, engineSummary.title].filter(Boolean).join('\n\n');
  const phoneHeaderAlreadyShowsEngineState = engineSummary.state === 'ready'
    && !engineError
    && !engineSummary.isFallback;
  const engineStatusClass = [
    'analysis-command-bar__status',
    `analysis-command-bar__status--${engineStatus}`,
    engineSummary.isFallback ? 'analysis-command-bar__status--fallback' : '',
    phoneHeaderAlreadyShowsEngineState ? 'analysis-command-bar__status--header-duplicate' : '',
  ].join(' ');
  React.useEffect(() => {
    setEngineErrorCopied(false);
  }, [engineError]);
  const copyEngineError = React.useCallback(async () => {
    if (!engineError) return;
    const ok = await copyTextToClipboard(formatEngineErrorReport({
      status: engineStatus,
      requestedBackend,
      activeBackend: engineBackend ?? requestedBackend,
      modelLabel: engineModelLabel,
      modelUrl,
      error: engineError,
    }));
    setEngineErrorCopied(ok);
    setTimedNotification(currentTranslator()(ok ? 'toast.engineErrorCopied' : 'toast.engineErrorCopyFailed'), ok ? 'success' : 'error');
  }, [engineBackend, engineError, engineModelLabel, engineStatus, modelUrl, requestedBackend]);

  const toggleOverlay = (key: keyof AnalysisControlsState) => {
    updateControls({ [key]: !analysisControls[key] });
  };
  const cycleTopMoveMetric = () => {
    const nextMetric = nextTopMoveMetric(topMoveMetric);
    updateSettings({ trainerTopMovesShow: nextMetric });
    if (!analysisControls.analysisShowHints || analysisControls.analysisShowPolicy) {
      updateControls({ analysisShowHints: true, analysisShowPolicy: false });
    }
  };
  const cyclePolicyHeatmapMetric = () => {
    updateSettings({ analysisPolicyMetric: nextPolicyHeatmapMetric(policyHeatmapMetric) });
    if (!analysisControls.analysisShowPolicy) {
      updateControls({ analysisShowPolicy: true });
    }
  };
  const topMoveMetricLabel = getTopMoveMetricLabel(topMoveMetric, 'short', t.locale);
  const policyHeatmapMetricLabel = getPolicyHeatmapMetricLabel(policyHeatmapMetric, 'short', t.locale);
  const topMovesHiddenByPolicy = analysisControls.analysisShowPolicy;
  const liveAnalysisLabel = isAnalysisMode ? t('analysisBar.liveStop') : t('analysisBar.liveStart');
  const topMovesToggleTitle = topMovesHiddenByPolicy ? t('overlay.hintsHidden') : t('analysisBar.topMovesTitle');
  // The chips that cycle a value have no ARIA state to lean on the way a
  // toggle has aria-pressed, so their accessible name keeps the action — but it
  // opens with the text printed on the chip, which is what a voice-control user
  // reads out and what the old "Cycle …" names left out entirely.
  const topMoveMetricAriaLabel = t('analysisBar.hintLabel', { label: topMoveMetricLabel });
  const heatmapToggleLabel = t(analysisControls.analysisShowPolicy ? 'overlay.hide' : 'overlay.show', {
    name: t('overlay.name.policy'),
  });
  const policyHeatmapMetricAriaLabel = t('analysisBar.mapLabel', { label: policyHeatmapMetricLabel });
  const territoryToggleLabel = t(analysisControls.analysisShowOwnership ? 'overlay.hide' : 'overlay.show', {
    name: t('overlay.name.ownership'),
  });
  // The swing shares the territory wash, so its label has to say what it
  // replaces -- a user who turns it on and sees a different map otherwise
  // reads the ownership overlay as broken.
  const swingToggleLabel = analysisControls.analysisShowSwing
    ? t('overlay.hide', { name: t('overlay.name.swing') })
    : t('analysisBar.swingShow');
  const gameReportLabel = t('analysisBar.reportTitle');
  const playedMoveQuality = React.useMemo(
    () => getPlayedMoveQuality(currentNode, pointsLost, t.locale),
    [currentNode, pointsLost, t.locale]
  );
  const nextMoveQuality = React.useMemo(
    () => getNextMoveQuality(currentNode, activeBranchChildIds, t.locale),
    [activeBranchChildIds, currentNode, t.locale]
  );
  const bestMoveSummary = React.useMemo(() => {
    // Node analysis mutates in place: treeVersion bumps when a search settles,
    // and the live result changes with every progress report before that.
    void treeVersion;
    void liveAnalysis;
    // A drill asking about this position is asking for this exact move.
    if (drillHidesAnswer) return null;
    return getCurrentNodeBestMoveSummary(currentNode, t.locale);
  }, [currentNode, drillHidesAnswer, liveAnalysis, t.locale, treeVersion]);
  const displayedMoveQuality = playedMoveQuality ?? nextMoveQuality;
  const moveQualityKind = playedMoveQuality ? 'played' : nextMoveQuality ? 'next' : 'quality';
  const moveQualityTone = displayedMoveQuality?.tone ?? pointsSummary.tone;
  const moveQualityValue = displayedMoveQuality?.valueLabel ?? pointsSummary.label;
  const moveQualityLabel = displayedMoveQuality
    ? moveQualityKind === 'next'
      ? t('analysisBar.nextQuality', { detail: displayedMoveQuality.detailLabel })
      : displayedMoveQuality.detailLabel
    : t('review.table.moveQuality');
  const fastReviewCompactLabel = fastReviewButton.state === 'ready'
    ? t('analysisBar.reviewShort')
    : fastReviewButton.label;
  const moveQualityTitle = displayedMoveQuality
    ? moveQualityKind === 'next'
      ? t('analysisBar.nextMoveTitle', { title: displayedMoveQuality.title })
      : displayedMoveQuality.title
    : t('review.table.moveQuality');
  const liveVisits = clampAnalysisVisits(katagoVisits);
  const liveVisitLabel = visitPresetLabel(liveVisits, undefined, t.locale);
  const liveVisitCountLabel = formatVisitCount(liveVisits);
  // Worded here, before the memos below take liveVisits as a dependency: the
  // React compiler cannot tell that the translator leaves what it is handed
  // alone, and would give up on those memos.
  const liveVisitsText = t('analysisBar.visits', { count: liveVisits });
  const depthSubtitle = t('analysisBar.depth.subtitle', { count: liveVisits, label: liveVisitLabel });
  const depthTitle = t('analysisBar.depth.title', { count: liveVisits, label: liveVisitLabel });
  const depthLabel = t('analysisBar.depth.label', { short: liveVisitCountLabel, count: liveVisits });
  const depthChip = t('analysisBar.depth.chip', { value: isPro ? liveVisitCountLabel : liveVisitLabel });
  const depthHintValue = depthHintVisits ?? liveVisits;
  const depthHintLabel = visitPresetLabel(depthHintValue, undefined, t.locale);
  const depthHintDescription = visitPresetDescription(depthHintValue, t.locale);
  const liveVisitPresets = React.useMemo(
    () => mergeVisitPresets(ANALYSIS_VISIT_PRESETS, liveVisits),
    [liveVisits]
  );
  const liveVisitDepthSegments = React.useMemo(
    () => ANALYSIS_VISIT_PRESETS.map((preset) => ({ preset, active: liveVisits >= preset })),
    [liveVisits]
  );
  const applyLiveVisits = React.useCallback((visits: number) => {
    const nextVisits = clampAnalysisVisits(visits);
    if (nextVisits === liveVisits) return;
    updateSettings({ katagoVisits: nextVisits });
    if (isAnalysisMode) {
      window.setTimeout(() => {
        void useGameStore.getState().runAnalysis({ force: true, visits: nextVisits });
      }, 0);
    }
  }, [isAnalysisMode, liveVisits, updateSettings]);
  const commitDepthDraft = React.useCallback((raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setDepthDraft(String(liveVisits));
      return;
    }
    const nextVisits = clampAnalysisVisits(parsed);
    setDepthDraft(String(nextVisits));
    applyLiveVisits(nextVisits);
  }, [applyLiveVisits, liveVisits]);

  const closeDepthPopover = React.useCallback((restoreFocus = false) => {
    setDepthPopoverOpen(false);
    if (restoreFocus && typeof window !== 'undefined') {
      window.setTimeout(() => depthButtonRef.current?.focus({ preventScroll: true }), 0);
    }
  }, []);

  React.useEffect(() => {
    setDepthDraft(String(liveVisits));
    if (depthPopoverOpen) setDepthHintVisits(liveVisits);
  }, [depthPopoverOpen, liveVisits]);

  React.useEffect(() => {
    if (!depthPopoverOpen) setDepthHintVisits(null);
  }, [depthPopoverOpen]);

  React.useEffect(() => {
    if (isGameAnalysisRunning) {
      closeDepthPopover();
      setDepthHintVisits(null);
    }
  }, [closeDepthPopover, isGameAnalysisRunning]);

  React.useEffect(() => {
    if (!isGameAnalysisRunning) {
      reviewRunRef.current = null;
      setReviewStartedAt(null);
      setReviewNow(0);
      return;
    }
    const now = Date.now();
    const previousRun = reviewRunRef.current;
    const isNewRun = !previousRun || previousRun.type !== gameAnalysisType || gameAnalysisDone < previousRun.done;
    reviewRunRef.current = { type: gameAnalysisType, done: gameAnalysisDone };
    setReviewStartedAt((startedAt) => (isNewRun || startedAt === null ? now : startedAt));
    setReviewNow(now);
  }, [isGameAnalysisRunning, gameAnalysisType, gameAnalysisDone, gameAnalysisTotal]);

  React.useLayoutEffect(() => {
    if (!depthPopoverOpen) return;
    const popover = depthPopoverRef.current;
    const dock = document.querySelector<HTMLElement>('.mobile-bottom-dock');
    if (!popover || !dock) return;
    // Enlarged text can make the dock taller than its CSS minimum heights.
    const updateInset = () => {
      const inset = Math.max(0, window.innerHeight - dock.getBoundingClientRect().top);
      popover.style.setProperty('--depth-popover-bottom', `calc(${inset}px + 0.75rem)`);
    };
    updateInset();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateInset);
    observer?.observe(dock);
    window.addEventListener('resize', updateInset);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateInset);
    };
  }, [depthPopoverOpen]);

  React.useEffect(() => {
    if (!depthPopoverOpen) return;
    depthCloseButtonRef.current?.focus({ preventScroll: true });

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (depthPopoverRef.current?.contains(target)) return;
      if (depthButtonRef.current?.contains(target)) return;
      // Pointer dismissal unmounts the editor before native focus can blur it.
      // Finish its normal commit while it is still mounted; Escape cancels.
      depthInputRef.current?.blur();
      closeDepthPopover();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeDepthPopover(true);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeDepthPopover, depthPopoverOpen]);

  const depthPopover = depthPopoverOpen && !isGameAnalysisRunning ? (
    <div
      id={depthPopoverId}
      ref={depthPopoverRef}
      className="analysis-command-bar__depth-popover"
      role="dialog"
      aria-modal="false"
      aria-labelledby={depthPopoverTitleId}
      data-analysis-live-depth-popover="true"
    >
      <div className="analysis-command-bar__depth-header">
        <div>
          <div id={depthPopoverTitleId} className="analysis-command-bar__depth-title">{t('analysisBar.depth.heading')}</div>
          <div className="analysis-command-bar__depth-subtitle">
            {depthSubtitle}
          </div>
        </div>
        <button
          ref={depthCloseButtonRef}
          type="button"
          className="analysis-command-bar__depth-close"
          onClick={() => closeDepthPopover(true)}
          aria-label={t('analysisBar.depth.close')}
          title={t('analysisBar.depth.close')}
        >
          <FaTimes size={12} aria-hidden="true" />
        </button>
      </div>
      <div className="analysis-command-bar__depth-options" role="radiogroup" aria-label={t('analysisBar.depth.presets')}>
        {liveVisitPresets.map((preset) => {
          const active = preset === liveVisits;
          return (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={active}
              className={['analysis-command-bar__depth-option', active ? 'active' : ''].join(' ')}
              aria-label={t.sentences(
                t('analysisBar.depth.preset', {
                  count: formatVisitCount(preset),
                  label: visitPresetLabel(preset, undefined, t.locale),
                }),
                visitPresetDescription(preset, t.locale)
              )}
              title={visitPresetDescription(preset, t.locale)}
              onMouseEnter={() => setDepthHintVisits(preset)}
              onFocus={() => setDepthHintVisits(preset)}
              onClick={() => applyLiveVisits(preset)}
              data-analysis-live-depth-option={preset}
            >
              <span className="analysis-command-bar__depth-option-value">{formatVisitCount(preset)}</span>
              <span className="analysis-command-bar__depth-option-label">{visitPresetLabel(preset, undefined, t.locale)}</span>
            </button>
          );
        })}
      </div>
      <p className="analysis-command-bar__depth-help" aria-live="polite">
        <span>{depthHintLabel}</span>
        {depthHintDescription}
      </p>
      <div className="analysis-command-bar__depth-custom">
        <input
          type="range"
          min={ANALYSIS_VISIT_SLIDER_MIN}
          max={ANALYSIS_VISIT_SLIDER_MAX}
          step={0.01}
          value={visitCountToSliderValue(liveVisits)}
          className="analysis-command-bar__depth-slider"
          aria-label={t('analysisBar.depth.slider')}
          aria-valuetext={liveVisitsText}
          style={{ '--analysis-depth-fill': `${visitSliderFillPercent(liveVisits)}%` } as React.CSSProperties}
          onChange={(event) => applyLiveVisits(sliderValueToVisitCount(Number.parseFloat(event.currentTarget.value)))}
        />
        <input
          ref={depthInputRef}
          type="number"
          min={ANALYSIS_MIN_VISITS}
          max={ENGINE_MAX_VISITS}
          step={1}
          value={depthDraft}
          className="analysis-command-bar__depth-input"
          aria-label={t('analysisBar.depth.exact')}
          onChange={(event) => setDepthDraft(event.currentTarget.value)}
          onBlur={(event) => commitDepthDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              setDepthDraft(String(liveVisits));
              closeDepthPopover(true);
            }
          }}
        />
      </div>
      <div className="analysis-command-bar__depth-scale" aria-hidden="true">
        <span>{ANALYSIS_MIN_VISITS}</span>
        <span>{formatVisitCount(ENGINE_MAX_VISITS)}</span>
      </div>
    </div>
  ) : null;

  const toggleDepthPopover = () => {
    setDepthPopoverOpen((open) => !open);
  };

  if (!shouldShow) return null;

  // An engine error carries a Copy control and needs its words, so it opens
  // the full bar whatever the row was asked to be.
  if (compact && !engineError) {
    const hasReadout = typeof winRate === 'number' || typeof scoreLead === 'number';
    const summaryLabel = hasReadout
      ? t('analysisBar.compact.summary', {
          winRate: formatAnalysisWinRate(winRate),
          score: formatAnalysisScoreLead(scoreLead, t.locale),
        })
      : t('analysisBar.compact.engine', { state: engineSummary.compactLabel });
    return (
      <div
        className="analysis-command-bar analysis-command-bar--compact"
        data-analysis-command-bar="true"
        data-mobile-analysis-row="true"
      >
        <button
          type="button"
          className="analysis-command-bar__summary"
          onClick={onToggleCompact}
          disabled={!onToggleCompact}
          aria-expanded={false}
          aria-label={t('analysisBar.compact.expand', { summary: summaryLabel })}
          title={[engineStatusTitle, t('analysisBar.showDetails')].filter(Boolean).join('\n\n')}
          data-analysis-expand="true"
          data-analysis-engine-status={engineStatus}
        >
          <span className={['analysis-command-bar__dot', engineDot].join(' ')} aria-hidden="true" />
          <span className="analysis-command-bar__summary-values" aria-hidden="true">
            {hasReadout ? (
              <>
                <span className="analysis-command-bar__summary-win">{formatAnalysisWinRate(winRate)}</span>
                <span className="analysis-command-bar__summary-score">{formatAnalysisScoreLead(scoreLead, t.locale)}</span>
              </>
            ) : (
              <span className="analysis-command-bar__summary-state">{engineSummary.stateText}</span>
            )}
          </span>
          <FaChevronDown size={10} aria-hidden="true" />
        </button>
        <div className="analysis-command-bar__compact-candidates">{compactSlot}</div>
        {isGameAnalysisRunning && gameAnalysisTotal > 0 && (
          <div className="analysis-command-bar__progress" aria-hidden="true">
            <span
              className="analysis-command-bar__progress-fill"
              style={{ width: `${Math.min(100, Math.round((gameAnalysisDone / gameAnalysisTotal) * 100))}%` }}
            />
          </div>
        )}
        {gameAnalysisType === 'fast' && (
          <div className="analysis-command-bar__sr" aria-live="polite">
            {t('analysisBar.fastReviewProgress', { progress: gameProgress?.captionLabel ?? '' })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="analysis-command-bar" data-analysis-command-bar="true">
      <div
        className={engineStatusClass}
        title={engineStatusTitle}
        role="status"
        aria-label={t('analysisBar.engineStatus', { label: engineSummary.compactLabel })}
        data-analysis-engine-status={engineStatus}
      >
        <span className={['analysis-command-bar__dot', engineDot].join(' ')} aria-hidden="true" />
        <span className="analysis-command-bar__status-text">
          <span className="analysis-command-bar__status-state">{engineSummary.stateText}</span>
          {engineSummary.backendKnown && (
            <span className="analysis-command-bar__status-detail" aria-hidden="true">
              {engineSummary.isFallback
                ? ` ${t('analysisBar.engineFallback', { backend: engineSummary.activeBackendLabel })}`
                : ` · ${engineSummary.activeBackendLabel}`}
            </span>
          )}
        </span>
        {engineError && (
          <button
            type="button"
            className={[
              'analysis-command-bar__status-copy',
              engineErrorCopied ? 'copied' : '',
            ].join(' ')}
            onClick={() => void copyEngineError()}
            title={engineErrorCopied ? t('analysisBar.copiedErrorTitle') : t('analysisBar.copyError')}
            aria-label={engineErrorCopied ? t('analysisBar.copiedErrorLabel') : t('analysisBar.copyError')}
          >
            <FaCopy aria-hidden="true" />
          </button>
        )}
      </div>

      <div
        ref={metricsRef}
        className={[
          'analysis-command-bar__metrics',
          metricScrollEdges.overflow ? 'is-scrollable' : '',
          metricScrollEdges.overflow && !metricScrollEdges.atStart ? 'has-overflow-left' : '',
          metricScrollEdges.overflow && !metricScrollEdges.atEnd ? 'has-overflow-right' : '',
        ].join(' ')}
        aria-label={t('analysisBar.summaryRegion')}
        data-analysis-metrics-overflow={horizontalOverflowLabel(metricScrollEdges)}
      >
        <div className="analysis-command-bar__metric">
          <span className="analysis-command-bar__value analysis-command-bar__value--win">
            {formatAnalysisWinRate(winRate)}
          </span>
          <span className="analysis-command-bar__label">
            <span className="analysis-command-bar__label-full">{t('metrics.blackWin')}</span>
            <span className="analysis-command-bar__label-compact">{t('candidates.col.win')}</span>
          </span>
        </div>
        <div className="analysis-command-bar__metric">
          <span className="analysis-command-bar__value analysis-command-bar__value--score">
            {formatAnalysisScoreLead(scoreLead, t.locale)}
          </span>
          <span className="analysis-command-bar__label">
            <span className="analysis-command-bar__label-full">{t('analysisBar.scoreLead')}</span>
            <span className="analysis-command-bar__label-compact">{t('metrics.score')}</span>
          </span>
        </div>
        <div
          className="analysis-command-bar__metric"
          title={moveQualityTitle}
          data-analysis-move-quality={moveQualityKind}
        >
          <span className={['analysis-command-bar__value', `analysis-command-bar__value--${moveQualityTone}`].join(' ')}>
            {moveQualityValue}
          </span>
          <span className="analysis-command-bar__label">
            <span className="analysis-command-bar__label-full">{moveQualityLabel}</span>
            <span className="analysis-command-bar__label-compact">{t('candidates.head.quality')}</span>
          </span>
        </div>
        {bestMoveSummary && (
          <div className="analysis-command-bar__metric" title={bestMoveSummary.title} data-analysis-best-move="true">
            <span className="analysis-command-bar__value analysis-command-bar__value--best">
              {bestMoveSummary.moveLabel}
            </span>
            <span className="analysis-command-bar__label">{isPro ? bestMoveSummary.detailLabel || t('metrics.bestMove') : t('metrics.bestMove')}</span>
          </div>
        )}
      </div>

      <div className="analysis-action-rail">
        <div
          ref={actionsRef}
          className={[
            'analysis-command-bar__actions',
            actionScrollEdges.overflow ? 'is-scrollable' : '',
            actionScrollEdges.overflow && !actionScrollEdges.atStart ? 'has-overflow-left' : '',
            actionScrollEdges.overflow && !actionScrollEdges.atEnd ? 'has-overflow-right' : '',
          ].join(' ')}
          aria-label={t('analysisBar.controlsRegion')}
          data-analysis-actions-overflow={horizontalOverflowLabel(actionScrollEdges)}
        >
          {onToggleCompact && (
            <button
              type="button"
              className="analysis-command-bar__button analysis-command-bar__button--collapse"
              onClick={onToggleCompact}
              aria-expanded={true}
              aria-label={t('analysisBar.hideDetails')}
              title={t('analysisBar.hideDetails')}
              data-analysis-expand="true"
            >
              <FaChevronUp size={12} aria-hidden="true" />
            </button>
          )}
          {showLiveToggle && (
            <button
              type="button"
              className={['analysis-command-bar__button', isAnalysisMode ? 'active' : ''].join(' ')}
              onClick={toggleAnalysisMode}
              aria-pressed={isAnalysisMode}
              title={liveAnalysisLabel}
              aria-label={liveAnalysisLabel}
            >
              <FaPlay size={12} aria-hidden="true" />
              <span>{liveButtonLabel}</span>
            </button>
          )}
          <button
            type="button"
            className={[
              'analysis-command-bar__button',
              fastReviewButton.state === 'running' ? 'danger active' : '',
              fastReviewButton.state === 'complete' ? 'active' : '',
            ].join(' ')}
            onClick={() => {
              if (isGameAnalysisRunning) stopGameAnalysis();
              else startFastGameAnalysis();
            }}
            disabled={fastReviewButton.disabled}
            title={fastReviewButton.title}
            aria-label={fastReviewButton.ariaLabel}
            data-analysis-fast-review-state={fastReviewButton.state}
          >
            {isGameAnalysisRunning ? <FaSquare size={12} aria-hidden="true" /> : <FaRobot size={12} aria-hidden="true" />}
            <span className="analysis-command-bar__label-full">{fastReviewButton.label}</span>
            <span className="analysis-command-bar__label-compact">{fastReviewCompactLabel}</span>
          </button>
          <button
            ref={depthButtonRef}
            type="button"
            className={['analysis-command-bar__button', liveVisits > ANALYSIS_MIN_VISITS ? 'active' : ''].join(' ')}
            onClick={toggleDepthPopover}
            disabled={isGameAnalysisRunning}
            data-analysis-live-depth="true"
            aria-haspopup="dialog"
            aria-expanded={depthPopoverOpen}
            aria-controls={depthPopoverOpen && !isGameAnalysisRunning ? depthPopoverId : undefined}
            title={
              isGameAnalysisRunning
                ? t('analysisBar.depth.locked')
                : depthTitle
            }
            aria-label={depthLabel}
          >
            <FaSearch size={12} aria-hidden="true" />
            <span>{depthChip}</span>
            {isPro && (
            <span
              className="analysis-command-bar__depth-meter"
              aria-hidden="true"
              data-analysis-live-depth-meter="true"
            >
              {liveVisitDepthSegments.map((segment) => (
                <span
                  key={segment.preset}
                  className={[
                    'analysis-command-bar__depth-meter-segment',
                    segment.active ? 'active' : '',
                  ].join(' ')}
                  data-analysis-live-depth-segment={segment.preset}
                />
              ))}
            </span>
            )}
          </button>
          <button
            type="button"
            className={['analysis-command-bar__button', analysisControls.analysisShowHints && !topMovesHiddenByPolicy ? 'active' : ''].join(' ')}
            onClick={() => toggleOverlay('analysisShowHints')}
            aria-pressed={analysisControls.analysisShowHints}
            disabled={topMovesHiddenByPolicy}
            title={topMovesToggleTitle}
          >
            <FaLayerGroup size={12} aria-hidden="true" />
            <span>{t('overlay.topMoves')}</span>
          </button>
          {isPro && (
          <button
            type="button"
            className={['analysis-command-bar__button', analysisControls.analysisShowHints && !topMovesHiddenByPolicy ? 'active' : ''].join(' ')}
            onClick={cycleTopMoveMetric}
            data-analysis-hint-metric="true"
            title={t('analysisBar.hintTitle')}
            aria-label={topMoveMetricAriaLabel}
          >
            <FaChartBar size={12} aria-hidden="true" />
            <span>{t('analysisBar.hintChip', { label: topMoveMetricLabel })}</span>
          </button>
          )}
          <button
            type="button"
            className={['analysis-command-bar__button', analysisControls.analysisShowPolicy ? 'active' : ''].join(' ')}
            onClick={() => toggleOverlay('analysisShowPolicy')}
            aria-pressed={analysisControls.analysisShowPolicy}
            title={heatmapToggleLabel}
          >
            <FaThLarge size={12} aria-hidden="true" />
            <span>{t('overlay.heatmap')}</span>
          </button>
          {isPro && (
          <button
            type="button"
            className={[
              'analysis-command-bar__button',
              analysisControls.analysisShowPolicy && policyHeatmapMetric !== 'policy' ? 'active' : '',
            ].join(' ')}
            onClick={cyclePolicyHeatmapMetric}
            data-analysis-policy-metric="true"
            title={t('analysisBar.mapTitle')}
            aria-label={policyHeatmapMetricAriaLabel}
          >
            <FaChartBar size={12} aria-hidden="true" />
            <span>{t('analysisBar.mapChip', { label: policyHeatmapMetricLabel })}</span>
          </button>
          )}
          <button
            type="button"
            className={['analysis-command-bar__button', analysisControls.analysisShowOwnership ? 'active' : ''].join(' ')}
            onClick={() => toggleOverlay('analysisShowOwnership')}
            aria-pressed={analysisControls.analysisShowOwnership}
            title={territoryToggleLabel}
          >
            <FaMap size={12} aria-hidden="true" />
            <span>{t('overlay.territory')}</span>
          </button>
          <button
            type="button"
            className={['analysis-command-bar__button', analysisControls.analysisShowSwing ? 'active' : ''].join(' ')}
            onClick={() => toggleOverlay('analysisShowSwing')}
            aria-pressed={analysisControls.analysisShowSwing}
            title={swingToggleLabel}
            data-analysis-swing-toggle="true"
          >
            <FaExchangeAlt size={12} aria-hidden="true" />
            <span>{t('overlay.swing')}</span>
          </button>
          <button
            type="button"
            className="analysis-command-bar__button"
            onClick={onOpenGameReport}
            title={gameReportLabel}
            aria-label={gameReportLabel}
          >
            <FaFileAlt size={12} aria-hidden="true" />
            <span>{t('home.action.report.short')}</span>
          </button>
          <button
            type="button"
            className="analysis-command-bar__button analysis-command-bar__button--dismiss"
            onClick={() => updateSettings({ showAnalysisBar: false })}
            // Named by its whole tooltip: a voice-control user says the words
            // they read on it, and the old shorter name left half of them out.
            title={t('analysisBar.dismiss')}
            aria-label={t('analysisBar.dismiss')}
          >
            <FaTimes size={12} aria-hidden="true" />
          </button>
        </div>
        {actionScrollEdges.overflow && (
          <button
            type="button"
            className="analysis-action-page"
            aria-label={t(actionScrollEdges.atEnd ? 'analysisBar.firstControls' : 'analysisBar.moreControls')}
            onClick={() => {
              const row = actionsRef.current;
              if (!row) return;
              // Align the next page to the first clipped action so its label
              // is fully readable, even with large type and localized labels.
              const right = row.getBoundingClientRect().right - 20;
              const clipped = Array.from(row.children).find(child => child.getBoundingClientRect().right > right);
              const delta = clipped ? clipped.getBoundingClientRect().left - row.getBoundingClientRect().left : 0;
              row.scrollLeft = actionScrollEdges.atEnd ? 0 : row.scrollLeft + (delta > 20 ? delta - 16 : row.clientWidth - 20);
            }}
          >
            {actionScrollEdges.atEnd ? <FaChevronLeft aria-hidden="true" /> : <FaChevronRight aria-hidden="true" />}
          </button>
        )}
      </div>

      {depthPopover}

      {isGameAnalysisRunning && gameProgress && (
        <div className="analysis-command-bar__progress-caption" title={gameProgress.title} aria-live="polite">
          {gameProgress.captionLabel}
        </div>
      )}

      {isGameAnalysisRunning && gameAnalysisTotal > 0 && (
        <div className="analysis-command-bar__progress" aria-hidden="true">
          <span
            className="analysis-command-bar__progress-fill"
            style={{ width: `${Math.min(100, Math.round((gameAnalysisDone / gameAnalysisTotal) * 100))}%` }}
          />
        </div>
      )}

      {gameAnalysisType === 'fast' && (
        <div className="analysis-command-bar__sr" aria-live="polite">
          {t('analysisBar.fastReviewProgress', { progress: gameProgress?.captionLabel ?? '' })}
        </div>
      )}
    </div>
  );
};

/**
 * The bar with its figures read from the store, so the shell that places it
 * does not re-render for every analysis update to pass them down.
 */
export const LiveAnalysisCommandBar: React.FC<Omit<AnalysisCommandBarProps, 'winRate' | 'scoreLead' | 'pointsLost'>> = (props) => {
  const evaluation = useLiveEvaluation();
  return <AnalysisCommandBar {...props} {...evaluation} />;
};
