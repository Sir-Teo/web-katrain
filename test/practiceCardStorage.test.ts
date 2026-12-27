import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeCard } from '../src/utils/practiceCards';
import { createFakeIdb, mapStorage } from './helpers/fakeIndexedDb';

let idb: ReturnType<typeof createFakeIdb>;
let ls: ReturnType<typeof mapStorage>;

beforeEach(() => {
  vi.resetModules();
  idb = createFakeIdb();
  ls = mapStorage();
  vi.stubGlobal('indexedDB', idb.factory);
  vi.stubGlobal('localStorage', ls);
});
afterEach(() => vi.unstubAllGlobals());

const storage = () => import('../src/utils/practiceCardStorage');
const store = () => import('../src/store/practiceStore');

const NOW = Date.UTC(2026, 5, 1, 12);

/** A minimal valid card: an empty 9x9 board, Black to play, E5 the answer. */
const card = (id: string, extra: Partial<PracticeCard> = {}): PracticeCard => ({
  id,
  positionKey: `key-${id}`,
  position: {
    boardSize: 9,
    setup: { black: [], white: [] },
    moves: id === 'a' ? [] : ['B[cc]'],
    toPlay: id === 'a' ? 'black' : 'white',
    rules: 'japanese',
    komi: 6.5,
    engineKomi: 6.5,
  },
  answers: [{ x: 4, y: 4, pointsLost: 0 }],
  candidates: [{ x: 4, y: 4, pointsLost: 0 }, { x: 2, y: 6, pointsLost: 3 }],
  bestScoreLead: 1.5,
  line: ['E5', 'C3'],
  played: { x: 2, y: 6, pointsLost: 3 },
  source: { title: 'Test game', date: null, moveNumber: 1 },
  origin: 'drill',
  tags: ['drill'],
  createdAt: NOW,
  updatedAt: NOW,
  schedule: { box: 0, dueAt: NOW, reviews: 0, lapses: 0, lastReviewedAt: null, lastOutcome: null },
  ...extra,
});

/** What a reload sees: the stored records, normalised (keys recomputed). */
const reload = async () => {
  vi.resetModules();
  return (await storage()).loadPracticeCards();
};

describe('practice card storage', () => {
  it('survives a reload in IndexedDB', async () => {
    const { persistPracticeCards } = await storage();
    const cards = [card('a'), card('b')];

    expect(await persistPracticeCards(cards, { put: cards })).toBe('indexeddb');
    const loaded = await reload();

    expect(loaded.location).toBe('indexeddb');
    expect(loaded.cards.map((c) => c.id).sort()).toEqual(['a', 'b']);
    expect(loaded.cards.find((c) => c.id === 'a')).toMatchObject({ answers: card('a').answers, line: ['E5', 'C3'] });
    expect(ls.getItem('web-katrain:practice_cards:v1')).toBeNull();
  });

  it('writes one card per change and deletes by id', async () => {
    const { persistPracticeCards } = await storage();
    await persistPracticeCards([card('a'), card('b')], { put: [card('a'), card('b')] });

    await persistPracticeCards([card('b')], { remove: ['a'] });

    expect([...idb.stores.get('cards')!.keys()]).toEqual(['b']);
  });

  it('falls back to localStorage when there is no IndexedDB at all', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { persistPracticeCards } = await storage();

    expect(await persistPracticeCards([card('a')], { put: [card('a')] })).toBe('local');
    const loaded = await reload();

    expect(loaded).toMatchObject({ location: 'local' });
    expect(loaded.cards.map((c) => c.id)).toEqual(['a']);
  });

  it('keeps the cards in memory when nothing can store them, and says so', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('localStorage', undefined);
    const { persistPracticeCards, loadPracticeCards } = await storage();

    expect(await persistPracticeCards([card('a')], { put: [card('a')] })).toBe('memory');
    expect(await loadPracticeCards()).toEqual({ cards: [], location: 'memory' });
  });

  it('keeps a write IndexedDB refused, and merges it back once the database answers', async () => {
    const { persistPracticeCards } = await storage();
    await persistPracticeCards([card('a')], { put: [card('a')] });

    idb.failWrites = true;
    const practised = card('a', { updatedAt: NOW + 5, schedule: { ...card('a').schedule, box: 2, reviews: 2 } });
    expect(await persistPracticeCards([practised, card('b')], { put: [practised, card('b')] })).toBe('local');
    idb.failWrites = false;

    const loaded = await reload();

    expect(loaded.cards.map((c) => c.id).sort()).toEqual(['a', 'b']);
    expect(loaded.cards.find((c) => c.id === 'a')!.schedule.box).toBe(2);
    // Flushed: the database holds it now, and the outage copy is gone.
    expect(ls.getItem('web-katrain:practice_cards:v1')).toBeNull();
    expect(idb.stores.get('cards')!.size).toBe(2);
  });

  it('keeps cards saved while IndexedDB was unavailable when it returns', async () => {
    const { persistPracticeCards } = await storage();
    await persistPracticeCards([card('a')], { put: [card('a')] });
    vi.stubGlobal('indexedDB', undefined);
    await persistPracticeCards([card('b')], { put: [card('b')] });
    vi.stubGlobal('indexedDB', idb.factory);
    expect((await reload()).cards.map(c => c.id).sort()).toEqual(['a', 'b']);
  });

  it('keeps both decks visible when the database can be read but the merge cannot be written', async () => {
    const { persistPracticeCards } = await storage();
    await persistPracticeCards([card('a')], { put: [card('a')] });
    idb.failWrites = true;
    await persistPracticeCards([card('b')], { put: [card('b')] });

    const loaded = await reload();

    expect(loaded.location).toBe('local');
    expect(loaded.cards.map(c => c.id).sort()).toEqual(['a', 'b']);
    expect(ls.getItem('web-katrain:practice_cards:v1')).toBeTruthy();
  });

  it('never replaces the database with a partial deck after an outage', async () => {
    const { persistPracticeCards } = await storage();
    const reviewed = card('b', { updatedAt: NOW + 10, schedule: { ...card('b').schedule, reviews: 3 } });
    await persistPracticeCards([card('a'), reviewed], { put: [card('a'), reviewed] });
    idb.failWrites = true;
    idb.failReads = true;
    expect((await reload()).cards).toEqual([]);
    await persistPracticeCards([card('b')], { put: [card('b')] });
    idb.failWrites = false;
    idb.failReads = false;
    await persistPracticeCards([card('b'), card('c')], { put: [card('c')] });

    const loaded = await reload();
    expect(loaded.cards.map(c => c.id).sort()).toEqual(['a', 'b', 'c']);
    expect(loaded.cards.find(c => c.id === 'b')!.schedule.reviews).toBe(3);
  });

  it('keeps fallback saves from another tab while waiting for a failed database write', async () => {
    const { persistPracticeCards } = await storage();
    idb.failWrites = true;
    const saving = persistPracticeCards([card('a')], { put: [card('a')] });
    ls.setItem('web-katrain:practice_cards:v1', JSON.stringify([card('b')]));
    expect(await saving).toBe('local');
    idb.failWrites = false;
    expect((await reload()).cards.map(c => c.id).sort()).toEqual(['a', 'b']);
  });

  it('shows the fallback when a read fails, without writing it over the database', async () => {
    const { persistPracticeCards } = await storage();
    await persistPracticeCards([card('a'), card('b')], { put: [card('a'), card('b')] });

    idb.failReads = true;
    const loaded = await reload();

    expect(loaded.cards).toEqual([]);
    expect(idb.stores.get('cards')!.size).toBe(2);
  });

  it('drops a stored record that no longer makes sense', async () => {
    const { persistPracticeCards } = await storage();
    const broken = { ...card('x'), position: { ...card('x').position, moves: ['nonsense'] } };
    await persistPracticeCards([card('a'), broken], { put: [card('a'), broken] });

    expect((await reload()).cards.map((c) => c.id)).toEqual(['a']);
  });
});

