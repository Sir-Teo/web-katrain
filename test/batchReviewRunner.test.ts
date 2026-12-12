import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';
import { createFakeLockManager } from './helpers/fakeLocks';

/**
 * Batch review end to end against a fake engine: games queued, reviewed one at
 * a time in the background, results stored where the open board's review
 * reads them, and the queue picked up again after a reload.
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

let idb: ReturnType<typeof createFakeIdb>;
beforeAll(() => {
  idb = createFakeIdb();
  vi.stubGlobal('indexedDB', idb.factory);
  vi.stubGlobal('localStorage', mapStorage());
  localStorage.setItem('web-katrain:ogs_sync_username:v1', 'Student');
});
afterAll(() => vi.unstubAllGlobals());

// Black's move 5 gives up six points; everything else holds.
const SCORES = [0, 0, 0, 0, 0, -6, -6, -6, -6, -6, -6, -6, -6, -6, -6];

const analysisFor = (args: { moveHistory: unknown[]; visits: number; currentPlayer: string }) => {
  const index = args.moveHistory.length;
  const score = SCORES[index] ?? -6;
  const deep = args.visits > 8;
  return {
    rootWinRate: 0.5 + score / 40,
    rootScoreLead: score,
    rootScoreSelfplay: score,
    rootScoreStdev: 20,
    rootVisits: deep ? 120 : 8,
    moves: [
      { x: 8, y: 8, winRate: 0.5, winRateLost: 0, scoreLead: score, scoreSelfplay: score, scoreStdev: 20, visits: 5, pointsLost: 0, relativePointsLost: 0, order: 0, prior: 0.5, pv: ['J1'] },
      { x: 0, y: 8, winRate: 0.4, winRateLost: 0.1, scoreLead: score - 4, scoreSelfplay: score - 4, scoreStdev: 20, visits: 3, pointsLost: 4, relativePointsLost: 4, order: 1, prior: 0.2, pv: ['A1'] },
    ],
    ownership: new Array(81).fill(0),
    ownershipStdev: new Array(81).fill(0),
    policy: new Array(82).fill(0),
  };
};

const GAME_A = '(;GM[1]SZ[9]KM[7]PB[Student]PW[Rival]DT[2026-11-03];B[cc];W[gg];B[cg];W[gc];B[ee];W[ef];B[fe];W[ff];B[dd];W[hh];B[bb];W[hb])';
const GAME_B = '(;GM[1]SZ[9]KM[7]PB[Rival]PW[Student]DT[2026-11-10];B[gg];W[cc];B[gc];W[cg];B[ee];W[fe];B[ef];W[dd];B[ff];W[bb])';

const until = async (predicate: () => boolean, label: string, ms = 8000) => {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const modules = async () => {
  const batch = await import('../src/store/batchReviewStore');
  const { useGameStore } = await import('../src/store/gameStore');
  const { analysisQueue } = await import('../src/utils/analysisQueue');
  const summaries = await import('../src/utils/reviewSummaryStorage');
  const queue = await import('../src/utils/batchReviewQueue');
  const persistence = await import('../src/utils/analysisPersistence');
  const tree = await import('../src/utils/reviewGameTree');
  const { nodeAnalysisPositionKey } = await import('../src/store/gameTree');
  const { usePracticeStore } = await import('../src/store/practiceStore');
  return { ...batch, useGameStore, analysisQueue, summaries, queue, persistence, tree, nodeAnalysisPositionKey, usePracticeStore };
};

let inFlight = 0;
let maxInFlight = 0;

beforeEach(async () => {
  const m = await modules();
  m.resetBatchReviewForTests();
  idb.stores.clear();
  idb.failWrites = false;
  idb.failReads = false;
  inFlight = 0;
  maxInFlight = 0;
  analyzeMock.mockReset();
  analyzeMock.mockImplementation(async (args: { moveHistory: unknown[]; visits: number; currentPlayer: string }) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight--;
    return analysisFor(args);
  });
  // The cards are kept in memory: each test starts with none, as on a new device.
  m.usePracticeStore.setState({ cards: [], dueCount: 0 });
  m.analysisQueue.cancelWhere(() => true, 'reset');
  m.analysisQueue.clearCache();
  m.useGameStore.setState((state) => ({
    engineBackend: 'wasm',
    isAiThinking: false,
    isGameAnalysisRunning: false,
    isSelfplayToEnd: false,
    notification: null,
    settings: { ...state.settings, katagoVisits: 200, katagoFastVisits: 25, studentLevel: '1d', gameRules: 'japanese' },
  }));
});

const storedEvaluationsFor = async (m: Awaited<ReturnType<typeof modules>>, sgf: string) => {
  const game = m.tree.buildReviewGame(sgf, 'japanese');
  const settings = m.useGameStore.getState().settings;
  const modelId = m.persistence.persistedEvaluationModelId(settings);
  const keys = game.line.map((node) => m.persistence.persistedEvaluationKey(modelId, m.nodeAnalysisPositionKey(node, game.rules)));
  return { game, found: await m.persistence.loadPersistedEvaluations(keys) };
};

// Browsers and Node 24 have Web Locks, which let go of a lock a moment after
// its holder is done; Node 22 has none. Run both ways on either.
describe.each([
  { lockManager: 'without Web Locks', locks: false },
  { lockManager: 'with Web Locks', locks: true },
])('batch review $lockManager', ({ locks }) => {
  beforeAll(() => {
    Object.defineProperty(globalThis.navigator, 'locks', { value: locks ? createFakeLockManager() : undefined, configurable: true });
  });
  afterAll(() => {
    delete (globalThis.navigator as { locks?: unknown }).locks;
  });

  it('reviews queued games one at a time and keeps what the review of an open game keeps', async () => {
    const m = await modules();
    const result = await m.useBatchReviewStore.getState().addSgfs([
      { sgf: GAME_A, title: 'a.sgf', libraryItemId: 'item-a' },
      { sgf: GAME_B, title: 'b.sgf', libraryItemId: null },
      { sgf: GAME_A, title: 'again.sgf' },
      { sgf: 'not a game', title: 'broken.sgf' },
    ]);
    expect(result).toEqual({ added: 2, skipped: 1, invalid: 1 });

    await until(() => m.useBatchReviewStore.getState().jobs.every((job) => job.status === 'done'), 'both games reviewed');
    expect(maxInFlight).toBe(1);

    // Every position of each game is stored, as "Review game" stores them.
    for (const sgf of [GAME_A, GAME_B]) {
      const { game, found } = await storedEvaluationsFor(m, sgf);
      expect(found.size).toBe(game.line.length);
    }
    // The pass, then deeper searches. The empty board both games start from
    // is searched once: the second game reads it back.
    const visits = analyzeMock.mock.calls.map(([args]) => (args as { visits: number }).visits);
    expect(visits.filter((v) => v === 8)).toHaveLength(13 + 11 - 1);
    expect(visits.filter((v) => v === 200).length).toBeGreaterThan(0);
    const request = analyzeMock.mock.calls[0]![0] as Record<string, unknown>;
    expect(request).toMatchObject({ analysisGroup: 'background', ownershipMode: 'root', reuseTree: true, rules: 'japanese' });

    const summaries = await m.summaries.loadReviewSummaries();
    expect(summaries.map((s) => [s.title, s.source, s.libraryItemId])).toEqual([
      ['Student vs Rival', 'batch', 'item-a'],
      ['Rival vs Student', 'batch', null],
    ]);
    const stored = await m.queue.loadBatchJobs();
    expect(stored.map((job) => job.status)).toEqual(['done', 'done']);
    // Black's move 5 gave up six points where one move held: a missed puzzle,
    // kept as a practice card from this game.
    const cards = m.usePracticeStore.getState().cards.filter((card) => card.origin === 'own-game');
    expect(cards.some((card) => card.source.gameId === summaries[0]!.key && card.source.moveNumber === 5)).toBe(true);
    expect(stored.find((job) => job.libraryItemId === 'item-a')!.puzzles).toBeGreaterThan(0);
    await until(() => m.useGameStore.getState().notification !== null, 'finished notice');
    expect(m.useGameStore.getState().notification?.message).toMatch(/^Batch review finished 2 games\./);
  });

  it('picks the queue up after a reload, searching only what was not stored', async () => {
    const m = await modules();
    await m.useBatchReviewStore.getState().addSgfs([{ sgf: GAME_A }]);
    // Let the pass get part of the way, then "reload": the page goes away with
    // the job marked running.
    await until(() => analyzeMock.mock.calls.length >= 9, 'part of the pass');
    m.useBatchReviewStore.getState().pause();
    await until(() => m.useBatchReviewStore.getState().activeJobId === null, 'the job to stop');
    const first = analyzeMock.mock.calls.length;
    const jobs = await m.queue.loadBatchJobs();
    expect(jobs[0]!.status).toBe('queued');
    await m.queue.writeBatchJobs({ put: [{ ...jobs[0]!, status: 'running', phase: 'pass', done: 8, total: 13 }] });

    m.resetBatchReviewForTests();
    m.useBatchReviewStore.getState().resume();
    await until(() => m.useBatchReviewStore.getState().jobs[0]?.status === 'done', 'the resumed job to finish');
    const passCallsAfter = analyzeMock.mock.calls.slice(first).filter(([args]) => (args as { visits: number }).visits === 8);
    expect(passCallsAfter.length).toBeLessThanOrEqual(13 - 8);
    expect((await m.summaries.loadReviewSummaries())).toHaveLength(1);
  });

  it('waits while the app reviews, plays or analyses, and gives way to live analysis at once', async () => {
    const m = await modules();
    m.useGameStore.setState({ isGameAnalysisRunning: true });
    await m.useBatchReviewStore.getState().addSgfs([{ sgf: GAME_A }]);
    await until(() => m.useBatchReviewStore.getState().waitingForEngine, 'the queue to wait');
    expect(analyzeMock).not.toHaveBeenCalled();

    // Hold the batch's search until live analysis arrives.
    let releaseBatch: (() => void) | null = null;
    analyzeMock.mockImplementation((args: { moveHistory: unknown[]; visits: number; currentPlayer: string; signal?: { addAbortListener: (l: () => void) => void } }) =>
      new Promise((resolve, reject) => {
        releaseBatch = () => resolve(analysisFor(args));
        args.signal?.addAbortListener(() => reject(Object.assign(new Error('canceled'), { canceled: true })));
      }));
    m.useGameStore.setState({ isGameAnalysisRunning: false });
    await until(() => analyzeMock.mock.calls.length === 1, 'the first batch search');

    const live = m.analysisQueue.enqueue({ group: 'interactive', priority: 100, preempt: true, label: 'Live', run: async () => 'live' });
    await expect(live).resolves.toBe('live');
    // Something queued without preempting waits no longer than the watch.
    analyzeMock.mockImplementation(async (args: { moveHistory: unknown[]; visits: number; currentPlayer: string }) => analysisFor(args));
    await until(() => analyzeMock.mock.calls.length >= 2, 'the batch to retry');
    const ai = m.analysisQueue.enqueue({ group: 'ai-move', priority: 70, label: 'AI', run: async () => 'ai' });
    await expect(ai).resolves.toBe('ai');
    void releaseBatch;
    await until(() => m.useBatchReviewStore.getState().jobs[0]?.status === 'done', 'the review to finish');
    // A preempted search counts for nothing: it was retried, not skipped.
    const { game, found } = await storedEvaluationsFor(m, GAME_A);
    expect(found.size).toBe(game.line.length);
  });

  it('pauses, resumes and cancels', async () => {
    const m = await modules();
    m.useBatchReviewStore.getState().pause();
    expect(m.useBatchReviewStore.getState().paused).toBe(true);
    await m.useBatchReviewStore.getState().addSgfs([{ sgf: GAME_A }, { sgf: GAME_B }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(analyzeMock).not.toHaveBeenCalled();

    m.useBatchReviewStore.getState().resume();
    await until(() => m.useBatchReviewStore.getState().activeJobId !== null, 'a job to start');
    const running = m.useBatchReviewStore.getState().activeJobId!;
    await m.useBatchReviewStore.getState().cancelJob(running);
    await until(() => m.useBatchReviewStore.getState().jobs.find((job) => job.id === running)?.status === 'canceled', 'the job to cancel');
    await until(() => m.useBatchReviewStore.getState().jobs.every((job) => job.status !== 'queued' && job.status !== 'running'), 'the queue to drain');
    expect(m.useBatchReviewStore.getState().jobs.map((job) => job.status)).toEqual(['canceled', 'done']);

    await m.useBatchReviewStore.getState().clearFinished();
    expect(m.useBatchReviewStore.getState().jobs).toEqual([]);
  });

  it('stops the queue with the game waiting when the engine fails', async () => {
    const m = await modules();
    analyzeMock.mockImplementation(async () => {
      throw new Error('The model could not be loaded.');
    });
    await m.useBatchReviewStore.getState().addSgfs([{ sgf: GAME_A }]);
    await until(() => m.useBatchReviewStore.getState().error !== null, 'the queue to stop');
    expect(m.useBatchReviewStore.getState().error).toBe('Batch review stopped: The model could not be loaded.');
    await until(() => m.useBatchReviewStore.getState().jobs[0]?.status === 'queued', 'the job to wait again');

    analyzeMock.mockImplementation(async (args: { moveHistory: unknown[]; visits: number; currentPlayer: string }) => analysisFor(args));
    m.useBatchReviewStore.getState().resume();
    await until(() => m.useBatchReviewStore.getState().jobs[0]?.status === 'done', 'the job to finish after resuming');
  });
});
