import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';

/**
 * What the study features do around the open board: a "Review game" that
 * finishes leaves a summary and puzzles, and a game reviewed before comes
 * back with its review the moment it is opened.
 */

const analyzeMock = vi.fn();
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    evaluateBatch: vi.fn(),
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'm', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

beforeAll(() => {
  vi.stubGlobal('indexedDB', createFakeIdb().factory);
  vi.stubGlobal('localStorage', mapStorage());
  localStorage.setItem('web-katrain:ogs_sync_username:v1', 'Student');
});
afterAll(() => vi.unstubAllGlobals());

const SCORES = [0, 0, 0, 0, 0, -6, -6, -6, -6, -6, -6, -6, -6];

const analysisFor = (args: { moveHistory: unknown[]; visits: number }) => {
  const score = SCORES[args.moveHistory.length] ?? -6;
  return {
    rootWinRate: 0.5 + score / 40,
    rootScoreLead: score,
    rootScoreSelfplay: score,
    rootScoreStdev: 20,
    rootVisits: args.visits > 8 ? 120 : 8,
    moves: [
      { x: 8, y: 8, winRate: 0.5, winRateLost: 0, scoreLead: score, scoreSelfplay: score, scoreStdev: 20, visits: 5, pointsLost: 0, relativePointsLost: 0, order: 0, prior: 0.5, pv: ['J1'] },
      { x: 0, y: 8, winRate: 0.4, winRateLost: 0.1, scoreLead: score - 4, scoreSelfplay: score - 4, scoreStdev: 20, visits: 3, pointsLost: 4, relativePointsLost: 4, order: 1, prior: 0.2, pv: ['A1'] },
    ],
    ownership: new Array(81).fill(0),
  };
};

const GAME = '(;GM[1]SZ[9]KM[7]PB[Student]PW[Rival];B[cc];W[gg];B[cg];W[gc];B[ee];W[ef];B[fe];W[ff];B[dd];W[hh];B[bb];W[hb])';

const until = async (predicate: () => boolean | Promise<boolean>, label: string, ms = 8000) => {
  const deadline = Date.now() + ms;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('study services around the open board', () => {
  it('keeps a finished review, then restores it when the game is opened again', async () => {
    analyzeMock.mockImplementation(async (args: { moveHistory: unknown[]; visits: number }) => analysisFor(args));
    const { useGameStore, gameReviewHasWork } = await import('../src/store/gameStore');
    const { getCurrentLineNodes } = await import('../src/utils/branchNavigation');
    const { parseSgf } = await import('../src/utils/sgf');
    const { loadReviewSummaries } = await import('../src/utils/reviewSummaryStorage');
    const { installStudyServices } = await import('../src/store/studyServices');
    useGameStore.setState((state) => ({
      engineBackend: 'wasm',
      settings: { ...state.settings, katagoVisits: 200, katagoFastVisits: 25, studentLevel: '1d', loadSgfFastAnalysis: false },
    }));
    installStudyServices();

    useGameStore.getState().loadGame(parseSgf(GAME));
    useGameStore.getState().startGameReview();
    await until(async () => (await loadReviewSummaries()).length === 1, 'the review summary');
    const [summary] = await loadReviewSummaries();
    expect(summary).toMatchObject({ source: 'review', black: 'Student', moveCount: 12 });
    expect(summary!.puzzles.missed).toBeGreaterThan(0);

    // A new board, then the same game again: its review is back without a search.
    useGameStore.getState().resetGame();
    const calls = analyzeMock.mock.calls.length;
    useGameStore.getState().loadGame(parseSgf(GAME));
    const lineReady = () => {
      const state = useGameStore.getState();
      return getCurrentLineNodes(state.rootNode, state.activeBranchChildIds).every((node) => node.analysis?.moves.length);
    };
    await until(lineReady, 'the restored review');
    expect(gameReviewHasWork(useGameStore.getState())).toBe(false);
    expect(analyzeMock.mock.calls.length).toBe(calls);
  });
});
