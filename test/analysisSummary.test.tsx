// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AnalysisPanel } from '../src/components/AnalysisPanel';
import { GameReportModal } from '../src/components/GameReportModal';
import { defaultUiState } from '../src/components/layout/types';
import { useGameStore } from '../src/store/gameStore';
import { NO_VALUE, formatAnalysisScoreLead, formatAnalysisWinRate, formatReadableScoreLead, formatWinRateFavorLabel, summarizePointsLost } from '../src/utils/analysisSummary';

const noop = () => undefined;

/** Every piece of text on the page, trimmed. */
const textsOnPage = (): string[] => {
  const texts: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim();
    if (text) texts.push(text);
  }
  return texts;
};

describe('analysis summary formatting', () => {
  it('formats win rate and score lead for compact board metrics', () => {
    expect(formatAnalysisWinRate(0.716)).toBe('71.6%');
    expect(formatAnalysisWinRate(null)).toBe(NO_VALUE);
    expect(formatAnalysisScoreLead(7.25)).toBe('B+7.3');
    expect(formatAnalysisScoreLead(-2)).toBe('W+2.0');
    expect(formatAnalysisScoreLead(0)).toBe('Jigo');
  });

  it('turns points lost into beginner-readable move quality labels', () => {
    expect(summarizePointsLost(0)).toEqual({ label: 'Best', tone: 'success' });
    expect(summarizePointsLost(-1.25)).toEqual({ label: 'Gain 1.3', tone: 'success' });
    expect(summarizePointsLost(0.6)).toEqual({ label: 'Lost 0.6', tone: 'warning' });
    expect(summarizePointsLost(2.4)).toEqual({ label: 'Lost 2.4', tone: 'danger' });
    expect(summarizePointsLost(null)).toEqual({ label: NO_VALUE, tone: 'muted' });
  });

  it('spells an absent value the same way everywhere', () => {
    // Three spellings were in use: an em dash on the desktop command bar, a
    // hyphen in the phone's readouts and a double hyphen through the whole game
    // report. The phone's row showed two of them side by side — Quality "—"
    // next to Winrate "-".
    expect(NO_VALUE).toBe('\u2014');
    expect(formatAnalysisWinRate(null)).toBe(NO_VALUE);
    expect(formatAnalysisScoreLead(null)).toBe(NO_VALUE);
    expect(formatReadableScoreLead(null)).toBe(NO_VALUE);
    expect(summarizePointsLost(null).label).toBe(NO_VALUE);
  });

  it('shows the absent value as the em dash in the game report and the analysis panel', () => {
    // A game with moves and no report-grade analysis: every stat is absent.
    const s = useGameStore.getState;
    s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 19, handicap: 0 });
    s().playMove(3, 3);
    s().playMove(15, 15);
    s().playMove(15, 3);

    render(<GameReportModal onClose={noop} setReportHoverMove={noop} />);
    const report = textsOnPage();
    expect(report.filter((text) => text === NO_VALUE).length).toBeGreaterThan(10);
    expect(report.filter((text) => text === '-' || text === '--')).toEqual([]);
    cleanup();

    // The full panel and the compact one print their readouts separately.
    for (const compact of [false, true]) {
      render(
        <AnalysisPanel
          compact={compact}
          analysisControls={defaultUiState().analysisControls.analyze}
          updateControls={noop}
          statusText="Ready"
          engineDot="bg-green-400"
          engineMeta="Ready · WebGPU"
          engineMetaTitle="Ready"
          engineStatus="ready"
          engineError={null}
          engineBackend="webgpu"
          engineModelLabel="kata1-b18"
          requestedBackend="webgpu"
          modelUrl="/models/kata1-b18.bin.gz"
          isGameAnalysisRunning={false}
          gameAnalysisType={null}
          gameAnalysisDone={0}
          gameAnalysisTotal={0}
          startQuickGameAnalysis={noop}
          startFastGameAnalysis={noop}
          stopGameAnalysis={noop}
          clearAnalysisCache={noop}
          analysisCacheSize={0}
          onOpenGameAnalysis={noop}
          onOpenGameReport={noop}
          currentMoveNumber={3}
          winRate={null}
          scoreLead={null}
          pointsLost={null}
          analysisExperienceOverride="pro"
        />,
      );
      const panel = textsOnPage();
      expect(panel).toContain(NO_VALUE);
      expect(panel.filter((text) => text === '-' || text === '--')).toEqual([]);
      cleanup();
    }
    s().resetGame();
  });

  it('describes near-even win rates without overstating a favorite', () => {
    expect(formatWinRateFavorLabel(0.503)).toBe('Even');
    expect(formatWinRateFavorLabel(0.52)).toBe('Even');
    expect(formatWinRateFavorLabel(0.521)).toBe('Black favored');
    expect(formatWinRateFavorLabel(0.479)).toBe('White favored');
    expect(formatWinRateFavorLabel(null)).toBe('');
  });

  it('formats the dashboard score lead in plain language', () => {
    expect(formatReadableScoreLead(0.4)).toBe('Black +0.4');
    expect(formatReadableScoreLead(-2)).toBe('White +2.0');
    expect(formatReadableScoreLead(0)).toBe('Even');
    expect(formatReadableScoreLead(null)).toBe('—');
  });
});
