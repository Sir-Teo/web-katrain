import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from './helpers/analysisRaceHelpers';
import {
  REVIEW_KEY_MOVE_COUNT,
  reviewKeyMoveBudget,
  reviewPassBudget,
  selectReviewKeyMoves,
} from '../src/utils/progressiveReview';
import type { MoveReportEntry } from '../src/utils/gameReport';
import type { GameNode } from '../src/types';

const analyzeMock = vi.fn();
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    evaluateBatch: vi.fn(),
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'm', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

const browserWasm = { engineSource: 'browser' as const, backend: 'wasm' };

describe('the two passes of "Review game"', () => {
  it('searches every move shallowly first, more where the engine is fast', () => {
    expect(reviewPassBudget({ katagoFastVisits: 25 }, browserWasm)).toEqual({ visits: 8, maxTimeMs: 300 });
    expect(reviewPassBudget({ katagoFastVisits: 25 }, { engineSource: 'browser', backend: 'webgpu' })).toEqual({ visits: 25, maxTimeMs: 400 });
    // Never deeper than the fast-review setting asks a quick search to be.
    expect(reviewPassBudget({ katagoFastVisits: 4 }, browserWasm).visits).toBe(4);
  });

  it('gives the key moves the Visits setting, capped by time', () => {
    expect(reviewKeyMoveBudget({ katagoVisits: 5000 }, browserWasm)).toEqual({ visits: 5000, maxTimeMs: 1200 });
    expect(reviewKeyMoveBudget({ katagoVisits: 5000 }, { engineSource: 'local', backend: null }).maxTimeMs).toBe(2500);
  });

  it('picks the costliest moves in game order, never a pass or the engine’s own move', () => {
    const entry = (moveNumber: number, pointsLost: number, extra: Partial<MoveReportEntry> = {}): MoveReportEntry => ({
      node: { id: `n${moveNumber}`, move: { x: moveNumber % 9, y: 1, player: moveNumber % 2 ? 'black' : 'white' } } as unknown as GameNode,
      moveNumber,
      player: moveNumber % 2 ? 'black' : 'white',
      move: 'A1',
      pointsLost,
      pointsGained: 0,
      scoreBefore: 0,
      scoreAfter: 0,
      scoreDelta: 0,
      scoreSwing: 0,
      winRateBefore: 0.5,
      winRateAfter: 0.5,
      winRateDelta: 0,
      winRateSwing: 0,
      phase: 'middleGame',
      ...extra,
    });
    const pass = entry(7, 30);
    pass.node = { id: 'n7', move: { x: -1, y: -1, player: 'black' } } as unknown as GameNode;
    const entries = [
      entry(3, 2),
      entry(4, 9),
      entry(5, 0),
      entry(6, 15, { isTopMove: true }),
      pass,
      entry(8, 5),
    ];
    expect(selectReviewKeyMoves(entries, 2).map((e) => e.moveNumber)).toEqual([4, 8]);
    expect(selectReviewKeyMoves(entries).map((e) => e.moveNumber)).toEqual([3, 4, 8]);
    expect(REVIEW_KEY_MOVE_COUNT).toBe(12);
  });
});

/**
 * Black-positive score after each move count: Black's move 5 gives up six
 * points and White's move 10 gives four back; every other move holds. The
 * deeper search sees half a point more in each.
 */
const PASS_SCORES = [0, 0, 0, 0, 0, -6, -6, -6, -6, -6, -2, -2, -2];
const DEEP_SCORES: Record<number, number> = { 4: 0.5, 9: -6.5 };

const analysisFor = (args: { moveHistory: unknown[]; visits: number }) => {
  const index = args.moveHistory.length;
  const deep = args.visits > 8;
  const score = deep ? DEEP_SCORES[index] ?? PASS_SCORES[index]! : PASS_SCORES[index]!;
  return {
    rootWinRate: 0.5 + score / 40,
    rootScoreLead: score,
    rootScoreSelfplay: score,
    rootScoreStdev: 20,
    rootVisits: deep ? 60 : 8,
    // A first choice no game move uses, so every played move can be a moment.
    moves: [
      { x: 8, y: 8, winRate: 0.5, scoreLead: score, scoreSelfplay: score, scoreStdev: 20, visits: 5, pointsLost: 0, winRateLost: 0, order: 0, prior: 0.5, pv: ['J1'] },
    ],
    ownership: new Array(81).fill(0),
  };
};

