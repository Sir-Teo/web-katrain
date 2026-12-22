import React, { useMemo, useRef, useState } from 'react';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../store/gameStore';
import { requestGuidedReview } from '../store/reviewNetworkStore';
import { getCurrentLineNodes } from '../utils/branchNavigation';
import { smoothAnalysisGraphValues } from '../utils/analysisSmoothing';
import { getKaTrainEvalColors } from '../utils/katrainTheme';
import { computeNodePointsLost, DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from '../utils/nodeAnalysis';
import { isGraphKeyboardNavigationKey, nextGraphKeyboardIndex } from '../utils/graphKeyboard';
import { hasVisibleGraphData } from '../utils/graphDataAvailability';
import { indexAtGraphX } from '../utils/graphScrub';
import { computeMoveTimes, formatMoveTime } from '../utils/moveTimes';
import { getScoreWinrateGraphTheme } from '../utils/scoreWinrateGraphTheme';
import { useResolvedUiTheme } from '../hooks/useResolvedUiTheme';
import { formatAnalysisScoreLead } from '../utils/analysisSummary';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import { getLayoutSurfaces } from '../utils/layoutPreset';
import { useT } from '../i18n/useT';
import { translate } from '../i18n/translate';
import type { AppLocaleId } from '../types';

const SCORE_GRANULARITY = 5;
const WINRATE_GRANULARITY = 10;
const MIN_QUALITY_MARKER_LOSS = 0.5;
/**
 * The time bars live in a band at the foot of the graph. Both other series are
 * anchored to the vertical centre, so keeping time out of that half stops a
 * spiky magnitude from reading as a swing in the evaluation.
 */
const TIME_BAND_HEIGHT = 34;

function computeSymmetricScale(values: number[], granularity: number): number {
  const finite = values.filter((v) => Number.isFinite(v));
  const min = finite.length > 0 ? Math.min(...finite) : 0;
  const max = finite.length > 0 ? Math.max(...finite) : 0;
  const absMax = Math.max(-min, max);
  return Math.max(Math.ceil(absMax / granularity), 1) * granularity;
}

function buildPath(args: { values: number[]; xScale: number; yOf: (v: number) => number }): string {
  const { values, xScale, yOf } = args;
  let d = '';
  let started = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      started = false;
      continue;
    }
    const x = i * xScale;
    const y = yOf(v);
    if (!started) {
      d += `M ${x.toFixed(2)} ${y.toFixed(2)}`;
      started = true;
    } else {
      d += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
    }
  }
  return d;
}

function lastFinite(values: number[]): number {
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i]!;
    if (Number.isFinite(v)) return v;
  }
  return 0;
}

function rgba(color: readonly [number, number, number, number], alphaOverride?: number): string {
  const a = typeof alphaOverride === 'number' ? alphaOverride : color[3];
  return `rgba(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(color[2] * 255)}, ${a})`;
}

function formatPointLoss(pointsLost: number, locale: AppLocaleId): string {
  return pointsLost < 0
    ? translate(locale, 'graph.panel.gain', { points: Math.abs(pointsLost).toFixed(1) })
    : translate(locale, 'graph.panel.loss', { points: pointsLost.toFixed(1) });
}

