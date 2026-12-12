import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisResult, CandidateMove } from '../src/types';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';

/**
 * Cards made by the game store: a drill position the player did not solve,
 * and "Remember this position". Through the real practice store into a fake
 * IndexedDB, so what is checked is what a reload would find.
 */

vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: vi.fn(async () => { throw new Error('no engine in this test'); }),
    getEngineInfo: () => ({ backend: 'test', modelName: 'test-model' }),
  }),
  isKataGoCanceledError: () => false,
}));

const candidate = (x: number, y: number, pointsLost: number, order: number, scoreLead: number): CandidateMove => ({
  x, y, winRate: 0.5, scoreLead, visits: 200, pointsLost, order, pv: order === 0 ? ['Q4', 'D16'] : undefined,
});
const analysis = (rootScoreLead: number, moves: CandidateMove[]): AnalysisResult => ({
  rootWinRate: 0.5, rootScoreLead, moves, territory: [],
});

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

let idb: ReturnType<typeof createFakeIdb>;

beforeEach(() => {
  vi.resetModules();
  idb = createFakeIdb();
  vi.stubGlobal('indexedDB', idb.factory);
  vi.stubGlobal('localStorage', mapStorage());
});
afterEach(() => vi.unstubAllGlobals());

/**
 * Black to play on an empty board; the engine wants Q4 (+1.0), D4 is within a
 * point, and Black played K10 for -5.2: six points given up.
 */
async function setUpMistake() {
  const { useGameStore } = await import('../src/store/gameStore');
  const { usePracticeStore } = await import('../src/store/practiceStore');
  useGameStore.getState().resetGame();
  useGameStore.getState().clearNotification();
  const parent = useGameStore.getState().currentNode;
  parent.analysis = analysis(0.8, [candidate(15, 15, 0, 0, 1), candidate(3, 15, 0.5, 1, 0.5)]);
  useGameStore.getState().playMove(9, 9);
  useGameStore.getState().currentNode.analysis = analysis(-5.2, [candidate(3, 3, 0, 0, -5.2)]);
  return { useGameStore, usePracticeStore, parent };
}

const storedCards = () => [...(idb.stores.get('cards')?.values() ?? [])] as Array<Record<string, unknown>>;

describe('a drill position the player did not find', () => {
  it('becomes a practice card, with the mistake as the move to avoid', async () => {
    const { useGameStore, usePracticeStore } = await setUpMistake();
    useGameStore.getState().startMistakeDrill('both');

    useGameStore.getState().answerMistakeDrill(9, 9); // the same mistake again
    await flush();

    expect(useGameStore.getState().mistakeDrill).toMatchObject({ phase: 'answered', savedForPractice: true });
    const [card] = usePracticeStore.getState().cards;
    expect(card).toMatchObject({
      origin: 'drill',
      position: { toPlay: 'black', moves: [] },
      answers: [{ x: 15, y: 15, pointsLost: 0 }, { x: 3, y: 15, pointsLost: 0.5 }],
      played: { x: 9, y: 9 },
      line: ['Q4', 'D16'],
    });
    expect(card!.played!.pointsLost).toBeCloseTo(6); // the review's figure: root lead 0.8 to -5.2
    expect(storedCards()).toHaveLength(1);
  });

  it('is not saved when the player finds it', async () => {
    const { useGameStore, usePracticeStore } = await setUpMistake();
    useGameStore.getState().startMistakeDrill('both');

    useGameStore.getState().answerMistakeDrill(15, 15);
    await flush();

    expect(useGameStore.getState().mistakeDrill).toMatchObject({ phase: 'answered', savedForPractice: false });
    expect(usePracticeStore.getState().cards).toEqual([]);
  });

  it('is saved when the player asks to be shown, and the next position starts clean', async () => {
    const { useGameStore, usePracticeStore } = await setUpMistake();
    useGameStore.getState().startMistakeDrill('both');

    useGameStore.getState().revealMistakeDrill();
    await flush();

    expect(useGameStore.getState().mistakeDrill).toMatchObject({ revealed: true, savedForPractice: true });
    expect(usePracticeStore.getState().cards).toHaveLength(1);
    useGameStore.getState().advanceMistakeDrill();
    expect(useGameStore.getState().mistakeDrill).toMatchObject({ phase: 'done', savedForPractice: false });
  });

  it('does not count a reveal against the current schedule', async () => {
    const { useGameStore, usePracticeStore } = await setUpMistake();
    useGameStore.getState().startMistakeDrill('both');
    useGameStore.getState().revealMistakeDrill();
    await flush();
    const id = usePracticeStore.getState().cards[0]!.id;
    await usePracticeStore.getState().recordOutcome(id, 'good');
    const before = usePracticeStore.getState().cards[0]!.schedule;
    useGameStore.getState().startMistakeDrill('both');
    useGameStore.getState().revealMistakeDrill();
    await flush();
    expect(usePracticeStore.getState().cards[0]!.schedule).toEqual(before);
  });

  it('counts a second failure against the card it already has', async () => {
    const { useGameStore, usePracticeStore } = await setUpMistake();
    useGameStore.getState().startMistakeDrill('both');
    useGameStore.getState().answerMistakeDrill(9, 9);
    await flush();
    const id = usePracticeStore.getState().cards[0]!.id;
    await usePracticeStore.getState().recordOutcome(id, 'good');
    expect(usePracticeStore.getState().cards[0]!.schedule.box).toBe(1);

    useGameStore.getState().startMistakeDrill('both');
    useGameStore.getState().answerMistakeDrill(9, 9);
    await flush();

    const cards = usePracticeStore.getState().cards;
    expect(cards).toHaveLength(1);
    expect(cards[0]!.schedule).toMatchObject({ box: 1, lapses: 1, lastOutcome: 'again' });
    expect(cards[0]!.schedule.dueAt).toBeLessThanOrEqual(Date.now());
  });
});

describe('Remember this position', () => {
  it('saves the position on the board, keeping a losing move played from it', async () => {
    const { useGameStore, usePracticeStore, parent } = await setUpMistake();
    useGameStore.getState().navigateBack();
    expect(useGameStore.getState().currentNode.id).toBe(parent.id);

    useGameStore.getState().rememberPosition();
    await flush();

    const [card] = usePracticeStore.getState().cards;
    expect(card).toMatchObject({ origin: 'remembered', tags: ['remembered', '19x19', 'black'], played: { x: 9, y: 9 } });
    expect(useGameStore.getState().notification).toMatchObject({ message: 'Position saved to Practice.', type: 'success' });
    expect(storedCards()).toHaveLength(1);
  });

  it('says so instead of saving a second card for the same position', async () => {
    const { useGameStore, usePracticeStore } = await setUpMistake();
    useGameStore.getState().navigateBack();
    useGameStore.getState().rememberPosition();
    await flush();
    useGameStore.getState().clearNotification();

    useGameStore.getState().rememberPosition();
    await flush();

    expect(usePracticeStore.getState().cards).toHaveLength(1);
    expect(useGameStore.getState().notification?.message).toBe('This position is already in your practice cards.');
  });

  it('asks for analysis first on a position that has none', async () => {
    const { useGameStore, usePracticeStore } = await setUpMistake();
    useGameStore.getState().playMove(3, 3); // a fresh, unanalysed position

    useGameStore.getState().rememberPosition();
    await flush();

    expect(usePracticeStore.getState().cards).toEqual([]);
    expect(useGameStore.getState().notification).toMatchObject({ type: 'info' });
    expect(useGameStore.getState().notification?.message).toContain('Analyze this position first');
  });
});