const GAME = '(;GM[1]SZ[9]KM[7]PB[Student]PW[Rival];B[cc];W[gg];B[cg];W[gc];B[ee];W[ef];B[fe];W[ff];B[dd];W[hh];B[bb];W[hb])';

describe('"Review game" in the store', () => {
  beforeEach(async () => {
    analyzeMock.mockReset();
    analyzeMock.mockImplementation(async (args: { moveHistory: unknown[]; visits: number }) => analysisFor(args));
    const { analysisQueue } = await import('../src/utils/analysisQueue');
    const { useGameStore } = await import('../src/store/gameStore');
    const { parseSgf } = await import('../src/utils/sgf');
    analysisQueue.cancelWhere(() => true, 'reset');
    analysisQueue.clearCache();
    useGameStore.getState().resetGame();
    useGameStore.setState((state) => ({
      engineBackend: 'wasm',
      guidedReview: null,
      readFirst: null,
      notification: null,
      settings: { ...state.settings, katagoVisits: 5000, katagoFastVisits: 25, studentLevel: '1d', loadSgfFastAnalysis: false },
    }));
    useGameStore.getState().loadGame(parseSgf(GAME));
  });

  it('grades every move with a shallow pass, then searches the key moves deeper in place', async () => {
    const { useGameStore } = await import('../src/store/gameStore');
    const phases: Array<string | null> = [];
    const unsubscribe = useGameStore.subscribe((state) => {
      if (phases[phases.length - 1] !== state.gameAnalysisPhase) phases.push(state.gameAnalysisPhase);
    });
    useGameStore.getState().startGameReview();
    expect(useGameStore.getState().gameAnalysisType).toBe('review');
    await waitFor(() => !useGameStore.getState().isGameAnalysisRunning, 'review done');
    unsubscribe();

    expect(phases).toEqual(['pass', 'keyMoves', null]);
    const calls = analyzeMock.mock.calls.map(([args]) => args as { moveHistory: unknown[]; visits: number; maxTimeMs: number; reuseTree: boolean });
    const pass = calls.filter((args) => args.visits === 8);
    const deep = calls.filter((args) => args.visits !== 8);
    expect(pass.map((args) => args.moveHistory.length)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(pass.every((args) => args.maxTimeMs === 300)).toBe(true);
    // Before and after each of the two moves that cost something, in line order.
    expect(deep.map((args) => args.moveHistory.length)).toEqual([4, 5, 9, 10]);
    expect(deep.every((args) => args.visits === 5000 && args.maxTimeMs === 1200)).toBe(true);
    // Consecutive positions carry the search tree over.
    expect(calls.every((args) => args.reuseTree === true)).toBe(true);

    const line: GameNode[] = [useGameStore.getState().rootNode];
    while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
    expect(line[4]!.analysis?.rootScoreLead).toBe(0.5);
    expect(line[4]!.analysis?.rootVisits).toBe(60);
    expect(line[6]!.analysis?.rootVisits).toBe(8);
  });

  it('opens the guided review once the key moves are in, and does not search twice', async () => {
    const { useGameStore } = await import('../src/store/gameStore');
    useGameStore.getState().startGuidedReview();
    expect(useGameStore.getState().guidedReview?.phase).toBe('analyzing');
    await waitFor(() => useGameStore.getState().guidedReview?.phase === 'summary', 'summary');
    expect(useGameStore.getState().guidedReview!.moments.map((moment) => moment.moveNumber)).toEqual([5, 10]);
    // The deep search's figures, not the pass's.
    expect(useGameStore.getState().guidedReview!.moments.map((moment) => moment.pointsLost)).toEqual([6.5, 4.5]);

    const calls = analyzeMock.mock.calls.length;
    useGameStore.getState().stopGuidedReview();
    useGameStore.getState().startGuidedReview();
    expect(useGameStore.getState().guidedReview?.phase).toBe('summary');
    expect(analyzeMock.mock.calls.length).toBe(calls);
  });

  it('picks the moments from what is done when the student stops it early', async () => {
    const { useGameStore } = await import('../src/store/gameStore');
    useGameStore.getState().startGuidedReview();
    await waitFor(() => useGameStore.getState().gameAnalysisPhase === 'keyMoves', 'key moves');
    useGameStore.getState().stopGameAnalysis();
    expect(useGameStore.getState().guidedReview?.phase).toBe('summary');
    expect(useGameStore.getState().gameAnalysisPhase).toBeNull();
  });
});
