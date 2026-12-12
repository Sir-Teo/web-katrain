import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { waitFor } from './helpers/analysisRaceHelpers';
import type { AnalysisResult, CandidateMove, GameNode } from '../src/types';

let idb: ReturnType<typeof createFakeIdb>;

beforeEach(() => {
  vi.resetModules();
  idb = createFakeIdb();
  vi.stubGlobal('indexedDB', idb.factory);
});
afterEach(() => vi.unstubAllGlobals());

const persistence = () => import('../src/utils/analysisPersistence');

const candidate = (over: Partial<CandidateMove> = {}): CandidateMove => ({
  x: 2, y: 3, winRate: 0.55, scoreLead: 1.5, visits: 30, pointsLost: 0, order: 0, prior: 0.4, pv: ['C6', 'D4'], ...over,
});

const analysis = (over: Partial<AnalysisResult> = {}): AnalysisResult => ({
  rootWinRate: 0.55,
  rootScoreLead: 1.5,
  rootScoreSelfplay: 1.6,
  rootScoreStdev: 12,
  rootVisits: 42,
  moves: [candidate(), candidate({ x: 4, y: 4, order: 1, pointsLost: 2.5 })],
  territory: Array.from({ length: 9 }, (_, y) => Array.from({ length: 9 }, (_, x) => (x < 4 ? 0.9 : x > 4 ? -0.6 : 0) * (y % 2 ? 1 : 1))),
  policy: undefined,
  ownershipStdev: undefined,
  ownershipMode: 'root',
  ...over,
});

describe('root evaluations kept across sessions', () => {
  it('keeps what a review reads: root values, candidates, visits and ownership to a byte', async () => {
    const { toPersistedEvaluation, fromPersistedEvaluation } = await persistence();
    const record = toPersistedEvaluation({ key: 'k', analysis: analysis(), visitsRequested: 5000 })!;
    expect(record.visits).toBe(42);
    expect(record.visitsRequested).toBe(5000);
    const back = fromPersistedEvaluation(record);
    expect(back.rootScoreLead).toBe(1.5);
    expect(back.rootVisits).toBe(42);
    expect(back.moves.map((move) => [move.x, move.y, move.pointsLost])).toEqual([[2, 3, 0], [4, 4, 2.5]]);
    expect(back.ownershipMode).toBe('root');
    expect(back.territory[0]![0]).toBeCloseTo(0.9, 2);
    expect(back.territory[3]![8]).toBeCloseTo(-0.6, 2);
  });

  it('keeps nothing for a value-only evaluation, which no review can grade from', async () => {
    const { toPersistedEvaluation } = await persistence();
    expect(toPersistedEvaluation({ key: 'k', analysis: analysis({ moves: [] }), visitsRequested: 1 })).toBeNull();
  });

  it('keys a position by the network as well, so another network never reads it', async () => {
    const { persistedEvaluationKey } = await persistence();
    const a = persistedEvaluationKey('browser|/models/a.bin.gz', 'size=9|board=...');
    expect(persistedEvaluationKey('browser|/models/a.bin.gz', 'size=9|board=...')).toBe(a);
    expect(persistedEvaluationKey('browser|/models/b.bin.gz', 'size=9|board=...')).not.toBe(a);
    expect(persistedEvaluationKey('browser|/models/a.bin.gz', 'size=9|board=..x')).not.toBe(a);
  });

  it('stores, reads back and drops the oldest past the limit', async () => {
    const { persistEvaluations, loadPersistedEvaluations, toPersistedEvaluation } = await persistence();
    const records = [1, 2, 3, 4].map((n) => toPersistedEvaluation({ key: `k${n}`, analysis: analysis({ rootScoreLead: n }), visitsRequested: 8, savedAt: n })!);
    expect(await persistEvaluations(records, 3)).toBe(true);
    const found = await loadPersistedEvaluations(['k1', 'k2', 'k4', 'missing']);
    expect([...found.keys()].sort()).toEqual(['k2', 'k4']);
    expect(found.get('k4')!.rootScoreLead).toBe(4);
  });

  it('reads as nothing stored when the database fails, and says a write did not land', async () => {
    const { persistEvaluations, loadPersistedEvaluations, toPersistedEvaluation } = await persistence();
    idb.failWrites = true;
    const record = toPersistedEvaluation({ key: 'k', analysis: analysis(), visitsRequested: 8 })!;
    expect(await persistEvaluations([record])).toBe(false);
    idb.failReads = true;
    expect((await loadPersistedEvaluations(['k'])).size).toBe(0);
  });
});

