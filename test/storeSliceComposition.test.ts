import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { waitFor } from './helpers/analysisRaceHelpers';
import type { GameNode } from '../src/types';

/*
 * `useGameStore` is one store composed from slices (src/store/slices). Each of
 * these follows one thing the player does through the public store, across
 * the slices that answer it, with only the engine and storage faked.
 */

const { analyzeMock } = vi.hoisted(() => ({ analyzeMock: vi.fn() }));
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    evaluateBatch: vi.fn(),
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'test-net', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

let idb: ReturnType<typeof createFakeIdb>;

beforeEach(() => {
  vi.resetModules();
  idb = createFakeIdb();
  vi.stubGlobal('indexedDB', idb.factory);
  analyzeMock.mockReset();
  // Black leads by more the further the game has gone, so each position's
  // figure says which position it was for.
  analyzeMock.mockImplementation(async (args: { moveHistory: unknown[]; visits: number }) => {
    const lead = 1 + args.moveHistory.length;
    return {
      rootWinRate: 0.6,
      rootScoreLead: lead,
      rootScoreSelfplay: lead,
      rootScoreStdev: 12,
      rootVisits: args.visits,
      moves: [{ x: 4, y: 4, winRate: 0.6, scoreLead: lead, visits: args.visits, pointsLost: 0, order: 0, prior: 0.5, pv: ['E5'] }],
      ownership: new Array(81).fill(0.25),
    };
  });
});
afterEach(() => vi.unstubAllGlobals());

const memoryStorage = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
};

const lineOf = (root: GameNode): GameNode[] => {
  const line = [root];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  return line;
};

const open = async (sgf: string) => {
  const { useGameStore } = await import('../src/store/gameStore');
  const { parseSgf } = await import('../src/utils/sgf');
  useGameStore.getState().resetGame();
  useGameStore.setState((state) => ({
    engineBackend: 'wasm',
    settings: { ...state.settings, katagoVisits: 400, katagoFastVisits: 25, loadSgfFastAnalysis: false },
  }));
  useGameStore.getState().loadGame(parseSgf(sgf));
  return useGameStore;
};

describe('the composed store', () => {
  it('analyses a move played on the board, and the recovery copy brings both back', async () => {
    const useGameStore = await open('(;GM[1]SZ[9]KM[7])');
    const { generateSgfFromTree, parseSgf } = await import('../src/utils/sgf');
    const { readAutoSavedGame, writeAutoSavedGame } = await import('../src/utils/autoSave');

    // Recovery is written whenever the tree changes, as Layout writes it.
    const storage = memoryStorage();
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.treeVersion !== previous.treeVersion) writeAutoSavedGame(generateSgfFromTree(state.rootNode), storage);
    });

    try {
      useGameStore.getState().toggleAnalysisMode();
      expect(useGameStore.getState().isAnalysisMode).toBe(true);
      useGameStore.getState().playMove(2, 2);
      const played = useGameStore.getState().currentNode;
      expect(played.move).toMatchObject({ x: 2, y: 2, player: 'black' });

      await waitFor(() => played.analysis?.rootScoreLead === 2, 'the move to be analysed');
      expect(useGameStore.getState().analysisData).toBe(played.analysis);
      expect(useGameStore.getState().engineModelName).toBe('test-net');
      expect(analyzeMock.mock.calls.some(([args]) => (args as { moveHistory: unknown[] }).moveHistory.length === 1)).toBe(true);
    } finally {
      unsubscribe();
    }

    const saved = readAutoSavedGame(storage);
    expect(saved?.sgf).toContain('B[cc]');

    // Reopened from the recovery copy: the move is there, and so is what the
    // engine said about it, without asking the engine again.
    useGameStore.getState().stopAnalysis();
    useGameStore.getState().toggleAnalysisMode();
    expect(useGameStore.getState().isAnalysisMode).toBe(false);
    const calls = analyzeMock.mock.calls.length;
    useGameStore.getState().loadGame(parseSgf(saved!.sgf));
    const reopened = lineOf(useGameStore.getState().rootNode);
    expect(reopened).toHaveLength(2);
    expect(reopened[1]!.move).toMatchObject({ x: 2, y: 2, player: 'black' });
    expect(reopened[1]!.analysis?.rootScoreLead).toBeCloseTo(2, 1);
    expect(analyzeMock.mock.calls.length).toBe(calls);
  });

  it('restores a finished review when the same game is opened again', async () => {
    const GAME = '(;GM[1]SZ[9]KM[7];B[cc];W[gg];B[cg];W[gc];B[ee])';
    let useGameStore = await open(GAME);

    useGameStore.getState().startGameReview();
    expect(useGameStore.getState().isGameAnalysisRunning).toBe(true);
    await waitFor(() => !useGameStore.getState().isGameAnalysisRunning, 'the review');
    expect(lineOf(useGameStore.getState().rootNode).every((node) => node.analysis)).toBe(true);
    await waitFor(() => (idb.stores.get('evaluations')?.size ?? 0) === 6, 'the evaluations to be stored');

    // A new session: nothing in memory, the stored evaluations still there.
    vi.resetModules();
    useGameStore = await open(GAME);
    const line = lineOf(useGameStore.getState().rootNode);
    expect(line.some((node) => node.analysis)).toBe(false);
    const calls = analyzeMock.mock.calls.length;
    const treeVersion = useGameStore.getState().treeVersion;

    expect(await useGameStore.getState().restorePersistedReview({ reviewed: true })).toBe(6);
    expect(line.map((node) => node.analysis?.rootScoreLead)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(useGameStore.getState().treeVersion).toBeGreaterThan(treeVersion);
    expect(useGameStore.getState().analysisCacheSize).toBeGreaterThanOrEqual(6);
    expect(analyzeMock.mock.calls.length).toBe(calls);
    const { gameReviewHasWork } = await import('../src/store/gameStore');
    expect(gameReviewHasWork(useGameStore.getState())).toBe(false);
  });
});
