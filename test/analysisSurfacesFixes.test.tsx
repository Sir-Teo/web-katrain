// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalysisCommandBar } from '../src/components/AnalysisCommandBar';
import { CandidateMoveList } from '../src/components/CandidateMoveList';
import { GameAnalysisModal } from '../src/components/GameAnalysisModal';
import { defaultUiState } from '../src/components/layout/types';
import { useGameStore } from '../src/store/gameStore';
import type { AnalysisResult, CandidateMove, GameNode } from '../src/types';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();
const original = s();
const noop = () => undefined;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useGameStore.setState({ startFullGameAnalysis: original.startFullGameAnalysis });
  s().updateSettings({ analysisExperience: 'coach' });
  s().resetGame();
});

const candidate = (x: number, y: number, order: number, winRate: number, scoreLead: number): CandidateMove => ({
  x, y, winRate, winRateLost: 0, scoreLead, scoreSelfplay: scoreLead, scoreStdev: 8,
  visits: 300 - order * 50, pointsLost: order, relativePointsLost: order, order, prior: 0.2, pv: [],
});

const analysis = (moves: CandidateMove[], rootVisits = 500): AnalysisResult => ({
  rootWinRate: 0.5, rootScoreLead: 0.5, rootScoreSelfplay: 0.5, rootScoreStdev: 8, rootVisits, moves, territory: [],
});

const lineNodes = (): GameNode[] => {
  const nodes: GameNode[] = [];
  for (let node: GameNode | undefined = s().rootNode; node; node = node.children[0]) nodes.push(node);
  return nodes;
};

describe('Re-analyze dialog number fields', () => {
  it('keeps what is typed and clamps it once, on blur or start', () => {
    // Clamping each keystroke made "5" into 16 before the zeros: 500 read 1600.
    const startFullGameAnalysis = vi.fn();
    useGameStore.setState({ startFullGameAnalysis });
    render(<GameAnalysisModal onClose={noop} />);
    const visits = screen.getByLabelText<HTMLInputElement>('Max Visits');

    for (const typed of ['', '5', '50', '500']) {
      fireEvent.change(visits, { target: { value: typed } });
      expect(visits.value).toBe(typed);
    }
    fireEvent.blur(visits);
    expect(visits.value).toBe('500');
    fireEvent.change(visits, { target: { value: '5' } });
    fireEvent.blur(visits);
    expect(visits.value).toBe('16');

    // The move range keeps its drafts too, and the run takes them as left.
    fireEvent.click(screen.getByLabelText('Limit to moves'));
    const from = screen.getByLabelText<HTMLInputElement>('From move');
    const to = screen.getByLabelText<HTMLInputElement>('To move');
    for (const typed of ['', '1', '12']) {
      fireEvent.change(from, { target: { value: typed } });
      expect(from.value).toBe(typed);
    }
    fireEvent.change(to, { target: { value: '' } });
    expect(to.value).toBe('');
    fireEvent.change(to, { target: { value: '40' } });
    fireEvent.change(visits, { target: { value: '800' } });
    fireEvent.click(screen.getByRole('button', { name: 'Analyze' }));

    expect(startFullGameAnalysis).toHaveBeenCalledWith({ visits: 800, moveRange: [12, 40], mistakesOnly: false });
  });
});

