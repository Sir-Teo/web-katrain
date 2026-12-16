// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesPanel } from '../src/components/NotesPanel';
import { LineChart } from '../src/components/ProgressCharts';
import { ScoreWinrateGraph } from '../src/components/ScoreWinrateGraph';
import { useGameStore } from '../src/store/gameStore';
import type { AnalysisResult, CandidateMove } from '../src/types';
import { buildDocumentTitle, gameSubject } from '../src/utils/documentTitle';
import { formatLibraryTimestamp } from '../src/utils/library';
import { getPasteSgfInputInfo } from '../src/utils/pasteSgfInput';
import { punishQuizVerdictText } from '../src/utils/punishQuiz';
import { getScoreWinrateGraphTheme } from '../src/utils/scoreWinrateGraphTheme';
import { searchSettings } from '../src/utils/settingsSearch';
import { parseSgf } from '../src/utils/sgf';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();

const makeCandidate = (x: number, y: number, pointsLost: number, order: number, pv: string[] = ['D4', 'Q16']): CandidateMove => ({
  x,
  y,
  winRate: 0.55,
  scoreLead: 1.4,
  visits: 200,
  pointsLost,
  order,
  pv,
});

const makeAnalysis = (rootScoreLead: number, moves: CandidateMove[]): AnalysisResult => ({
  rootWinRate: 0.55,
  rootScoreLead,
  moves,
  territory: [],
});

beforeEach(() => {
  act(() => {
    s().resetGame();
    s().clearNotification();
    s().updateSettings({ appLocale: 'en', layoutPreset: 'pro' });
    useGameStore.setState({ regionOfInterest: null, isSelectingRegionOfInterest: false, readFirst: null, mistakeDrill: null });
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    s().stopMistakeDrill?.();
    s().setReadFirst(false);
    s().clearNotification();
  });
});

