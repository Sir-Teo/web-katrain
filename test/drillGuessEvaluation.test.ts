import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisResult, CandidateMove } from '../src/types';

/**
 * The drill's live grading, end to end through the store: a guess the review
 * never searched is sent for a short search, graded when it lands, and dropped
 * when the player has moved on by then.
 */

const analyzeMock = vi.fn();
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    getEngineInfo: () => ({ backend: 'test', modelName: 'test-model' }),
  }),
  isKataGoCanceledError: (err: unknown) => !!(err && typeof err === 'object' && (err as { canceled?: boolean }).canceled),
}));

const payload = (rootScoreLead: number) => ({
  rootWinRate: 0.5,
  rootScoreLead,
  rootScoreSelfplay: 0,
  rootScoreStdev: 0,
  rootVisits: 48,
  moves: [],
  ownership: new Float32Array(361),
  ownershipStdev: new Float32Array(361),
  policy: new Float32Array(362),
});

const candidate = (x: number, y: number, pointsLost: number, order: number, scoreLead: number): CandidateMove => ({
  x, y, winRate: 0.5, scoreLead, visits: 200, pointsLost, order,
});
const analysis = (rootScoreLead: number, moves: CandidateMove[]): AnalysisResult => ({
  rootWinRate: 0.5, rootScoreLead, moves, territory: [],
});

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

const UNLISTED = { x: 2, y: 16 };

/**
 * Black to play at the root; the engine wants Q4 (lead +1.0 for Black), and
 * Black played K10, after which the lead is -5: six points given up.
 */
async function startDrill(mover: 'black' | 'white' = 'black', setup?: (store: typeof import('../src/store/gameStore').useGameStore) => void) {
  const { useGameStore } = await import('../src/store/gameStore');
  const store = useGameStore.getState();
  store.resetGame();
  // An error toast from an earlier case holds the slot and queues later ones.
  store.clearNotification();
  setup?.(useGameStore);
  if (mover === 'white') store.playMove(18, 18); // Black's first move elsewhere; White to play
  const parent = useGameStore.getState().currentNode;
  const sign = mover === 'black' ? 1 : -1;
  parent.analysis = analysis(sign * 0.8, [
    candidate(15, 15, 0, 0, sign * 1),
    candidate(3, 15, 0.5, 1, sign * 0.5),
  ]);
  useGameStore.getState().playMove(9, 9);
  useGameStore.getState().currentNode.analysis = analysis(sign * -5.2, [candidate(3, 3, 0, 0, sign * -5.2)]);
  useGameStore.getState().startMistakeDrill('both');
  const drill = useGameStore.getState().mistakeDrill;
  expect(drill?.phase).toBe('asking');
  expect(useGameStore.getState().currentNode.id).toBe(parent.id);
  return useGameStore;
}

