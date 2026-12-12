import { createWithEqualityFn as create } from 'zustand/traditional';
import { mergePracticeCards, type PracticeCard } from '../utils/practiceCards';
import { loadPracticeCards, persistPracticeCards, type PracticeStorageLocation } from '../utils/practiceCardStorage';
import { addLocalDays, countDuePractice, lapsePracticeSchedule, schedulePracticeOutcome, type PracticeOutcome } from '../utils/practiceScheduler';
import type { Player } from '../types';
import { recordLesson, type LessonAttempt } from '../utils/lessonRecord';
import { createSerialTaskQueue } from '../utils/serialTaskQueue';

/**
 * The practice cards in memory, and every change to them on its way to storage.
 *
 * Separate from the game store because nothing here belongs to the game on the
 * board: a card outlives the game it came from, and a session runs in its own
 * dialog. The game store only adds cards (a failed drill position, "Remember
 * this position"); everything else happens here.
 */

type AddPracticeCardResult = 'added' | 'lapsed' | 'exists';

interface PracticeStore {
  cards: PracticeCard[];
  status: 'idle' | 'loading' | 'ready';
  /** Where the last write landed; 'memory' means it will not survive a reload. */
  location: PracticeStorageLocation | null;
  /**
   * Cards due now, for the badges. Kept here rather than derived in each badge
   * because "now" moves: it is recounted whenever the cards change, and by
   * `refreshDue` when the clock alone may have made more cards due (the app
   * coming back into view, local midnight).
   */
  dueCount: number;
  refreshDue: (now?: number) => void;
  /** Read the cards from storage; repeated calls share the first read. */
  load: () => Promise<void>;
  /**
   * Add a card, or -- when the position already has one -- either leave it be
   * ('keep', for "Remember this position") or count the new failure against it
   * ('lapse', for a drill the player got wrong again).
   */
  addCard: (card: PracticeCard, options?: { onExisting?: 'keep' | 'lapse' }) => Promise<AddPracticeCardResult>;
  /**
   * Refresh checked automatic cards while preserving schedules, attempts and
   * manual cards. Resolves to the number of newly added positions.
   */
  addCards: (cards: readonly PracticeCard[]) => Promise<number>;
  setGameSide: (key: string, side: Player | null) => Promise<void>;
  saveLesson: (card: PracticeCard, attempt: LessonAttempt | null, tomorrow: boolean, outcome?: PracticeOutcome) => Promise<void>;
  suspend: (card: PracticeCard) => Promise<void>;
  recordOutcome: (id: string, outcome: PracticeOutcome, now?: number) => Promise<PracticeCard | null>;
  removeCard: (id: string) => Promise<void>;
  importCards: (cards: readonly PracticeCard[]) => Promise<{ added: number; updated: number; unchanged: number }>;
}

let loading: Promise<void> | null = null;
const writes = createSerialTaskQueue();

