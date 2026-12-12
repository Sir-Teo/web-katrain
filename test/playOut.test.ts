import { describe, expect, it, vi } from 'vitest';
import { checkLesson, evaluateDecision, followCandidates, replayLine, selectReply } from '../src/utils/playOut';
import { normalizePracticeCard, parsePracticeCardsFile, replayPracticePosition, serializePracticeCards } from '../src/utils/practiceCards';
import { recordLesson } from '../src/utils/lessonRecord';
import { DEFAULT_PRACTICE_SET, selectPracticeSet } from '../src/utils/practiceDailySet';
import { practiceCard, PRACTICE_NOW } from './helpers/practiceCardFixture';
import type { KataGoAnalysisPayload } from '../src/engine/katago/types';
import { usePracticeStore } from '../src/store/practiceStore';
import { buildReviewGame } from '../src/utils/reviewGameTree';
import { reviewRole, saveReviewRole } from '../src/utils/reviewRole';
import { changeReviewRole, keepReviewResults } from '../src/store/reviewResults';
import { useGameStore } from '../src/store/gameStore';
import { loadReviewSummary } from '../src/utils/reviewSummaryStorage';

const card = practiceCard('a');
const start = replayPracticePosition(card.position)!;
const result = (score = 2, depth = 100): KataGoAnalysisPayload => ({
  rootScoreLead: score, rootVisits: depth, rootWinRate: 0.5, rootScoreSelfplay: score,
  rootScoreStdev: 1, ownership: [], policy: [], ownershipStdev: [],
  moves: card.candidates.map((c, order) => ({ ...c, order, relativePointsLost: c.pointsLost, scoreLead: score, scoreSelfplay: score, scoreStdev: 1,
    winRate: 0.5, visits: 8, winRateLost: 0, prior: 0, pv: ['E5', 'C3', 'G7'] })),
});

const engine = (...responses: KataGoAnalysisPayload[]) => ({
  requested: 100, model: 'net', search: vi.fn(async () => responses.shift()!),
});