describe('grading a guess the review never searched', () => {
  beforeEach(() => {
    analyzeMock.mockReset();
  });

  it('searches the position after the guess and grades it as good enough', async () => {
    analyzeMock.mockImplementation(async () => payload(0.4));
    const store = await startDrill();

    store.getState().answerMistakeDrill(UNLISTED.x, UNLISTED.y);
    // Still asking -- the answer stays hidden -- while the search runs.
    expect(store.getState().mistakeDrill).toMatchObject({ phase: 'asking', pendingGuess: UNLISTED });
    await flush();

    const request = analyzeMock.mock.calls[0]![0];
    expect(request.board[UNLISTED.y][UNLISTED.x]).toBe('black');
    expect(request.currentPlayer).toBe('white');
    expect(request.reuseTree).toBe(false);
    const drill = store.getState().mistakeDrill!;
    expect(drill.phase).toBe('answered');
    expect(drill.pendingGuess).toBeNull();
    // Best candidate's lead +1.0 against +0.4 after the guess: 0.6 given up.
    expect(drill.verdict).toMatchObject({ kind: 'good', source: 'search' });
    expect(drill.verdict!.guessPointsLost).toBeCloseTo(0.6);
    expect(drill.solvedIds).toHaveLength(1);
  });

  it('charges the loss to White when White is the one guessing', async () => {
    // Black's lead going from -1.0 (the best move) to +2.0 cost White three.
    analyzeMock.mockImplementation(async () => payload(2));
    const store = await startDrill('white');

    store.getState().answerMistakeDrill(UNLISTED.x, UNLISTED.y);
    await flush();

    const drill = store.getState().mistakeDrill!;
    expect(analyzeMock.mock.calls[0]![0].board[UNLISTED.y][UNLISTED.x]).toBe('white');
    expect(drill.verdict).toMatchObject({ kind: 'better', source: 'search' });
    expect(drill.verdict!.guessPointsLost).toBeCloseTo(3);
  });

  it('calls a searched guess that loses more than the mistake a miss', async () => {
    analyzeMock.mockImplementation(async () => payload(-9));
    const store = await startDrill();

    store.getState().answerMistakeDrill(UNLISTED.x, UNLISTED.y);
    await flush();

    expect(store.getState().mistakeDrill!.verdict).toMatchObject({ kind: 'miss', source: 'search' });
    expect(store.getState().mistakeDrill!.solvedIds).toHaveLength(0);
  });

  it('grades a listed candidate at once, without asking the engine', async () => {
    const store = await startDrill();

    store.getState().answerMistakeDrill(3, 15);

    expect(analyzeMock).not.toHaveBeenCalled();
    expect(store.getState().mistakeDrill!.verdict).toMatchObject({ kind: 'good' });
  });

  it('drops a result that lands after the player asked to be shown the answer', async () => {
    let resolve!: (value: unknown) => void;
    analyzeMock.mockImplementation(() => new Promise((r) => { resolve = r; }));
    const store = await startDrill();

    store.getState().answerMistakeDrill(UNLISTED.x, UNLISTED.y);
    await flush();
    store.getState().revealMistakeDrill();
    resolve(payload(0.9));
    await flush();

    const drill = store.getState().mistakeDrill!;
    expect(drill).toMatchObject({ phase: 'answered', revealed: true, verdict: null, pendingGuess: null });
    expect(drill.solvedIds).toHaveLength(0);
  });

  it('ignores a second tap while the first guess is being searched', async () => {
    analyzeMock.mockImplementation(() => new Promise(() => undefined));
    const store = await startDrill();

    store.getState().answerMistakeDrill(UNLISTED.x, UNLISTED.y);
    store.getState().answerMistakeDrill(15, 15);

    expect(store.getState().mistakeDrill).toMatchObject({ phase: 'asking', pendingGuess: UNLISTED });
    store.getState().stopMistakeDrill();
  });

  it('hands the position back when Stop cancels the search', async () => {
    analyzeMock.mockImplementation((args: { signal?: { addAbortListener: (fn: () => void) => void } }) =>
      new Promise((_, reject) => {
        args.signal?.addAbortListener(() => reject(Object.assign(new Error('canceled'), { canceled: true })));
      })
    );
    const store = await startDrill();

    store.getState().answerMistakeDrill(UNLISTED.x, UNLISTED.y);
    await flush();
    store.getState().stopAnalysis();
    await flush();

    expect(store.getState().mistakeDrill).toMatchObject({ phase: 'asking', pendingGuess: null, verdict: null });
  });

  it('grades what is known when the engine fails, rather than waiting forever', async () => {
    analyzeMock.mockImplementation(async () => { throw new Error('model failed to load'); });
    const store = await startDrill();

    store.getState().answerMistakeDrill(UNLISTED.x, UNLISTED.y);
    await flush();

    expect(store.getState().mistakeDrill!.verdict).toMatchObject({ kind: 'miss', guessPointsLost: null });
    expect(store.getState().notification?.message).toContain('model failed to load');
  });

  it('refuses an illegal point without grading or searching it', async () => {
    // White stones around the corner make A1 suicide for Black.
    const store = await startDrill('black', (s) => s.getState().applySetupStones([
      { x: 1, y: 18, player: 'white' },
      { x: 0, y: 17, player: 'white' },
    ]));

    store.getState().answerMistakeDrill(0, 18);

    expect(analyzeMock).not.toHaveBeenCalled();
    expect(store.getState().mistakeDrill).toMatchObject({ phase: 'asking', verdict: null });
    expect(store.getState().notification?.message).toContain('capture your own stones');
  });
});