describe('Analysis command bar', () => {
  const props = {
    mode: 'analyze' as const,
    isAnalysisMode: true,
    statusText: 'Analysis mode on',
    engineDot: 'bg-green-400',
    engineStatus: 'ready' as const,
    engineError: null,
    engineBackend: 'webgpu',
    engineModelLabel: 'kata1-b18',
    requestedBackend: 'webgpu',
    modelUrl: '/models/kata1-b18.bin.gz',
    winRate: null,
    scoreLead: null,
    pointsLost: null,
    analysisControls: defaultUiState().analysisControls.analyze,
    updateControls: noop,
    toggleAnalysisMode: noop,
    isGameAnalysisRunning: false,
    gameAnalysisType: null,
    gameAnalysisDone: 0,
    gameAnalysisTotal: 0,
    startFastGameAnalysis: noop,
    stopGameAnalysis: noop,
    onOpenGameReport: noop,
  };
  const fastReview = () => screen.getByRole('button', { name: /fast review|fully analyzed/i });

  it('counts a line as reviewed the way the panel does, not by any analysis at all', () => {
    // A Quick graph leaves candidate-less analysis on every node; the bar read
    // that as "Reviewed" and disabled Fast review.
    s().resetGame();
    s().playMove(3, 3);
    s().playMove(15, 15);
    for (const node of lineNodes()) node.analysis = analysis([], 1);
    const { rerender } = render(<AnalysisCommandBar {...props} />);
    expect(fastReview().hasAttribute('disabled')).toBe(false);
    expect(fastReview().getAttribute('aria-label')).toBe('Run a fast review of the game');

    // A real review leaves candidates: now it is reviewed.
    for (const node of lineNodes()) node.analysis = analysis([candidate(3, 3, 0, 0.5, 0.5)]);
    act(() => {
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
    });
    rerender(<AnalysisCommandBar {...props} />);
    expect(fastReview().hasAttribute('disabled')).toBe(true);
    expect(fastReview().getAttribute('aria-label')).toBe('Current line fully analyzed');
  });

  it('restarts the review clock when a new run replaces a running one', () => {
    const now = vi.spyOn(Date, 'now');
    const caption = () => document.querySelector('.analysis-command-bar__progress-caption')?.textContent;
    const at = (ms: number, run: { type: 'quick' | 'fast'; done: number }) => {
      now.mockReturnValue(ms);
      rerender(
        <AnalysisCommandBar
          {...props}
          isGameAnalysisRunning
          gameAnalysisType={run.type}
          gameAnalysisDone={run.done}
          gameAnalysisTotal={121}
        />,
      );
    };
    now.mockReturnValue(0);
    const { rerender } = render(<AnalysisCommandBar {...props} isGameAnalysisRunning gameAnalysisType="quick" gameAnalysisDone={0} gameAnalysisTotal={121} />);
    at(60_000, { type: 'quick', done: 100 });
    // 60s for 100 moves: 21 left take about 13s.
    expect(caption()).toBe('100/121 · 83% · ETA 13s');

    // A fast review replaces the quick graph without the running flag going
    // false. Its rate is its own: 13 moves in 2s, not 13 in 62s.
    at(60_000, { type: 'fast', done: 0 });
    at(62_000, { type: 'fast', done: 13 });
    expect(caption()).toBe('13/121 · 11% · ETA 17s');

    // A new run of the same kind starts again from fewer moves done.
    at(90_000, { type: 'fast', done: 60 });
    at(90_000, { type: 'fast', done: 0 });
    at(91_000, { type: 'fast', done: 11 });
    expect(caption()).toBe('11/121 · 9% · ETA 10s');
  });
});

describe('Candidate list', () => {
  it('sorts win rate and score best-first for the side to play', () => {
    // The figures are Black's; with White to play, highest-first put White's
    // worst move at the top.
    s().updateSettings({ analysisExperience: 'pro' });
    s().resetGame();
    s().playMove(3, 3);
    expect(s().currentNode.gameState.currentPlayer).toBe('white');
    s().currentNode.analysis = analysis([
      candidate(15, 15, 0, 0.6, 2),
      candidate(15, 3, 1, 0.45, -1),
      candidate(3, 15, 2, 0.4, -1.5),
    ]);
    const { container } = render(<CandidateMoveList hoveredKey={null} onHover={noop} />);
    const firstMove = () => container.querySelector('.candidate-row .cl-move')!.textContent!.trim();
    expect(firstMove()).toBe('Q4');

    fireEvent.click(screen.getByRole('button', { name: 'Sort by b win' }));
    expect(firstMove()).toBe('D4');
    fireEvent.click(screen.getByRole('button', { name: 'Sort by score' }));
    expect(firstMove()).toBe('D4');
    cleanup();

    // With Black to play the highest figure is the best.
    s().navigateBack();
    s().currentNode.analysis = analysis([
      candidate(15, 15, 0, 0.4, -1.5),
      candidate(3, 15, 1, 0.6, 2),
    ]);
    const black = render(<CandidateMoveList hoveredKey={null} onHover={noop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort by b win' }));
    expect(black.container.querySelector('.candidate-row .cl-move')!.textContent!.trim()).toBe('D4');
  });

  it('drops a previewed candidate when the position changes', async () => {
    await freshTab();
    s().resetGame();
    if (!s().isAnalysisMode) s().toggleAnalysisMode();
    const start = s().currentNode;
    start.analysis = analysis([candidate(15, 15, 0, 0.5, 0.5), candidate(3, 3, 1, 0.48, 0)]);
    await renderApp();
    const row = () => document.querySelector<HTMLElement>('.candidate-list .candidate-row')!;

    await act(async () => {
      fireEvent.pointerEnter(row().parentElement!, { pointerType: 'mouse' });
    });
    expect(row().classList.contains('is-active')).toBe(true);

    // Away and back: the position is the same, the preview is not.
    await act(async () => {
      s().playMove(9, 9);
    });
    await act(async () => {
      s().navigateBack();
    });
    expect(s().currentNode).toBe(start);
    expect(row().classList.contains('is-active')).toBe(false);
    await freshTab();
  }, 20_000);
});
