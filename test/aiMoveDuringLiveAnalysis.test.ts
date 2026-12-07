import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { AnalysisQueueCanceledError } from '../src/utils/analysisQueue';

const analyzeMock = vi.fn();
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'test-model', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

/** A search the fake engine is running: live analysis or the AI's. */
type Search = { live: boolean; ply: number; startedAt: number; aborted: boolean; finished: boolean };

const LIVE_SEARCH_MS = 1000;
const AI_SEARCH_MS = 1500;
const answer = (x: number, y: number) => ({
  rootWinRate: 0.5, rootScoreLead: 0, rootScoreSelfplay: 0, rootScoreStdev: 0, rootVisits: 100,
  moves: [{ x, y, winRate: 0.5, scoreLead: 0, visits: 100, pointsLost: 0, order: 0, prior: 1 }],
  ownership: new Float32Array(361), ownershipStdev: new Float32Array(361), policy: new Float32Array(362),
});

const state = () => useGameStore.getState();
let searches: Search[];

/**
 * KaTrain gives the AI's move the engine and resumes analysis after it. Here a
 * live-analysis request preempted the AI's search (interactive outranked the
 * AI move in the queue), and continuous analysis asks again 50 ms after each
 * search ends, so a searching bot was cancelled each time it started and never
 * moved while analysis was on.
 */
describe('AI move while live analysis runs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state().resetGame();
    useGameStore.setState({ isAnalysisMode: false, isContinuousAnalysis: false, isTeachMode: false, isAiPlaying: false, aiColor: null });
    // Far more visits than a search reaches, so continuous analysis never settles.
    state().updateSettings({ soundEnabled: false, aiStrategy: 'default', katagoVisits: 50000, katagoFastVisits: 50000 });
    searches = [];
    analyzeMock.mockReset().mockImplementation((request: {
      analysisGroup?: string; moveHistory: { length: number }; signal: { addAbortListener: (listener: () => void) => void };
    }) => new Promise((resolve, reject) => {
      const search: Search = {
        live: request.analysisGroup === 'interactive',
        ply: request.moveHistory.length,
        startedAt: Date.now(),
        aborted: false,
        finished: false,
      };
      searches.push(search);
      const timer = setTimeout(() => {
        search.finished = true;
        resolve(answer(15, 15));
      }, search.live ? LIVE_SEARCH_MS : AI_SEARCH_MS);
      request.signal.addAbortListener(() => {
        clearTimeout(timer);
        search.aborted = true;
        reject(new AnalysisQueueCanceledError());
      });
    }));
  });

  afterEach(async () => {
    useGameStore.setState({ isContinuousAnalysis: false, isAiPlaying: false, aiColor: null });
    state().resetGame();
    await vi.advanceTimersByTimeAsync(0);
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it.each([
    ['continuous analysis', () => state().toggleContinuousAnalysis(true)],
    ['analysis mode', () => state().toggleAnalysisMode()],
  ])('lets the AI move with %s on, then analyzes the new position', async (_label, startAnalysis) => {
    useGameStore.setState({ isAiPlaying: true, aiColor: 'white' });
    startAnalysis();
    await vi.advanceTimersByTimeAsync(10);
    expect(searches.some((s) => s.live)).toBe(true);

    const playedAt = Date.now();
    state().playMove(3, 3);
    await vi.advanceTimersByTimeAsync(10_000);

    const aiSearches = searches.filter((s) => !s.live);
    expect(aiSearches.length).toBeGreaterThan(0);
    expect(aiSearches.filter((s) => s.aborted)).toEqual([]);
    // Its 500 ms reply delay, not a live search's 1 s, before it starts.
    expect(aiSearches[0]!.startedAt - playedAt).toBeLessThanOrEqual(500);
    expect(state().moveHistory.length).toBe(2);
    expect(state().currentNode.move).toEqual({ x: 15, y: 15, player: 'white' });
    // Analysis came back for the position the AI's move made.
    const aiMovedAt = aiSearches[0]!.startedAt + AI_SEARCH_MS;
    expect(searches.some((s) => s.live && s.ply === 2 && s.startedAt >= aiMovedAt)).toBe(true);
  });
});
