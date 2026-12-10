import React from 'react';
import {
  FaRedoAlt,
  FaFileAlt,
  FaTrash,
  FaInfoCircle,
  FaSitemap,
  FaCircle,
  FaLayerGroup,
  FaThLarge,
  FaMap,
  FaCopy,
} from 'react-icons/fa';
import type { AnalysisControlsState } from './layout/types';
import type { AnalysisExperience } from '../types';
import { EngineStatusBadge } from './layout/ui';
import { useGameStore } from '../store/gameStore';
import { TenukiRow } from './TenukiRow';
import { RememberPositionButton } from './RememberPositionButton';
import { AnalysisModelNotice } from './AnalysisModelNotice';
import { evalColorToCss, getKaTrainEvalColors } from '../utils/katrainTheme';
import { DEFAULT_EVAL_THRESHOLDS } from '../utils/nodeAnalysis';
import {
  ANALYSIS_VISIT_PRESETS,
  clampAnalysisVisits,
  mergeVisitPresets,
  visitPresetLabel,
} from '../utils/visitPresets';
import { NO_VALUE, formatAnalysisScoreLead, summarizePointsLost, pointsLostExplanation } from '../utils/analysisSummary';
import { getCurrentNodeBestMoveSummary } from '../utils/bestMoveSummary';
import { areEngineHintsHidden } from '../utils/readFirst';
import { formatEvalThreshold, getEffectiveEvalThresholds } from '../utils/studentLevel';
import { getNextMoveQuality, getPlayedMoveQuality } from '../utils/playedMoveQuality';
import { setTimedNotification } from '../utils/timedNotification';
import { currentTranslator, useT } from '../i18n/useT';
import type { PlainMessageKey } from '../i18n/translate';
import { copyTextToClipboard } from '../utils/clipboard';
import { formatEngineErrorReport } from '../utils/engineDiagnostics';
import { formatEngineModelSource, getEngineStatusSummary } from '../utils/engineStatusSummary';
import { getCurrentLineNodes } from '../utils/branchNavigation';
import {
  isReportReadyAnalysis,
  summarizeAnalysisCoverage,
  type AnalysisCoverageSummary,
} from '../utils/analysisCoverage';
import { getFastMctsPanelButtonState } from '../utils/fastReviewButtonState';

interface AnalysisPanelProps {
  analysisControls: AnalysisControlsState;
  updateControls: (partial: Partial<AnalysisControlsState>) => void;
  statusText: string;
  engineDot: string;
  engineMeta: string;
  engineMetaTitle?: string;
  engineStatus: 'idle' | 'loading' | 'ready' | 'error';
  engineError: string | null;
  engineBackend: string | null;
  engineModelLabel: string | null;
  requestedBackend: string;
  modelUrl: string;
  isGameAnalysisRunning: boolean;
  gameAnalysisType: string | null;
  gameAnalysisDone: number;
  gameAnalysisTotal: number;
  startQuickGameAnalysis: () => void;
  startFastGameAnalysis: (opts?: { moveRange?: [number, number] | null }) => void;
  stopGameAnalysis: () => void;
  clearAnalysisCache: () => void;
  analysisCacheSize: number;
  onOpenGameAnalysis: () => void;
  onOpenGameReport: () => void;
  onChooseModel?: () => void;
  currentMoveNumber: number;
  winRate: number | null;
  scoreLead: number | null;
  pointsLost: number | null;
  compact?: boolean;
  /** Test/embedding override; the application normally uses the persisted setting. */
  analysisExperienceOverride?: AnalysisExperience;
}

type AnalysisOverlayControl = keyof AnalysisControlsState;
type QualityLegendItem = { label: string; range: string; color: string };
type AnalysisStatsActionsProps = {
  onOpenGameAnalysis: () => void;
  onOpenGameReport: () => void;
};
type AnalysisCoverageReadoutProps = {
  summary: AnalysisCoverageSummary;
  className: string;
  labelClassName?: string;
};

// The words the desktop sidebar's overlay toggles use, so both shells name
// an overlay alike. Swing has no toggle in this panel.
const ANALYSIS_OVERLAY_NAME_KEYS: Record<AnalysisOverlayControl, PlainMessageKey> = {
  analysisShowChildren: 'overlay.name.children',
  analysisShowEval: 'overlay.name.eval',
  analysisShowHints: 'overlay.name.hints',
  analysisShowPolicy: 'overlay.name.policy',
  analysisShowOwnership: 'overlay.name.ownership',
  analysisShowSwing: 'overlay.name.swing',
};