const analyzeMock = vi.fn();
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    evaluateBatch: vi.fn(),
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'm', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

const GAME = '(;GM[1]SZ[9]KM[7];B[cc];W[gg];B[cg];W[gc];B[ee];W[ef])';
const SCORES = [0, 0, 0, 0, 0, -6, -6];

describe('"Review game" and the stored evaluations', () => {
  beforeEach(() => {
    analyzeMock.mockReset();
    analyzeMock.mockImplementation(async (args: { moveHistory: unknown[]; visits: number }) => {
      const score = SCORES[args.moveHistory.length]!;
      return {
        rootWinRate: 0.5 + score / 40,
        rootScoreLead: score,
        rootScoreSelfplay: score,
        rootScoreStdev: 20,
        rootVisits: args.visits > 8 ? 100 : 8,
        moves: [{ x: 8, y: 8, winRate: 0.5, scoreLead: score, visits: 5, pointsLost: 0, order: 0, prior: 0.5, pv: ['J1'] }],
        ownership: new Array(81).fill(0.25),
      };
    });
  });

  it('starts a second review of the same game from what the first one found', async () => {
    const { useGameStore } = await import('../src/store/gameStore');
    const { parseSgf } = await import('../src/utils/sgf');
    const load = () => {
      useGameStore.getState().resetGame();
      useGameStore.setState((state) => ({
        engineBackend: 'wasm',
        settings: { ...state.settings, katagoVisits: 5000, katagoFastVisits: 25, loadSgfFastAnalysis: false },
      }));
      useGameStore.getState().loadGame(parseSgf(GAME));
    };

    load();
    useGameStore.getState().startGameReview();
    await waitFor(() => !useGameStore.getState().isGameAnalysisRunning, 'first review');
    const searched = analyzeMock.mock.calls.length;
    expect(searched).toBeGreaterThan(7);
    await waitFor(() => (idb.stores.get('evaluations')?.size ?? 0) === 7, 'stored');

    // The same game again, as if reopened in a new session: nothing in memory.
    load();
    const line: GameNode[] = [useGameStore.getState().rootNode];
    while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
    expect(line.every((node) => !node.analysis)).toBe(true);
    useGameStore.getState().startGameReview();
    await waitFor(() => !useGameStore.getState().isGameAnalysisRunning, 'second review');
    expect(analyzeMock.mock.calls.length).toBe(searched);
    expect(line[5]!.analysis?.rootScoreLead).toBe(-6);
    expect(line[5]!.analysis?.territory[0]![0]).toBeCloseTo(0.25, 2);
  });

  it('forgets them when the analysis is cleared', async () => {
    const { useGameStore } = await import('../src/store/gameStore');
    idb.stores.set('evaluations', new Map([['x', { key: 'x' }]]));
    useGameStore.getState().clearAnalysisCache();
    await waitFor(() => idb.stores.get('evaluations')!.size === 0, 'cleared');
  });
});

it('retains tree ownership and diagnostics without storing a grid for each candidate', async () => {
  const { toPersistedEvaluation, fromPersistedEvaluation } = await persistence();
  const data = analysis({ rootWeight: 12.5, rawNoResultProb: 0.02, humanWinRate: 0.61, ownershipMode: 'tree',
    moves: [candidate({ ownershipStdev: new Float32Array(81) })] });
  const saved = toPersistedEvaluation({ analysis: data, visitsRequested: 256, key: 'tree' })!;
  expect(saved.moves[0]?.ownershipStdev).toBeUndefined();
  expect(fromPersistedEvaluation(saved)).toMatchObject({
    rootVisits: 42, rootWeight: 12.5, rawNoResultProb: 0.02, humanWinRate: 0.61, ownershipMode: 'tree',
  });
});