describe('UI/UX QA regression fixes', () => {
  it('never formats negative punish-quiz pointsLost with a double minus sign', () => {
    const text = punishQuizVerdictText({
      verdict: 'close',
      bestLabel: 'F2',
      guessLabel: 'F3',
      guessPointsLost: -0.4,
    });
    expect(text).not.toContain('−-');
    expect(text).not.toContain('--');
    expect(text).toContain('0.0');
  });

  it('gives Kaya UI theme a warm dark graph palette distinct from Noir', () => {
    const kaya = getScoreWinrateGraphTheme('kaya');
    const noir = getScoreWinrateGraphTheme('noir');
    expect(kaya.boxStyle.backgroundColor).not.toBe(noir.boxStyle.backgroundColor);
    expect(String(kaya.boxStyle.backgroundImage)).not.toContain('graph_bg.png');
    expect(kaya.scoreColor).not.toBe(noir.scoreColor);
  });

  it('gives an OGS-specific hint for malformed online-go.com URLs', () => {
    const badOgs = getPasteSgfInputInfo('https://online-go.com/game/notanumber');
    expect(badOgs.kind).toBe('url');
    expect(badOgs.helper).toContain('numeric game ID');
    expect(badOgs.helper).not.toContain('Only Online-Go game links are downloaded');

    const other = getPasteSgfInputInfo('https://example.com/game/123');
    expect(other.helper).toContain('Only Online-Go game links are downloaded');
  });

  it('falls back to SGF game name (GN) in gameSubject and document title when players are unnamed', () => {
    expect(gameSubject({ gameName: 'DeepMind Match' })).toBe('DeepMind Match');
    expect(buildDocumentTitle({ gameName: 'DeepMind Match' })).toBe('DeepMind Match — Web KaTrain');
    expect(gameSubject({ blackName: 'Cho', whiteName: 'O', gameName: 'DeepMind Match' })).toBe('Cho vs O');
  });

  it('localizes library timestamps for non-English locales', () => {
    const ts = Date.UTC(2026, 11, 16, 20, 32);
    const ja = formatLibraryTimestamp(ts, 'ja');
    expect(ja).not.toContain('Dec');
    expect(ja).toMatch(/2026/);
  });

  it('indexes both komi and shortcuts in settings search', () => {
    expect(searchSettings('komi').some((entry) => entry.id === 'settings-game-rules')).toBe(true);
    expect(searchSettings('shortcut').some((entry) => entry.tab === 'shortcuts')).toBe(true);
  });

  it('notifies the player when an interactive suicide or simple-ko move is rejected', () => {
    act(() => {
      s().startNewGame({ boardSize: 9, komi: 6.5, rules: 'japanese', handicap: 0 });
      // Surround corner A9 (0, 0) with Black stones at B9 (1, 0) and A8 (0, 1)
      s().playMove(1, 0); // B
      s().playMove(4, 4); // W
      s().playMove(0, 1); // B
      // White tries to play A9 (0, 0) -> suicide
      s().playMove(0, 0);
    });
    expect(s().notification?.type).toBe('info');
    expect(s().notification?.message.toLowerCase()).toContain('capture your own stones');
  });

  it('withholds NotesPanel top-move and PV details while Read First or Mistake Drill hides answers', () => {
    act(() => {
      s().updateSettings({ analysisExperience: 'pro' });
      s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])'));
      s().rootNode.analysis = makeAnalysis(1.5, [makeCandidate(3, 3, 0, 0, ['D6', 'F4'])]);
      s().navigateForward();
      s().currentNode.analysis = makeAnalysis(0.5, [makeCandidate(6, 6, 0, 0, ['G3'])]);
    });

    const { rerender } = render(<NotesPanel showInfo detailed showNotes />);
    expect(screen.getByText(/Top move:/)).toBeTruthy();

    act(() => {
      s().setReadFirst(true);
    });
    rerender(<NotesPanel showInfo detailed showNotes />);
    expect(screen.queryByText(/Top move:/)).toBeNull();
  });

  it('distinguishes all-hidden graph series from unanalyzed games in ScoreWinrateGraph', () => {
    act(() => {
      s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg])'));
      s().rootNode.analysis = makeAnalysis(0.5, [makeCandidate(2, 2, 0, 0)]);
      s().rootNode.children[0]!.analysis = makeAnalysis(1.0, [makeCandidate(6, 6, 0, 0)]);
    });

    render(
      <ScoreWinrateGraph
        showWinrate={false}
        showScore={false}
        showTime={false}
      />
    );
    expect(screen.getByText(/All graph series are hidden/)).toBeTruthy();
    expect(screen.queryByText(/No analyzed moves yet/)).toBeNull();
  });

  it('does not print duplicate X-axis date ticks when all ProgressCharts points share one day', () => {
    const dayStart = Date.UTC(2026, 11, 16, 12, 0);
    const { container } = render(
      <LineChart
        title="Accuracy"
        valueHeader="Accuracy"
        yDomain={[0, 100]}
        yTicks={[{ value: 0, label: '0%' }, { value: 100, label: '100%' }]}
        points={[
          { at: dayStart, value: 80, display: '80%', label: 'Game 1' },
          { at: dayStart + 3_600_000, value: 85, display: '85%', label: 'Game 2' },
        ]}
      />
    );
    const xTicks = Array.from(container.querySelectorAll('svg > text')).filter((el) => el.getAttribute('y') === '164');
    expect(xTicks).toHaveLength(1);
  });

  it('shows live shortcuts in Desktop View menu, clamps negative Move input, disables empty Clear Cache, and exposes active ROI clear control', async () => {
    await preloadLayout();
    await renderLayout();

    // 1. View menu displays real live shortcuts (K, Ctrl+L, Ctrl+B), not hardcoded C / [ / ]
    fireEvent.click(screen.getByRole('button', { name: /^View$/ }));
    const viewDialog = screen.getByRole('dialog', { name: 'View options' });
    const kbdTexts = Array.from(viewDialog.querySelectorAll('.mi-kbd')).map((el) => el.textContent);
    expect(kbdTexts).toContain('K');
    expect(kbdTexts).not.toContain('C');
    expect(kbdTexts).not.toContain('[');
    expect(kbdTexts).not.toContain(']');
    fireEvent.keyDown(document, { key: 'Escape' });

    // 2. Engine popover disables Clear cache when cacheSize is 0
    const engineBtn = document.querySelector<HTMLButtonElement>('.engine-pill')!;
    fireEvent.click(engineBtn);
    const clearCacheBtn = screen.getByRole<HTMLButtonElement>('button', { name: /^Clear .* cached/i });
    expect(clearCacheBtn.disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });

    // 3. Move input clamps negative values to 0 on Enter
    act(() => {
      s().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg];B[cg])'));
      s().navigateEnd();
    });
    const moveInput = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Move number' });
    fireEvent.focus(moveInput);
    fireEvent.change(moveInput, { target: { value: '-5' } });
    fireEvent.keyDown(moveInput, { key: 'Enter' });
    expect(s().currentNode).toBe(s().rootNode);

    // 4. Active Region of Interest marks Region chip and shows Clear region button
    act(() => {
      s().setRegionOfInterest({ xMin: 1, xMax: 5, yMin: 1, yMax: 5 });
    });
    const regionBtn = screen.getByRole('button', { name: /^Region$/ });
    expect(regionBtn.getAttribute('data-roi-active')).toBe('true');
    const clearRegionBtn = within(document.querySelector('.navbar')!).getByRole('button', { name: 'Clear region' });
    fireEvent.click(clearRegionBtn);
    expect(s().regionOfInterest).toBeNull();
  }, 30_000);
});