// Worst first, as the board's colour ladder runs.
const QUALITY_LEGEND_KEYS = [
  'moveQuality.label.blunder',
  'moveQuality.label.mistake',
  'moveQuality.label.inaccuracy',
  'dashboard.quality.slightLoss',
  'moveQuality.label.good',
  'moveQuality.label.best',
] as const satisfies ReadonlyArray<PlainMessageKey>;

function pointsSummaryClass(tone: ReturnType<typeof summarizePointsLost>['tone']): string {
  if (tone === 'success') return 'text-[var(--ui-success)]';
  if (tone === 'warning') return 'text-[var(--ui-warning)]';
  if (tone === 'danger') return 'text-[var(--ui-danger)]';
  return 'text-[var(--ui-text-muted)]';
}

export const AnalysisQualityLegend: React.FC<{ items: QualityLegendItem[] }> = ({ items }) => {
  const t = useT();
  return (
  <div
    id="analysis-quality-legend"
    className="border-b border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1.5 text-[0.6875rem]"
    data-analysis-quality-legend="true"
  >
    <div className="mb-1 flex items-center justify-between gap-2">
      <div className="font-semibold text-[var(--ui-text)]">{t('review.table.moveQuality')}</div>
      <div className="ui-text-faint">{t('phonePanel.legend.pointsLost')}</div>
    </div>
    <p className="mb-1 ui-text-faint">{pointsLostExplanation(t.locale)}</p>
    <div className="grid grid-cols-2 gap-x-2 gap-y-1">
      {items.map((item) => (
        <div key={item.label} className="flex min-w-0 items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 flex-none rounded-full border border-black/30"
            style={{ background: item.color }}
            aria-hidden="true"
          />
          <span className="truncate text-[var(--ui-text-muted)]">{item.label}</span>
          <span className="ml-auto font-mono text-[var(--ui-text)]">{item.range}</span>
        </div>
      ))}
    </div>
    <div className="mt-1.5 border-t border-[var(--ui-border)] pt-1.5" data-analysis-overlay-legend="true">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="font-semibold text-[var(--ui-text)]">{t('phonePanel.legend.overlays')}</div>
        <div className="ui-text-faint">{t('phonePanel.legend.boardColors')}</div>
      </div>
      <div className="grid grid-cols-3 gap-x-2 gap-y-1">
        <div className="min-w-0" data-analysis-overlay-legend-item="top-moves">
          <span className="mb-1 flex h-5 w-full items-center justify-center rounded border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] font-mono text-[0.625rem] text-[var(--ui-accent)]">
            1
          </span>
          <span className="block truncate text-[var(--ui-text-muted)]">{t('overlay.topMoves')}</span>
          <span className="block truncate font-mono text-[var(--ui-text)]">{t('phonePanel.legend.bestLines')}</span>
        </div>
        <div className="min-w-0" data-analysis-overlay-legend-item="policy">
          <span
            className="mb-1 block h-5 w-full rounded border border-[var(--ui-border)]"
            style={{ background: 'linear-gradient(90deg, rgba(16, 185, 129, 0.18), rgba(16, 185, 129, 0.85))' }}
            aria-hidden="true"
          />
          <span className="block truncate text-[var(--ui-text-muted)]">{t('phonePanel.legend.moveProb')}</span>
          <span className="block truncate font-mono text-[var(--ui-text)]">{t('phonePanel.legend.likelyMoves')}</span>
        </div>
        <div className="min-w-0" data-analysis-overlay-legend-item="territory">
          <span className="mb-1 grid h-5 w-full grid-cols-2 overflow-hidden rounded border border-[var(--ui-border)]" aria-hidden="true">
            <span className="bg-black/60" />
            <span className="bg-white/70" />
          </span>
          <span className="block truncate text-[var(--ui-text-muted)]">{t('overlay.territory')}</span>
          <span className="block truncate font-mono text-[var(--ui-text)]">{t('phonePanel.legend.owner')}</span>
        </div>
      </div>
    </div>
  </div>
  );
};

export const AnalysisStatsActions: React.FC<AnalysisStatsActionsProps> = ({
  onOpenGameAnalysis,
  onOpenGameReport,
}) => {
  const t = useT();
  // Cache size is surfaced by the clear-cache control elsewhere in the panel,
  // so this row only carries the Report / Analyze actions.
  return (
    <div
      className="col-span-full flex flex-wrap items-center gap-1.5 border-t border-[var(--ui-border)] pt-2"
      data-analysis-stats-actions="true"
    >
      <button
        type="button"
        className="panel-action-button"
        onClick={onOpenGameReport}
        title={t('dashboard.openReport')}
        aria-label={t('dashboard.openReport')}
      >
        <FaFileAlt size={11} aria-hidden="true" />
        <span>{t('phonePanel.report')}</span>
      </button>
      <button
        type="button"
        className="panel-action-button"
        onClick={onOpenGameAnalysis}
        title={t('phonePanel.analyzeTitle')}
        aria-label={t('phonePanel.analyzeLabel')}
      >
        <FaRedoAlt size={11} aria-hidden="true" />
        <span>{t('phonePanel.analyze')}</span>
      </button>
    </div>
  );
};