const ScoreWinrateGraphView: React.FC<{
  showScore: boolean;
  showWinrate: boolean;
  /** Per-move thinking time from the SGF clock, drawn as bars along the foot. */
  showTime?: boolean;
  range?: { start: number; end: number } | null;
}> = ({ showScore, showWinrate, showTime = false, range = null }) => {
  const {
    currentNode,
    rootNode,
    activeBranchChildIds,
    jumpToNode,
    trainerTheme,
    uiTheme,
    trainerEvalThresholds,
    trainerShowDots,
    treeVersion,
    liveAnalysis,
    gameAnalysisDone,
    gameAnalysisTotal,
    isGameAnalysisRunning,
    startFastGameAnalysis,
    analysisShortcuts,
  } = useGameStore(
    (state) => ({
      currentNode: state.currentNode,
      rootNode: state.rootNode,
      activeBranchChildIds: state.activeBranchChildIds,
      jumpToNode: state.jumpToNode,
      trainerTheme: state.settings.trainerTheme,
      uiTheme: state.settings.uiTheme,
      trainerEvalThresholds: getEffectiveEvalThresholds(state.settings),
      trainerShowDots: state.settings.trainerShowDots,
      treeVersion: state.treeVersion,
      // The current position's point moves with every progress report, before
      // the search settles and the tree's version follows.
      liveAnalysis: state.analysisData,
      gameAnalysisDone: state.gameAnalysisDone,
      gameAnalysisTotal: state.gameAnalysisTotal,
      isGameAnalysisRunning: state.isGameAnalysisRunning,
      startFastGameAnalysis: state.startFastGameAnalysis,
      analysisShortcuts: getLayoutSurfaces(state.settings.layoutPreset).analysisShortcuts,
    }),
    shallow
  );
  const t = useT();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // KaTrain-style graph: show the whole mainline for the current branch.
  const { nodes, highlightedIndex } = useMemo(() => {
    void treeVersion;
    void gameAnalysisDone;
    const lineNodes = getCurrentLineNodes(currentNode, activeBranchChildIds);
    const currentIndex = lineNodes.findIndex((node) => node.id === currentNode.id);

    return { nodes: lineNodes, highlightedIndex: Math.max(0, currentIndex) };
  }, [activeBranchChildIds, currentNode, treeVersion, gameAnalysisDone]);

  const { displayNodes, highlighted, rangeOffset } = useMemo(() => {
    if (nodes.length === 0) return { displayNodes: nodes, highlighted: 0, rangeOffset: 0 };
    if (!range) return { displayNodes: nodes, highlighted: Math.max(0, highlightedIndex), rangeOffset: 0 };
    // The range is in move numbers, so pick nodes by move number. Slicing the
    // line by position shifted every phase by one move per setup or comment
    // node before it: the opening ended at move 14 and the middle began at 15.
    // A line's move numbers never go down, so the matches are one run.
    const first = nodes.findIndex((node) => node.gameState.moveHistory.length >= range.start);
    // A phase the game never reached has no moves to draw. Falling back to
    // the last node plotted a move from the phase before, with its marker.
    if (first < 0) return { displayNodes: [] as typeof nodes, highlighted: 0, rangeOffset: 0 };
    let last = first;
    while (last + 1 < nodes.length && nodes[last + 1]!.gameState.moveHistory.length <= range.end) last += 1;
    const sliced = nodes.slice(first, last + 1);
    const adjusted = Math.min(Math.max(0, highlightedIndex - first), Math.max(0, sliced.length - 1));
    return { displayNodes: sliced, highlighted: adjusted, rangeOffset: first };
  }, [highlightedIndex, nodes, range]);

  const width = 300;
  const height = 100;

  const { scoreValues, winrateValues } = useMemo(() => {
    void treeVersion;
    void liveAnalysis;
    void gameAnalysisDone;
    const scores: number[] = [];
    const winrates: number[] = [];
    for (const node of displayNodes) {
      scores.push(node.analysis?.rootScoreLead ?? Number.NaN);
      const rawWin = node.analysis?.rootWinRate;
      winrates.push(typeof rawWin === 'number' ? (rawWin - 0.5) * 100 : Number.NaN);
    }
    return { scoreValues: scores, winrateValues: winrates };
  }, [displayNodes, liveAnalysis, treeVersion, gameAnalysisDone]);

  const smoothedScoreValues = useMemo(() => smoothAnalysisGraphValues(scoreValues), [scoreValues]);
  const smoothedWinrateValues = useMemo(() => smoothAnalysisGraphValues(winrateValues), [winrateValues]);

  /**
   * Thinking time is derived over the *whole* line, not over `displayNodes`.
   * Each figure is a difference against that player's previous reading, so a
   * windowed range that started mid-game would otherwise lose the first move of
   * each colour. Keying by node id re-aligns the full-line result to the window.
   */
  const timeValues = useMemo(() => {
    if (!showTime) return [];
    const byNodeId = new Map<string, number>();
    for (const entry of computeMoveTimes(nodes, rootNode.properties)) {
      if (entry.secondsSpent !== null) byNodeId.set(entry.nodeId, entry.secondsSpent);
    }
    return displayNodes.map((node) => byNodeId.get(node.id) ?? Number.NaN);
  }, [displayNodes, nodes, rootNode.properties, showTime]);

  const timeScale = useMemo(() => {
    const finite = timeValues.filter((v) => Number.isFinite(v));
    return finite.length > 0 ? Math.max(...finite, 1) : 1;
  }, [timeValues]);

  const hasGraphData = hasVisibleGraphData({
    showScore,
    showWinrate,
    scoreValues: smoothedScoreValues,
    winrateValues: smoothedWinrateValues,
    showTime,
    timeValues,
  });
  const hasAnySeriesData = hasGraphData || hasVisibleGraphData({
    showScore: true,
    showWinrate: true,
    scoreValues: smoothedScoreValues,
    winrateValues: smoothedWinrateValues,
    showTime: true,
    timeValues,
  });
  const emptyStateId = React.useId();

  const scoreScale = useMemo(() => computeSymmetricScale(smoothedScoreValues, SCORE_GRANULARITY), [smoothedScoreValues]);
  const winrateScale = useMemo(() => computeSymmetricScale(smoothedWinrateValues, WINRATE_GRANULARITY), [smoothedWinrateValues]);

  const count = displayNodes.length;
  const xScale = width / Math.max(count - 1, 15);

  const yScore = (v: number): number => height / 2 - (v / scoreScale) * (height / 2);
  const yWin = (v: number): number => height / 2 - (v / winrateScale) * (height / 2);

  const scorePath = useMemo(
    () =>
      buildPath({
        values: smoothedScoreValues,
        xScale,
        yOf: (v) => height / 2 - (v / scoreScale) * (height / 2),
      }),
    [smoothedScoreValues, xScale, scoreScale]
  );
  const winratePath = useMemo(
    () =>
      buildPath({
        values: smoothedWinrateValues,
        xScale,
        yOf: (v) => height / 2 - (v / winrateScale) * (height / 2),
      }),
    [smoothedWinrateValues, xScale, winrateScale]
  );

  const evalColors = useMemo(() => getKaTrainEvalColors(trainerTheme), [trainerTheme]);
  const resolvedUiTheme = useResolvedUiTheme(uiTheme);
  const graphTheme = useMemo(() => getScoreWinrateGraphTheme(resolvedUiTheme), [resolvedUiTheme]);
  const evalThresholds = trainerEvalThresholds?.length ? trainerEvalThresholds : DEFAULT_EVAL_THRESHOLDS;
  const qualityMarkers = useMemo(() => {
    void treeVersion;
    void liveAnalysis;
    void gameAnalysisDone;
    return displayNodes
      .map((node, index) => {
        // No skip for index 0: in a phase-limited graph that is the phase's
        // first move, which went unmarked. The root has no move, and
        // computeNodePointsLost already returns null for it.
        const rawPointsLost = computeNodePointsLost(node);
        if (typeof rawPointsLost !== 'number' || !Number.isFinite(rawPointsLost)) return null;
        const pointsLost = Math.max(0, rawPointsLost);
        if (pointsLost <= MIN_QUALITY_MARKER_LOSS) return null;
        const cls = getEvaluationClass(pointsLost, evalThresholds, evalColors.length);
        if (trainerShowDots?.[cls] === false) return null;
        return {
          index,
          moveNumber: node.gameState.moveHistory.length,
          x: index * xScale,
          y: height - 7,
          pointsLost,
          color: rgba(evalColors[cls]!, 0.92),
          radius: Math.min(5, 2.2 + Math.sqrt(pointsLost) * 0.55),
        };
      })
      .filter((marker): marker is NonNullable<typeof marker> => marker !== null);
  }, [displayNodes, evalColors, evalThresholds, gameAnalysisDone, liveAnalysis, trainerShowDots, treeVersion, xScale]);

  const indexAtClientX = (clientX: number): number | null => {
    if (!hasGraphData || !svgRef.current) return null;
    const rect = svgRef.current.getBoundingClientRect();
    return indexAtGraphX({ clientX, left: rect.left, width: rect.width, count, span: Math.max(count - 1, 15) });
  };

  /**
   * Dragging along the graph previews as it goes, on a finger as well as a
   * pointer.
   *
   * It listened for mouse events only. A tap still worked, because a mobile
   * browser synthesises a mousemove before the click -- but the gesture this
   * graph is shaped for, running along it to scan the game, did nothing on a
   * touch screen, and the preview a hover gives was unreachable there.
   *
   * A mouse previews on movement alone, as it did. A finger has to be down:
   * there is no hovering, and previewing whatever the page happened to scroll
   * under would be noise. `touch-action: pan-y` on the box is what makes the
   * drag arrive at all -- without it the browser claims the horizontal gesture
   * -- while leaving the vertical scroll of the panel around it alone.
   */
  const [isScrubbing, setIsScrubbing] = useState(false);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    const index = indexAtClientX(e.clientX);
    if (index === null) return;
    setIsScrubbing(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setHoverIndex(index);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' && !isScrubbing) return;
    const index = indexAtClientX(e.clientX);
    if (index !== null) setHoverIndex(index);
  };

  const endScrub = (e: React.PointerEvent) => {
    if (!isScrubbing) return;
    setIsScrubbing(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    // Land on wherever the finger left off, then hand the marker back to the
    // current move -- there is no pointer resting on a touch screen for the
    // preview to belong to.
    if (hoverIndex !== null && displayNodes[hoverIndex]) jumpToNode(displayNodes[hoverIndex]);
    setHoverIndex(null);
  };

  /**
   * The browser took the gesture -- the finger moved along pan-y and the page
   * scrolled. That is not a choice of move: landing on where the finger first
   * touched sent a scroll that started on the graph to move 4 of 16.
   */
  const cancelScrub = (e: React.PointerEvent) => {
    if (!isScrubbing) return;
    setIsScrubbing(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setHoverIndex(null);
  };

  const handlePointerLeave = () => {
    if (isScrubbing) return;
    setHoverIndex(null);
  };

  const handleClick = () => {
    if (hasGraphData && hoverIndex !== null && displayNodes[hoverIndex]) jumpToNode(displayNodes[hoverIndex]);
  };

  const clampedHighlighted = Math.min(Math.max(0, highlighted), Math.max(0, count - 1));
  const currentX = clampedHighlighted * xScale;
  const activeGraphIndex = hoverIndex ?? clampedHighlighted;
  // Slider value stays positional, but every human-readable "Move N" label is
  // derived from the node's played-move count so it matches the stone grid,
  // game report, and stone-click jumps even when setup or annotation nodes
  // occupy line positions.
  const nodeMoveNumber = (node?: (typeof displayNodes)[number]): number =>
    node ? node.gameState.moveHistory.length : 0;
  const activeSliderValue = activeGraphIndex + rangeOffset;
  const activeMoveLabel = t('graph.panel.move', { move: nodeMoveNumber(displayNodes[activeGraphIndex]) });

  const handleFocus = () => {
    if (hasGraphData && count > 0) setHoverIndex((index) => index ?? clampedHighlighted);
  };

  const handleBlur = () => setHoverIndex(null);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!hasGraphData) return;
    if (event.key === 'Enter' || event.key === ' ') {
      if (hoverIndex !== null && displayNodes[hoverIndex]) {
        event.preventDefault();
        event.stopPropagation();
        jumpToNode(displayNodes[hoverIndex]);
      }
      return;
    }

    if (!isGraphKeyboardNavigationKey(event.key)) return;
    const navigationKey = event.key;
    event.preventDefault();
    event.stopPropagation();
    setHoverIndex((index) =>
      nextGraphKeyboardIndex({
        key: navigationKey,
        currentIndex: index,
        highlightedIndex: clampedHighlighted,
        count,
      })
    );
  };

  const currentScore = Number.isFinite(smoothedScoreValues[clampedHighlighted]!)
    ? smoothedScoreValues[clampedHighlighted]!
    : lastFinite(smoothedScoreValues);
  const currentWin = Number.isFinite(smoothedWinrateValues[clampedHighlighted]!)
    ? smoothedWinrateValues[clampedHighlighted]!
    : lastFinite(smoothedWinrateValues);

  // A clock alone makes the graph, and with no win rate or score behind it
  // their dots sat on "Jigo", their scale was labelled, and the tooltip read
  // "50.0% - B+0.0". Each series is drawn and read only where it has values.
  const hasScoreSeries = smoothedScoreValues.some((value) => Number.isFinite(value));
  const hasWinrateSeries = smoothedWinrateValues.some((value) => Number.isFinite(value));
  const showScoreSeries = showScore && hasScoreSeries;
  const showWinrateSeries = showWinrate && hasWinrateSeries;

  const currentScoreY = yScore(currentScore);
  const currentWinY = yWin(currentWin);

  const hoverX = hoverIndex !== null ? hoverIndex * xScale : 0;
  const hoverScore = hoverIndex !== null ? (Number.isFinite(smoothedScoreValues[hoverIndex]!) ? smoothedScoreValues[hoverIndex]! : lastFinite(smoothedScoreValues.slice(0, hoverIndex + 1))) : 0;
  const hoverWin = hoverIndex !== null ? (Number.isFinite(smoothedWinrateValues[hoverIndex]!) ? smoothedWinrateValues[hoverIndex]! : lastFinite(smoothedWinrateValues.slice(0, hoverIndex + 1))) : 0;
  const hoverScoreY = yScore(hoverScore);
  const hoverWinY = yWin(hoverWin);

  const hoverNode = hoverIndex !== null && displayNodes[hoverIndex] ? displayNodes[hoverIndex]! : undefined;
  const hoverPointsLost = hoverNode ? computeNodePointsLost(hoverNode) : null;
  const hoverLossText =
    typeof hoverPointsLost === 'number' && Number.isFinite(hoverPointsLost) && Math.abs(hoverPointsLost) > 0.05
      ? formatPointLoss(hoverPointsLost, t.locale)
      : '';
  // Only this move's own readings: carrying the last analysed move's values
  // forward put them under a later move's number.
  // The text reads the move's own values. The smoothed series draws the line,
  // but it averages each point with the one before: a move from B+10 to W+10
  // was captioned "50.0% - B+0.0" while the panel said W+10.
  const rawHoverScore = hoverIndex !== null ? scoreValues[hoverIndex] : undefined;
  const rawHoverWin = hoverIndex !== null ? winrateValues[hoverIndex] : undefined;
  const hoverHasScore = typeof rawHoverScore === 'number' && Number.isFinite(rawHoverScore);
  const hoverHasWin = typeof rawHoverWin === 'number' && Number.isFinite(rawHoverWin);
  const hoverMetricsText = [
    showWinrate && hoverHasWin ? `${(50 + rawHoverWin).toFixed(1)}%` : '',
    showScore && hoverHasScore ? formatAnalysisScoreLead(rawHoverScore, t.locale) : '',
  ].filter(Boolean).join(' - ');
  const hoverSeconds = hoverIndex !== null ? timeValues[hoverIndex] : undefined;
  const hoverTimeText =
    showTime && typeof hoverSeconds === 'number' && Number.isFinite(hoverSeconds)
      ? formatMoveTime(hoverSeconds, t.locale)
      : '';
  const hoverTooltip =
    hoverIndex !== null
      ? [t('graph.panel.move', { move: nodeMoveNumber(hoverNode) }), hoverMetricsText, hoverTimeText, hoverLossText]
          .filter(Boolean)
          .join(' · ')
      : '';

  return (
    <div
      className={[
        'w-full h-full relative border border-[var(--ui-border)] rounded overflow-hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)]',
        hasGraphData ? 'cursor-crosshair' : 'cursor-default',
      ].join(' ')}
      role={hasGraphData ? 'slider' : 'region'}
      tabIndex={hasGraphData ? 0 : -1}
      aria-label={
        hasGraphData
          ? t('graph.panel.sliderLabel')
          : t('graph.panel.emptyLabel')
      }
      aria-valuemin={hasGraphData ? rangeOffset : undefined}
      aria-valuemax={hasGraphData ? rangeOffset + Math.max(0, count - 1) : undefined}
      aria-valuenow={hasGraphData ? activeSliderValue : undefined}
      // Slider attributes only on the slider; an empty graph is a region, and
      // its state is read from the empty-state text it is described by.
      aria-valuetext={hasGraphData ? (hoverTooltip || activeMoveLabel) : undefined}
      aria-describedby={hasGraphData ? undefined : emptyStateId}
      data-analysis-score-winrate-graph="true"
      data-analysis-graph-has-data={hasGraphData ? 'true' : 'false'}
      style={{ ...graphTheme.boxStyle, touchAction: hasGraphData ? 'pan-y' : undefined }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endScrub}
      onPointerCancel={cancelScrub}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <svg ref={svgRef} width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        {/* Thinking time, behind the evaluation lines. Bars rather than a line:
            time is spiky and has a meaningful zero, and a line between a
            two-second move and an eight-minute one implies a trend that is not
            there. Gaps are moves the SGF does not determine a time for. */}
        {showTime && timeValues.map((seconds, index) => {
          if (!Number.isFinite(seconds)) return null;
          const barHeight = Math.max(0.6, (seconds / timeScale) * TIME_BAND_HEIGHT);
          return (
            <line
              key={`t${index}`}
              x1={index * xScale}
              x2={index * xScale}
              y1={height}
              y2={height - barHeight}
              stroke={graphTheme.timeColor}
              strokeWidth="1.4"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        {/* Lines */}
        {showScore && (
          <path
            d={scorePath}
            fill="none"
            stroke={graphTheme.scoreColor}
            strokeWidth="1.1"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {showWinrate && (
          <path
            d={winratePath}
            fill="none"
            stroke={graphTheme.winrateColor}
            strokeWidth="1.1"
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* Move quality markers */}
        {qualityMarkers.length > 0 && (
          <g aria-label={t('graph.panel.qualityMarkers')}>
            {qualityMarkers.map((marker) => (
              <circle
                key={`quality-${marker.index}`}
                cx={marker.x}
                cy={marker.y}
                r={marker.radius}
                fill={marker.color}
                stroke={graphTheme.qualityMarkerStroke}
                strokeWidth="0.7"
                vectorEffect="non-scaling-stroke"
                data-move-quality="true"
              >
                <title>
                  {t('graph.panel.markerTitle', {
                    move: marker.moveNumber,
                    loss: formatPointLoss(marker.pointsLost, t.locale),
                  })}
                </title>
              </circle>
            ))}
          </g>
        )}

        {/* Current dot */}
        {showScoreSeries && <circle cx={currentX} cy={currentScoreY} r="3" fill={graphTheme.dotColor} stroke="none" />}
        {showWinrateSeries && <circle cx={currentX} cy={currentWinY} r="3" fill={graphTheme.dotColor} stroke="none" />}

        {/* Hover indicator */}
        {hoverIndex !== null && (
          <g>
            <line
              x1={hoverX}
              y1="0"
              x2={hoverX}
              y2={height}
              stroke={graphTheme.hoverLineColor}
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            {showScore && hoverHasScore && <circle cx={hoverX} cy={hoverScoreY} r="3" fill={graphTheme.dotColor} stroke="none" />}
            {showWinrate && hoverHasWin && <circle cx={hoverX} cy={hoverWinY} r="3" fill={graphTheme.dotColor} stroke="none" />}
          </g>
        )}
      </svg>

      {!hasGraphData && (
        <div
          id={emptyStateId}
          className={graphTheme.emptyOverlayClass}
          data-analysis-graph-empty-state="true"
        >
          <div className={graphTheme.emptyBadgeClass}>
            {count <= 1 ? (
              <>
                <svg className="empty-graph-icon" aria-hidden="true" viewBox="0 0 32 24" width="32" height="24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 2v19h28" opacity=".5" />
                  <path d="m6 15 6-7 6 4 8-8" />
                  <circle cx="26" cy="4" r="2" fill="currentColor" />
                </svg>
                <span>{t('graph.panel.emptyNoMoves')}</span>
              </>
            ) : isGameAnalysisRunning ? (
              <span>{t('graph.panel.analyzing', { done: gameAnalysisDone, total: gameAnalysisTotal })}</span>
            ) : hasAnySeriesData ? (
              <span>{t('graph.panel.allHidden')}</span>
            ) : (
              <>
                <span>{t('graph.panel.noAnalysis')}</span>
                <button
                  type="button"
                  className={graphTheme.emptyActionClass}
                  data-analysis-graph-empty-cta="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (analysisShortcuts) {
                      startFastGameAnalysis();
                      return;
                    }
                    // Simple's one way in: the guided review, which fills
                    // this graph on its way (see utils/layoutPreset).
                    const store = useGameStore.getState();
                    if (!store.guidedReview) void requestGuidedReview();
                    else if (store.guidedReview.phase !== 'analyzing') store.resumeGuidedReview();
                  }}
                >
                  {analysisShortcuts ? t('graph.panel.analyzeGame') : t('graph.panel.reviewGame')}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Score ticks (KaTrain-like) — meaningless without data, so they wait for it */}
      {showScoreSeries && hasGraphData && (
        <>
          <div
            className="absolute top-1 right-1 text-[0.5625rem] pointer-events-none"
            style={{ color: graphTheme.scoreMarkerColor }}
          >{`B+${scoreScale}`}</div>
          <div
            className="absolute top-1/2 right-1 -translate-y-1/2 text-[0.5625rem] pointer-events-none"
            style={{ color: graphTheme.scoreMarkerColor }}
          >
            {t('graph.jigo')}
          </div>
          <div
            className="absolute bottom-1 right-1 text-[0.5625rem] pointer-events-none"
            style={{ color: graphTheme.scoreMarkerColor }}
          >{`W+${scoreScale}`}</div>
        </>
      )}

      {/* Winrate ticks (KaTrain-like) */}
      {showWinrateSeries && hasGraphData && (
        <>
          <div
            className="absolute top-1 left-1 text-[0.5625rem] pointer-events-none"
            style={{ color: graphTheme.winrateMarkerColor }}
          >{`${50 + winrateScale}%`}</div>
          <div
            className="absolute bottom-1 left-1 text-[0.5625rem] pointer-events-none"
            style={{ color: graphTheme.winrateMarkerColor }}
          >{`${50 - winrateScale}%`}</div>
        </>
      )}

      {/* Hover tooltip */}
      {hoverIndex !== null && (() => {
        const pct = Math.min(Math.max(0, (hoverIndex * xScale * 100) / width), 100);
        const tooltipStyle: React.CSSProperties = pct <= 22
          ? { left: '4px', top: '50%', transform: 'translateY(-50%)' }
          : pct >= 78
            ? { right: '4px', top: '50%', transform: 'translateY(-50%)' }
            : { left: `${pct}%`, top: '50%', transform: 'translate(-50%, -50%)' };
        return (
          <div
            className={`${graphTheme.tooltipClass} whitespace-nowrap max-w-[calc(100%-8px)] truncate`}
            aria-live="polite"
            data-analysis-graph-tooltip="true"
            style={tooltipStyle}
          >
            {hoverTooltip}
          </div>
        );
      })()}
    </div>
  );
};

/**
 * Memoized: the app shell re-renders for its own state (menus, hover, the
 * save indicator), and this has nothing to redraw for those. It reads the
 * store itself for what it shows.
 */
export const ScoreWinrateGraph = React.memo(ScoreWinrateGraphView);