export const usePracticeStore = create<PracticeStore>((set, get) => {
  const persist = (change: { put?: PracticeCard[]; remove?: string[] }) =>
    // In order, each with the collection as it stood after its own change, so
    // a fallback copy never lags the memory it was taken from.
    writes(async () => {
      const location = await persistPracticeCards(get().cards, change);
      set({ location });
    });

  return {
    cards: [],
    status: 'idle',
    location: null,
    dueCount: 0,

    refreshDue: (now = Date.now()) => {
      const dueCount = countDuePractice(get().cards.filter(c => !c.suspended), now);
      if (dueCount !== get().dueCount) set({ dueCount });
    },

    load: () => {
      loading ??= (async () => {
        set({ status: 'loading' });
        const { cards, location } = await loadPracticeCards();
        // Anything added while the read was in flight stays.
        set((state) => ({
          cards: mergePracticeCards(cards, state.cards).cards,
          status: 'ready',
          location,
        }));
      })();
      return loading;
    },

    addCard: async (card, options) => {
      await get().load();
      const existing = get().cards.find((item) => item.positionKey === card.positionKey);
      if (!existing) {
        set((state) => ({ cards: [...state.cards, card] }));
        await persist({ put: [card] });
        return 'added';
      }
      if (options?.onExisting !== 'lapse') return 'exists';
      const now = card.updatedAt;
      const lapsed: PracticeCard = { ...existing, schedule: lapsePracticeSchedule(existing.schedule, now), updatedAt: now };
      set((state) => ({ cards: state.cards.map((item) => (item.id === existing.id ? lapsed : item)) }));
      await persist({ put: [lapsed] });
      return 'lapsed';
    },

    setGameSide: async (key, side) => {
      await get().load();
      const put: PracticeCard[] = [];
      const cards = get().cards.map(card => {
        if (card.origin !== 'own-game' || card.source.gameId !== key || card.suspended === 'disputed') return card;
        const suspended = card.position.toPlay === side ? undefined : 'side';
        if (card.suspended === suspended) return card;
        const next: PracticeCard = { ...card, updatedAt: Date.now(), suspended };
        put.push(next);
        return next;
      });
      if (put.length) {
        set({ cards });
        await persist({ put });
      }
    },

    suspend: async (card) => {
      await get().load();
      const held = get().cards.find(c => c.positionKey === card.positionKey && c.origin === 'own-game'
        && c.source.gameId === card.source.gameId);
      if (!held) return;
      const next: PracticeCard = { ...held, suspended: 'disputed', updatedAt: Date.now() };
      set({ cards: get().cards.map(c => c === held ? next : c) });
      await persist({ put: [next] });
    },

    saveLesson: async (card, attempt, tomorrow, outcome) => {
      await get().load();
      const held = get().cards.find(c => c.positionKey === card.positionKey);
      const now = Date.now();
      const schedule = held?.schedule ?? card.schedule;
      const keepSource = held && !held.suspended;
      const next: PracticeCard = {
        ...card, id: held?.id ?? card.id, createdAt: held?.createdAt ?? card.createdAt,
        origin: keepSource ? held.origin : card.origin, source: keepSource ? held.source : card.source,
        tags: keepSource ? held.tags : card.tags, updatedAt: now,
        schedule: tomorrow ? { ...schedule, dueAt: addLocalDays(now, 1) }
          : outcome ? schedulePracticeOutcome(schedule, outcome, now) : schedule,
        history: attempt ? recordLesson(held?.history, attempt, now) : held?.history,
      };
      set({ cards: held ? get().cards.map(c => c === held ? next : c) : [...get().cards, next] });
      await persist({ put: [next] });
    },

    addCards: async (incoming) => {
      await get().load();
      const known = new Map(get().cards.map(c => [c.positionKey, c]));
      const put: PracticeCard[] = [];
      let added = 0;
      for (const card of incoming) {
        const held = known.get(card.positionKey);
        if (held && (held.origin !== 'own-game' || !card.evidence ||
          (held.evidence && !held.suspended && (held.evidence.checkedAt >= card.evidence.checkedAt ||
            held.evidence.model === card.evidence.model && held.evidence.before > card.evidence.before)))) continue;
        const next = held ? { ...card, id: held.id, createdAt: held.createdAt,
          history: held.history, schedule: held.schedule, updatedAt: Date.now() } : card;
        if (!held) added++;
        known.set(card.positionKey, next);
        put.push(next);
      }
      if (put.length) {
        set({ cards: [...known.values()] });
        await persist({ put });
      }
      return added;
    },

    recordOutcome: async (id, outcome, now = Date.now()) => {
      await get().load();
      const card = get().cards.find((item) => item.id === id);
      if (!card) return null;
      const next: PracticeCard = { ...card, schedule: schedulePracticeOutcome(card.schedule, outcome, now), updatedAt: now };
      set((state) => ({ cards: state.cards.map((item) => (item.id === id ? next : item)) }));
      await persist({ put: [next] });
      return next;
    },

    removeCard: async (id) => {
      await get().load();
      if (!get().cards.some((item) => item.id === id)) return;
      set((state) => ({ cards: state.cards.filter((item) => item.id !== id) }));
      await persist({ remove: [id] });
    },

    importCards: async (incoming) => {
      await get().load();
      const before = new Map(get().cards.map((card) => [card.id, card]));
      const result = mergePracticeCards(get().cards, incoming);
      const changed = result.cards.filter((card) => before.get(card.id) !== card);
      set({ cards: result.cards });
      if (changed.length > 0) await persist({ put: changed });
      return { added: result.added, updated: result.updated, unchanged: result.unchanged };
    },
  };
});

// Every change to the cards recounts what is due. A card made a moment ago is
// due at its creation time, so this has to read the clock now rather than
// reuse the last refresh's.
usePracticeStore.subscribe((state, previous) => {
  if (state.cards !== previous.cards) state.refreshDue();
});

