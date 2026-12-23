import React from 'react';
import { FaCheck } from 'react-icons/fa';
import { useT } from '../../i18n/useT';
import { useResolvedUiTheme } from '../../hooks/useResolvedUiTheme';
import { selectHasMoveTimes } from '../../store/derivedSelectors';
import { useGameStore } from '../../store/gameStore';
import { getCurrentLineNodes } from '../../utils/branchNavigation';
import { getScoreWinrateGraphTheme } from '../../utils/scoreWinrateGraphTheme';
import { ScoreWinrateGraph } from '../ScoreWinrateGraph';

/**
 * The win-rate and score graph on the phone's Review tab. Shown once the line
 * has something to draw: before that, the "Review game" button above it is
 * the next step, and the graph's own empty state would only repeat it.
 */
export const ReviewGraph: React.FC = () => {
  const t = useT();
  const hasReadings = useGameStore((state) =>
    getCurrentLineNodes(state.currentNode, state.activeBranchChildIds).some(
      (node) => Number.isFinite(node.analysis?.rootScoreLead) || Number.isFinite(node.analysis?.rootWinRate)
    )
  );
  const hasMoveTimes = useGameStore(selectHasMoveTimes);
  const theme = getScoreWinrateGraphTheme(useResolvedUiTheme(useGameStore((state) => state.settings.uiTheme)));
  const [shown, setShown] = React.useState({ winrate: true, score: true, time: false });
  if (!hasReadings) return null;

  const series = [
    { key: 'winrate', color: theme.winrateColor, label: t('graph.winRate'), title: shown.winrate ? t('graph.hideWinRate') : t('graph.showWinRate') },
    { key: 'score', color: theme.scoreColor, label: t('graph.score'), title: shown.score ? t('graph.hideScore') : t('graph.showScore') },
    ...(hasMoveTimes
      ? [{ key: 'time', color: theme.timeColor, label: t('graph.time'), title: shown.time ? t('graph.hideTime') : t('graph.showTime') } as const]
      : []),
  ] as const;

  return (
    <div className="px-3 pb-1 pt-2" data-review-graph="true">
      <ScoreWinrateGraph showScore={shown.score} showWinrate={shown.winrate} showTime={hasMoveTimes && shown.time} />
      <div className="flex flex-wrap items-center gap-1">
        {series.map(({ key, color, label, title }) => (
          <button
            key={key}
            type="button"
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs ${shown[key] ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]'}`}
            aria-pressed={shown[key]}
            title={title}
            onClick={() => setShown((current) => ({ ...current, [key]: !current[key] }))}
          >
            <FaCheck size={9} aria-hidden="true" className={shown[key] ? '' : 'invisible'} />
            <span aria-hidden="true" className="h-[3px] w-3 rounded-sm" style={{ background: color }} data-graph-swatch={key} />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};