function analysisCoverageValueClass(tone: AnalysisCoverageSummary['tone']): string {
  if (tone === 'complete') return 'text-[var(--ui-success)]';
  if (tone === 'partial') return 'text-[var(--ui-warning)]';
  return 'text-[var(--ui-text-muted)]';
}

export const AnalysisCoverageReadout: React.FC<AnalysisCoverageReadoutProps> = ({
  summary,
  className,
  labelClassName = 'ui-text-faint',
}) => {
  const t = useT();
  return (
  <div
    className={className}
    title={summary.title}
    data-analysis-coverage="true"
    data-analysis-coverage-tone={summary.tone}
    aria-label={t('phonePanel.coverage.label', { state: summary.stateLabel, value: summary.valueLabel })}
  >
    <div className={labelClassName}>{t('phonePanel.coverage.analyzed')}</div>
    <div className={['font-mono text-sm', analysisCoverageValueClass(summary.tone)].join(' ')}>
      {summary.valueLabel}
    </div>
    <div className="mt-0.5 text-[0.625rem] font-semibold uppercase leading-tight tracking-wide ui-text-faint">
      {summary.stateLabel}
    </div>
  </div>
  );
};

export const AnalysisPanel: React.FC<AnalysisPanelProps> = ({
  analysisControls,
  updateControls,
  statusText,
  engineDot,
  engineMeta,
  engineMetaTitle,
  engineStatus,
  engineError,
  engineBackend,
  engineModelLabel,
  requestedBackend,
  modelUrl,
  isGameAnalysisRunning,
  gameAnalysisType,
  gameAnalysisDone,
  gameAnalysisTotal,
  startQuickGameAnalysis,
  startFastGameAnalysis,
  stopGameAnalysis,
  clearAnalysisCache,
  analysisCacheSize,
  onOpenGameAnalysis,
  onOpenGameReport,
  onChooseModel,
  currentMoveNumber,
  winRate,
  scoreLead,
  pointsLost,
  compact = false,
  analysisExperienceOverride,
}) => {
  const t = useT();
  const trainerTheme = useGameStore((state) => state.settings.trainerTheme);
  // The ladder scaled to the student's level: the legend has to describe the
  // colours the board is actually using.
  const trainerEvalThresholds = useGameStore((state) => getEffectiveEvalThresholds(state.settings));
  const katagoVisits = useGameStore((state) => state.settings.katagoVisits);
  const analysisExperience = useGameStore((state) => state.settings.analysisExperience);
  const isAnalysisMode = useGameStore((state) => state.isAnalysisMode);
  const currentNode = useGameStore((state) => state.currentNode);
  const treeVersion = useGameStore((state) => state.treeVersion);
  // Progress replaces this while the node's own record changes in place.
  const liveAnalysis = useGameStore((state) => state.analysisData);
  const activeBranchChildIds = useGameStore((state) => state.activeBranchChildIds);
  const updateSettings = useGameStore((state) => state.updateSettings);
  const [legendOpen, setLegendOpen] = React.useState(false);
  const [engineErrorCopied, setEngineErrorCopied] = React.useState(false);
  const [engineDetailsOpen, setEngineDetailsOpen] = React.useState(false);
  const isPro = (analysisExperienceOverride ?? analysisExperience) === 'pro';
  const engineSummary = React.useMemo(() => getEngineStatusSummary({
    status: engineStatus,
    error: engineError,
    requestedBackend,
    activeBackend: engineBackend,
    modelLabel: engineModelLabel,
    modelUrl,
    locale: t.locale,
  }), [engineBackend, engineError, engineModelLabel, engineStatus, modelUrl, requestedBackend, t.locale]);
  const activeBackend = engineBackend ?? requestedBackend;
  const qualityLegendItems = React.useMemo(() => {
    const colors = getKaTrainEvalColors(trainerTheme);
    const thresholds = (trainerEvalThresholds.length > 0
      ? trainerEvalThresholds
      : DEFAULT_EVAL_THRESHOLDS).map(formatEvalThreshold);
    const ranges = [
      `${thresholds[0]}+`,
      `${thresholds[1]}-${thresholds[0]}`,
      `${thresholds[2]}-${thresholds[1]}`,
      `${thresholds[3]}-${thresholds[2]}`,
      `${thresholds[4]}-${thresholds[3]}`,
      `0-${thresholds[4]}`,
    ];
    return QUALITY_LEGEND_KEYS.map((key, index) => ({
      label: t(key),
      range: t('dashboard.quality.range', { range: ranges[index]! }),
      color: evalColorToCss(colors[index] ?? colors[colors.length - 1]!),
    }));
  }, [t, trainerEvalThresholds, trainerTheme]);
  const liveVisits = React.useMemo(() => clampAnalysisVisits(katagoVisits), [katagoVisits]);
  const liveVisitPresets = React.useMemo(
    () => mergeVisitPresets(ANALYSIS_VISIT_PRESETS, liveVisits),
    [liveVisits]
  );
  const scoreLeadLabel = formatAnalysisScoreLead(scoreLead, t.locale);
  const pointsSummary = summarizePointsLost(pointsLost, t.locale);
  const currentLineNodes = getCurrentLineNodes(currentNode, activeBranchChildIds);
  const analysisCoverage = summarizeAnalysisCoverage(currentLineNodes, { locale: t.locale });
  const reportReadyCoverage = summarizeAnalysisCoverage(currentLineNodes, {
    isAnalyzed: (node) => isReportReadyAnalysis(node.analysis),
    locale: t.locale,
  });
  const fastMctsButton = getFastMctsPanelButtonState({
    isGameAnalysisRunning,
    gameAnalysisType,
    gameAnalysisDone,
    gameAnalysisTotal,
    analysisCoverage: reportReadyCoverage,
    locale: t.locale,
  });
  React.useEffect(() => {
    setEngineErrorCopied(false);
  }, [engineError]);
  const drillHidesAnswer = useGameStore((state) => areEngineHintsHidden(state, state.currentNode.id));
  const bestMoveSummary = React.useMemo(() => {
    // Node analysis mutates in place: treeVersion bumps when a search settles,
    // and the live result changes with every progress report before that.
    void treeVersion;
    void liveAnalysis;
    // A drill asking about this position is asking for this exact move.
    if (drillHidesAnswer) return null;
    return getCurrentNodeBestMoveSummary(currentNode, t.locale);
  }, [currentNode, drillHidesAnswer, liveAnalysis, t.locale, treeVersion]);
  const playedMoveQuality = React.useMemo(
    () => getPlayedMoveQuality(currentNode, pointsLost, t.locale),
    [currentNode, pointsLost, t.locale]
  );
  const nextMoveQuality = React.useMemo(
    () => getNextMoveQuality(currentNode, activeBranchChildIds, t.locale),
    [activeBranchChildIds, currentNode, t.locale]
  );
  const applyLiveVisits = React.useCallback((visits: number) => {
    const nextVisits = clampAnalysisVisits(visits);
    if (nextVisits === liveVisits) return;

    updateSettings({ katagoVisits: nextVisits });
    setTimedNotification(currentTranslator().plural('toast.liveDepth', nextVisits, { count: nextVisits }), 'info');
    if (isAnalysisMode) {
      window.setTimeout(() => {
        void useGameStore.getState().runAnalysis({ force: true, visits: nextVisits });
      }, 0);
    }
  }, [isAnalysisMode, liveVisits, updateSettings]);
  const copyEngineError = React.useCallback(async () => {
    if (!engineError) return;
    const ok = await copyTextToClipboard(formatEngineErrorReport({
      status: engineStatus,
      requestedBackend,
      activeBackend,
      modelLabel: engineModelLabel,
      modelUrl,
      error: engineError,
    }));
    setEngineErrorCopied(ok);
    setTimedNotification(currentTranslator()(ok ? 'toast.engineErrorCopied' : 'toast.engineErrorCopyFailed'), ok ? 'success' : 'error');
  }, [activeBackend, engineError, engineModelLabel, engineStatus, modelUrl, requestedBackend]);
  const overlayToggle = (
    control: AnalysisOverlayControl,
    label: string,
    icon: React.ReactNode,
    disabled = false
  ) => {
    const name = t(ANALYSIS_OVERLAY_NAME_KEYS[control]);
    const overlayActionLabel = analysisControls[control] ? t('overlay.hide', { name }) : t('overlay.show', { name });
    const topMovesHiddenByPolicy = control === 'analysisShowHints' && disabled;
    const overlayTitle = topMovesHiddenByPolicy ? t('overlay.hintsHidden') : overlayActionLabel;

    // No aria-label: the accessible name is the visible chip text, so voice
    // control can act on the word the user reads, and aria-pressed carries the
    // on/off state on its own.
    return (
      <button
        type="button"
        className={[
          'panel-action-button',
          analysisControls[control] ? 'active' : '',
        ].join(' ')}
        onClick={() => updateControls({ [control]: !analysisControls[control] })}
        aria-pressed={analysisControls[control]}
        disabled={disabled}
        title={overlayTitle}
      >
        {icon}
        <span>{label}</span>
      </button>
    );
  };
  const overlayToggleButtons = (
    <>
      {overlayToggle('analysisShowChildren', t('overlay.children'), <FaSitemap size={11} aria-hidden="true" />)}
      {overlayToggle('analysisShowEval', t('overlay.dots'), <FaCircle size={9} aria-hidden="true" />)}
      {overlayToggle(
        'analysisShowHints',
        t('overlay.topMoves'),
        <FaLayerGroup size={11} aria-hidden="true" />,
        analysisControls.analysisShowPolicy
      )}
      {overlayToggle('analysisShowPolicy', t('overlay.heatmap'), <FaThLarge size={11} aria-hidden="true" />)}
      {overlayToggle('analysisShowOwnership', t('overlay.territory'), <FaMap size={11} aria-hidden="true" />)}
    </>
  );
  const overlayToggles = (
    <div className="flex flex-wrap items-center gap-1.5" data-analysis-overlay-controls="true">
      {overlayToggleButtons}
    </div>
  );
  const clearCachedAnalysisLabel = t.plural('phonePanel.cache.clear', analysisCacheSize, { count: analysisCacheSize });
  const analysisCacheTitle = analysisCacheSize > 0
    ? isGameAnalysisRunning
      ? t('phonePanel.cache.stopFirst')
      : clearCachedAnalysisLabel
    : t('phonePanel.cache.empty');
  const analysisCacheLabel = analysisCacheSize > 0
    ? isGameAnalysisRunning
      ? t('phonePanel.cache.unavailable')
      : clearCachedAnalysisLabel
    : t('phonePanel.cache.empty');
  const analysisCacheControl = (
    <button
      type="button"
      className="panel-action-button"
      onClick={clearAnalysisCache}
      disabled={analysisCacheSize === 0 || isGameAnalysisRunning}
      title={analysisCacheTitle}
      aria-label={analysisCacheLabel}
    >
      <FaTrash size={11} aria-hidden="true" />
      <span className="tabular-nums">{analysisCacheSize > 0 ? analysisCacheSize : NO_VALUE}</span>
    </button>
  );
  const legendButton = (
    <button
      type="button"
      className={['panel-icon-button', legendOpen ? 'active' : ''].join(' ')}
      onClick={() => setLegendOpen((prev) => !prev)}
      title={legendOpen ? t('phonePanel.legend.hide') : t('phonePanel.legend.show')}
      aria-label={legendOpen ? t('phonePanel.legend.hide') : t('phonePanel.legend.show')}
      aria-expanded={legendOpen}
      aria-controls={legendOpen ? 'analysis-quality-legend' : undefined}
    >
      <FaInfoCircle size={12} aria-hidden="true" />
    </button>
  );
  const qualityLegend = legendOpen ? <AnalysisQualityLegend items={qualityLegendItems} /> : null;
  // Report / Analyze live in the toolbar here. The compact (toolbar-less)
  // panel used to carry them inline as well; they now sit under Review game's
  // More (`ReviewGameEntry`, in RightPanel), so the panel's one prominent
  // action is the guided review rather than a row of tools.
  const readoutGridStyle: React.CSSProperties = {
    gridTemplateColumns: 'repeat(auto-fit, minmax(4.75rem, 1fr))',
  };
  const renderBestMoveReadout = (className: string, labelClassName = 'ui-text-faint') =>
    bestMoveSummary ? (
      <div
        className={className}
        title={bestMoveSummary.title}
        data-analysis-panel-best-move="true"
      >
        <div className={labelClassName}>{t('phonePanel.readout.best')}</div>
        <div className="truncate font-mono text-sm text-[var(--ui-accent)]">
          {bestMoveSummary.moveLabel}
        </div>
        <div className="mt-0.5 truncate text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">
          {isPro ? bestMoveSummary.detailLabel : t('metrics.enginePick')}
        </div>
      </div>
    ) : null;
  const renderMoveQualityReadout = (className: string, labelClassName = 'ui-text-faint') => {
    const displayedMoveQuality = playedMoveQuality ?? nextMoveQuality;
    const qualityKind = playedMoveQuality ? 'played' : nextMoveQuality ? 'next' : 'quality';
    const toneClass = pointsSummaryClass(displayedMoveQuality?.tone ?? pointsSummary.tone);
    if (displayedMoveQuality) {
      return (
        <div
          className={className}
          title={qualityKind === 'next' ? t('phonePanel.readout.nextTitle', { title: displayedMoveQuality.title }) : displayedMoveQuality.title}
          data-analysis-move-quality={qualityKind}
          data-analysis-played-move={qualityKind === 'played' ? 'true' : undefined}
          data-analysis-next-move={qualityKind === 'next' ? 'true' : undefined}
        >
          <div className={labelClassName}>{qualityKind === 'next' ? t('phonePanel.readout.next') : t('metrics.played')}</div>
          <div className={['truncate font-mono text-sm', toneClass].join(' ')}>
            {displayedMoveQuality.playerLabel} {displayedMoveQuality.moveLabel}
          </div>
          {/* Value first: this line truncates in a quarter-width phone column,
              and "UNRANKED…" hid the points-lost figure the reader came for. */}
          <div className="mt-0.5 truncate text-[0.625rem] font-semibold uppercase tracking-wide ui-text-faint">
            {[displayedMoveQuality.valueLabel, displayedMoveQuality.rankLabel].filter((part) => part !== '-').join(' · ')}
          </div>
        </div>
      );
    }

    return (
      <div className={className} title={t('review.table.moveQuality')}>
        <div className={labelClassName}>{t('candidates.head.quality')}</div>
        <div className={['font-mono text-sm', toneClass].join(' ')}>
          {pointsSummary.label}
        </div>
      </div>
    );
  };
  /**
   * "Can I play elsewhere?" -- the question a player actually asks over the
   * board. The engine settles it by evaluating the same position after the side
   * to move passes, which hands the point to the opponent; the gap prices it.
   *
   * On demand rather than always-on: it costs a second full search, so it is a
   * button the reader presses, not another number that appears unbidden.
   */
  const renderMoveReadout = (className: string, labelClassName = 'ui-text-faint') => (
    <div className={className}>
      <div className={labelClassName}>{t('nav.move')}</div>
      <div className="font-mono text-sm text-[var(--ui-text)]">{currentMoveNumber}</div>
    </div>
  );
  const liveVisitPresetControls = (
    <div
      className={[
        !compact || engineDetailsOpen || engineSummary.isFallback || !!engineError
          ? 'mt-2 border-t border-[var(--ui-border)] pt-2'
          : '',
      ].join(' ')}
      data-analysis-live-visit-presets="true"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="text-[0.6875rem] font-semibold uppercase tracking-wide ui-text-faint">
          {t('dashboard.engine.depth')}
        </div>
      </div>
      <div className={['grid gap-1', compact ? 'grid-cols-4' : 'grid-cols-2'].join(' ')}>
        {liveVisitPresets.map((preset) => {
          const active = liveVisits === preset;
          return (
            <button
              key={preset}
              type="button"
              className={[
                'min-h-11 rounded-md border px-2 py-1 text-left transition-colors disabled:opacity-45 disabled:cursor-not-allowed',
                active
                  ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                  : 'border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]',
              ].join(' ')}
              onClick={() => applyLiveVisits(preset)}
              disabled={isGameAnalysisRunning}
              aria-pressed={active}
              title={isGameAnalysisRunning ? t('dashboard.engine.depthLocked') : t('dashboard.engine.setDepth', { count: preset })}
            >
              <span className="block font-mono text-xs">{preset}</span>
              <span className="block text-[0.625rem] font-semibold uppercase tracking-wide">
                {visitPresetLabel(preset, undefined, t.locale)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col min-h-0 analysis-panel-compact">
      <div className="panel-section-header">
        <EngineStatusBadge
          label={engineMeta}
          title={engineMetaTitle}
          dotClass={engineDot}
          tone={engineSummary.tone}
          variant="inline"
          showErrorTag={!!engineError}
          maxWidthClassName="max-w-[180px]"
        />
        {compact && isPro ? (
          <button
            type="button"
            className={['panel-icon-button ml-auto', engineDetailsOpen ? 'active' : ''].join(' ')}
            onClick={() => setEngineDetailsOpen((open) => !open)}
            title={engineDetailsOpen ? t('phonePanel.engineDetails.hide') : t('phonePanel.engineDetails.show')}
            aria-label={engineDetailsOpen ? t('phonePanel.engineDetails.hide') : t('phonePanel.engineDetails.show')}
            aria-expanded={engineDetailsOpen}
            aria-controls={!compact || engineDetailsOpen ? 'analysis-engine-details' : undefined}
          >
            <FaInfoCircle size={12} aria-hidden="true" />
          </button>
        ) : (
          // Activity, not engine state — only rendered when something is
          // happening, so the row never reads "Ready" twice.
          // One muted line: at body size a long toast message ("Loaded
          // "<title>"") wrapped to three lines of large type beside the badge.
          statusText && (
            <span
              className="ml-auto min-w-0 truncate text-xs ui-text-faint"
              title={statusText}
            >
              {statusText}
            </span>
          )
        )}
      </div>
      {isGameAnalysisRunning && gameAnalysisTotal > 0 && (
        <div className="panel-section-content border-b border-[var(--ui-border)]">
          <div className="h-2 rounded bg-[var(--ui-surface-2)] overflow-hidden">
            <div
              className="h-full bg-[var(--ui-accent)] opacity-70"
              style={{ width: `${Math.min(100, Math.round((gameAnalysisDone / gameAnalysisTotal) * 100))}%` }}
            />
          </div>
          <div className="mt-1 text-[0.6875rem] ui-text-faint">
            {t('phonePanel.progress', { done: gameAnalysisDone, total: gameAnalysisTotal })}
          </div>
        </div>
      )}
      <div className="panel-section-content border-b border-[var(--ui-border)]">
        <AnalysisModelNotice modelUrl={modelUrl} modelName={engineModelLabel} onChooseModel={onChooseModel} once />
        {isPro && (!compact || engineDetailsOpen) && (
          <div id="analysis-engine-details" data-analysis-engine-details="true">
            {/* State and backend are the badge above (its label is exactly
                "state · backend"), so this grid only carries what the badge omits. */}
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[0.6875rem]">
              <div>
                <div className="ui-text-faint">{t('dashboard.engine.model')}</div>
                <div className="text-[var(--ui-text)] truncate" title={engineModelLabel ?? modelUrl}>
                  {engineModelLabel ?? t('engine.backend.notLoaded')}
                </div>
              </div>
              <div>
                <div className="ui-text-faint">{t('dashboard.engine.source')}</div>
                <div className="text-[var(--ui-text)]">{formatEngineModelSource(engineSummary.modelSource, t.locale)}</div>
              </div>
            </div>
            {engineSummary.reasonLabel && (
              <div className="mt-2 text-[0.6875rem] ui-text-faint" data-engine-reason="true">
                {engineSummary.reasonLabel}
              </div>
            )}
          </div>
        )}
        {engineSummary.isFallback && (
          <div className={[compact && !engineDetailsOpen ? '' : 'mt-2', 'text-[0.6875rem] text-[var(--ui-warning)]'].join(' ')}>
            {t('phonePanel.engineFallback', {
              requested: engineSummary.requestedBackendLabel,
              active: engineSummary.activeBackendLabel,
            })}
          </div>
        )}
        {engineError && (
          <div className="mt-2 rounded border border-[var(--ui-danger)] bg-[var(--ui-danger-soft)] p-2 text-[0.6875rem] text-[var(--ui-danger)]">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 break-words">{engineError}</div>
              <button
                type="button"
                className="panel-icon-button ui-danger-soft shrink-0"
                onClick={() => void copyEngineError()}
                title={t('phonePanel.copyEngineError')}
                aria-label={t('phonePanel.copyEngineError')}
              >
                <FaCopy aria-hidden="true" />
              </button>
            </div>
            {engineErrorCopied && (
              <div className="mt-1 font-semibold text-[var(--ui-danger)]">{t('toast.copiedShort')}</div>
            )}
          </div>
        )}
        {isPro && liveVisitPresetControls}
      </div>
      {!compact && (
        <div className="panel-toolbar">
          <button type="button"
            className={[
              'panel-action-button',
              isGameAnalysisRunning && gameAnalysisType === 'quick' ? 'danger active' : '',
            ].join(' ')}
            onClick={() => {
              if (isGameAnalysisRunning && gameAnalysisType === 'quick') stopGameAnalysis();
              else startQuickGameAnalysis();
            }}
            title={
              isGameAnalysisRunning && gameAnalysisType === 'quick'
                ? t('phonePanel.quickGraph.stop')
                : t('phonePanel.quickGraph.title')
            }
            aria-label={
              isGameAnalysisRunning && gameAnalysisType === 'quick'
                ? t('phonePanel.quickGraph.stop')
                : t('dashboard.quickGraphLabel')
            }
          >
            {isGameAnalysisRunning && gameAnalysisType === 'quick'
              ? t('phonePanel.quickGraph.stopProgress', { done: gameAnalysisDone, total: gameAnalysisTotal })
              : t('tools.quickGraph')}
          </button>
          <button type="button"
            className={[
              'panel-action-button',
              fastMctsButton.state === 'running' ? 'danger active' : '',
              fastMctsButton.state === 'complete' ? 'active' : '',
            ].join(' ')}
            onClick={() => {
              if (fastMctsButton.state === 'running') stopGameAnalysis();
              else startFastGameAnalysis();
            }}
            disabled={fastMctsButton.disabled}
            title={fastMctsButton.title}
            aria-label={fastMctsButton.ariaLabel}
            data-analysis-panel-fast-review-state={fastMctsButton.state}
          >
            {fastMctsButton.label}
          </button>
          <button type="button"
            className="panel-action-button danger"
            onClick={stopGameAnalysis}
            disabled={!isGameAnalysisRunning}
            title={t('dashboard.stopGameAnalysis')}
            aria-label={t('dashboard.stopGameAnalysis')}
          >
            {t('tools.stop')}
          </button>
          {analysisCacheControl}
          {overlayToggles}
          <div className="ml-auto flex items-center gap-2 text-xs">
            {legendButton}
            <button type="button"
              className="panel-icon-button"
              onClick={onOpenGameAnalysis}
              title={t('phonePanel.reanalyzeTitle')}
              aria-label={t('phonePanel.reanalyzeLabel')}
            >
              <FaRedoAlt size={12} />
            </button>
            <button type="button"
              className="panel-icon-button"
              onClick={onOpenGameReport}
              title={t('phonePanel.reportTitle')}
              aria-label={t('dashboard.openReport')}
            >
              <FaFileAlt size={12} />
            </button>
          </div>
        </div>
      )}
      {!compact && qualityLegend}

      <div className="panel-section-content">
        {compact ? (
          <div className="space-y-1.5">
            {/* Five toggles and the cache/legend pair, on a fixed three-column
                matrix. Wrapped by natural width they rearranged with the phone:
                3+2 at 390px, 4+1 at 430 — Heatmap and Territory swapping rows
                between one handset and the next — and 3+2+1 at 320, where the
                third row cost a band of the panel. Fixed columns hold every
                control in one place and fit 320px in two rows. */}
            <div className="analysis-overlay-grid" data-analysis-overlay-controls="true">
              {overlayToggleButtons}
              <div className="analysis-overlay-grid-tail">
                {analysisCacheControl}
                {legendButton}
              </div>
            </div>
            {qualityLegend}
            <div className="grid gap-1" style={readoutGridStyle}>
              {renderMoveReadout('min-w-0 px-2 py-1', 'text-[0.6875rem] ui-text-faint')}
              {renderBestMoveReadout('min-w-0 px-2 py-1', 'text-[0.6875rem] ui-text-faint')}
              {renderMoveQualityReadout('min-w-0 px-2 py-1', 'text-[0.6875rem] ui-text-faint')}
              <div className="px-2 py-1">
                <div className="text-[0.6875rem] ui-text-faint">{t('metrics.blackWin')}</div>
                <div className="font-mono text-sm text-[var(--ui-success)]">
                  {typeof winRate === 'number' ? `${(winRate * 100).toFixed(1)}%` : NO_VALUE}
                </div>
              </div>
              <div className="px-2 py-1">
                <div className="text-[0.6875rem] ui-text-faint">{t('metrics.score')}</div>
                <div className="font-mono text-sm text-[var(--ui-warning)]">
                  {scoreLeadLabel}
                </div>
              </div>
              <AnalysisCoverageReadout
                summary={analysisCoverage}
                className="px-2 py-1"
                labelClassName="text-[0.6875rem] ui-text-faint"
              />
            </div>
          </div>
        ) : (
          <div className="grid gap-1" style={readoutGridStyle}>
            {renderMoveReadout('min-w-0 px-2 py-1', 'text-[0.6875rem] ui-text-faint')}
            {renderBestMoveReadout('min-w-0 px-2 py-1', 'text-[0.6875rem] ui-text-faint')}
            {renderMoveQualityReadout('min-w-0 px-2 py-1', 'text-[0.6875rem] ui-text-faint')}
            <div className="px-2 py-1">
              <div className="text-[0.6875rem] ui-text-faint">{t('metrics.blackWin')}</div>
              <div className="font-mono text-sm text-[var(--ui-success)]">
                {typeof winRate === 'number' ? `${(winRate * 100).toFixed(1)}%` : NO_VALUE}
              </div>
            </div>
            <div className="px-2 py-1">
              <div className="text-[0.6875rem] ui-text-faint">{t('metrics.score')}</div>
              <div className="font-mono text-sm text-[var(--ui-warning)]">
                {scoreLeadLabel}
              </div>
            </div>
            <AnalysisCoverageReadout
              summary={analysisCoverage}
              className="px-2 py-1"
              labelClassName="text-[0.6875rem] ui-text-faint"
            />
          </div>
        )}
        <TenukiRow trailing={<RememberPositionButton variant="panel" />} />
      </div>
    </div>
  );
};