describe('the practice store', () => {
  it('adds a card once per position and lapses it when a drill fails it again', async () => {
    const { usePracticeStore } = await store();
    const first = card('a', { schedule: { box: 3, dueAt: NOW + 7 * 86_400_000, reviews: 3, lapses: 0, lastReviewedAt: NOW, lastOutcome: 'good' } });

    expect(await usePracticeStore.getState().addCard(first)).toBe('added');
    const again = { ...card('a2'), positionKey: first.positionKey, updatedAt: NOW + 1000 };
    expect(await usePracticeStore.getState().addCard(again, { onExisting: 'keep' })).toBe('exists');
    expect(await usePracticeStore.getState().addCard(again, { onExisting: 'lapse' })).toBe('lapsed');

    const cards = usePracticeStore.getState().cards;
    expect(cards).toHaveLength(1);
    expect(cards[0]!.schedule).toMatchObject({ box: 1, dueAt: NOW + 1000, lapses: 1 });
  });

  it('feeds an outcome to the scheduler and persists it', async () => {
    const { usePracticeStore } = await store();
    await usePracticeStore.getState().addCard(card('a'));

    const next = await usePracticeStore.getState().recordOutcome('a', 'good', NOW + 60_000);

    expect(next?.schedule).toMatchObject({ box: 1, reviews: 1, lastOutcome: 'good' });
    const loaded = await reload();
    expect(loaded.cards[0]!.schedule).toMatchObject({ box: 1, reviews: 1 });
  });

  it('imports without duplicating, and removes', async () => {
    const { usePracticeStore } = await store();
    await usePracticeStore.getState().addCard(card('a'));

    const result = await usePracticeStore.getState().importCards([card('a'), card('b')]);
    expect(result).toEqual({ added: 1, updated: 0, unchanged: 1 });

    await usePracticeStore.getState().removeCard('a');
    expect(usePracticeStore.getState().cards.map((c) => c.id)).toEqual(['b']);
    expect((await reload()).cards.map((c) => c.id)).toEqual(['b']);
  });

  it('keeps the due count for the badges current as cards change and days pass', async () => {
    const { usePracticeStore } = await store();
    const { practiceActionLabel, practiceDueBadgeText } = await import('../src/hooks/usePracticeDue');
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      await usePracticeStore.getState().addCard(card('a'));
      await usePracticeStore.getState().addCard(card('b'));
      expect(usePracticeStore.getState().dueCount).toBe(2);

      const next = await usePracticeStore.getState().recordOutcome('a', 'good');
      expect(usePracticeStore.getState().dueCount).toBe(1);

      // Nothing changed but the clock: the badge waits for a refresh.
      vi.setSystemTime(next!.schedule.dueAt);
      expect(usePracticeStore.getState().dueCount).toBe(1);
      usePracticeStore.getState().refreshDue();
      expect(usePracticeStore.getState().dueCount).toBe(2);
    } finally {
      vi.useRealTimers();
    }

    expect(practiceDueBadgeText(0)).toBeNull();
    expect(practiceDueBadgeText(3)).toBe('3 due');
    expect(practiceDueBadgeText(120)).toBe('99+ due');
    expect(practiceActionLabel('Practice', 1)).toBe('Practice, 1 card due');
  });
});