describe('Play it out', () => {
  it('requires actual visits on both sides of a loss and withholds contradictory keys', async () => {
    await expect(checkLesson(card, start, engine(result(2, 72)), 3)).rejects.toThrow(/depth/);
    await expect(checkLesson(card, start, engine(result(), result(-5, 80)), 3)).rejects.toThrow(/depth/);
    expect(await checkLesson(card, start, engine(result(), result(1)), 3)).toBeNull();
    const changed = result();
    changed.moves[0] = { ...changed.moves[0]!, x: 8, y: 8 };
    expect(await checkLesson(card, start, engine(changed), 3)).toBeNull();
  });

  it('accepts alternatives, verifies the opponent response, and round-trips evidence and transfer', async () => {
    const checked = await checkLesson(card, start, engine(result(), result(-5)), 3);
    expect(checked?.answers).toEqual(card.answers);
    expect(checked?.evidence).toMatchObject({ requested: 100, before: 100, after: 100, model: 'net' });
    const one = recordLesson(undefined, { first: true, firstMove: 'D3', follow: false, reply: 'E5' }, 1);
    const two = recordLesson(one, { first: true, firstMove: 'D3', follow: true, reply: 'C3' }, 2);
    const differentStart = recordLesson(one, { first: true, firstMove: 'J1', follow: true, reply: 'C3' }, 2);
    expect(differentStart.changed).toBe(0);
    expect(two).toMatchObject({ first: 2, firstSolved: 2, follow: 2, followSolved: 1, changed: 1, changedSolved: 1 });
    const restored = parsePracticeCardsFile(serializePracticeCards([{ ...checked!, history: two }], 3)).cards[0]!;
    expect(restored.history).toEqual(two);
    expect(restored.evidence).toEqual(checked?.evidence);
  });

  it('checks an unlisted move on its own board, can vary the reply and stops at invalid moves', async () => {
    const snapshot = JSON.stringify(start);
    const move = await evaluateDecision(start, { x: 1, y: 3 }, card.candidates, 2, engine(result()).search);
    expect(move?.solved).toBe(true);
    expect(move?.position.board[3]![1]).toBe('black');
    expect(selectReply(move!.position, result(), 'E5')).toMatchObject({ x: 2, y: 6 });
    const pass = result();
    pass.moves[0]!.x = -1;
    expect(selectReply(start, pass)).toBeNull();
    expect(followCandidates(start, pass)).toBeNull();
    expect(replayLine(start, ['E5', 'C3', 'E5', 'A1'])).toHaveLength(3);
    expect(replayLine(start, ['E5', 'pass', 'G1'])).toHaveLength(2);
    expect(JSON.stringify(start)).toBe(snapshot);
  });

  it('balances due reviews and a fresh mistake without showing suspended cards', () => {
    const due = Array.from({ length: 6 }, (_, id) => practiceCard(String(id),
      { schedule: { ...card.schedule, reviews: 1, dueAt: id } }));
    const missed = practiceCard('new', { origin: 'own-game', tags: ['missed'] });
    const hidden = practiceCard('off', { suspended: 'side' });
    expect(selectPracticeSet([hidden, ...due, missed], PRACTICE_NOW, DEFAULT_PRACTICE_SET)
      .map(c => c.id)).toEqual(['0', '1', '2', '3', 'new']);
  });

  it('keeps different histories apart and renews evidence without erasing learning', async () => {
    const before = normalizePracticeCard(card)!;
    const withPasses = normalizePracticeCard({ ...card, position: { ...card.position, moves: ['B[]', 'W[]'] } })!;
    expect(before.positionKey).not.toEqual(withPasses.positionKey);
    const store = usePracticeStore.getState();
    const original = practiceCard('update', { origin: 'own-game', schedule: { ...card.schedule, reviews: 3 } });
    const checked = await checkLesson(original, start, engine(result(), result(-6)), 3);
    await store.addCards([original]);
    await store.saveLesson(original, { first: false, follow: true, reply: 'A1' }, true);
    const scheduled = usePracticeStore.getState().cards.find(c => c.id === original.id)!;
    expect(scheduled.schedule.dueAt).toBeGreaterThan(Date.now());
    await store.addCards([{ ...checked!, id: 'newer', bestScoreLead: 4 }]);
    const held = usePracticeStore.getState().cards.find(c => c.id === original.id)!;
    expect(held).toMatchObject({ bestScoreLead: 4, history: { first: 1, followSolved: 1 }, schedule: scheduled.schedule });
    await store.suspend(held);
    expect(usePracticeStore.getState().cards.find(c => c.id === original.id)?.suspended).toBe('disputed');
    await store.removeCard(original.id);
  });

  it('keeps unknown games out of the personal deck and supports independent historical corrections', async () => {
    const game = buildReviewGame('(;SZ[9]PB[Gu Li]PW[Lee Sedol];B[ab];W[bc])', 'japanese');
    const { settings, engineBackend } = useGameStore.getState();
    const store = usePracticeStore.getState();
    await store.load();
    expect(reviewRole(game.root)).toBe('study');
    const saved = await keepReviewResults({ root: game.root, rules: game.rules, source: 'review', settings,
      libraryItemId: null, engine: { engineSource: settings.engineSource, backend: engineBackend } });
    expect(saved.cardsAdded).toBe(0);
    await changeReviewRole(game.key, 'black', null);
    expect((await loadReviewSummary(game.key))?.studentSide).toBe('black');
    expect(reviewRole(game.root)).toBe('black');
    const auto = practiceCard('mine', { source: { ...card.source, gameId: game.key }, origin: 'own-game' });
    await store.addCards([auto, card]);
    await changeReviewRole(game.key, 'white', null);
    expect(usePracticeStore.getState().cards.find(c => c.id === 'mine')?.suspended).toBe('side');
    expect(usePracticeStore.getState().cards.find(c => c.id === 'a')?.suspended).toBeUndefined();
    await changeReviewRole(game.key, 'black', null);
    expect(usePracticeStore.getState().cards.find(c => c.id === 'mine')?.suspended).toBeUndefined();
    saveReviewRole(game.key, 'study');
    expect(reviewRole(game.root)).toBe('study');
  });
});
