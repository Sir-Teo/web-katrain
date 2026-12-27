import { readLocalStorage, writeLocalStorage } from './storage';
import { isPracticeDue, selectPracticeSession } from './practiceScheduler';
import { PUZZLE_TAGS, isPuzzleTag, puzzleTagLabel } from './puzzleTags';
import type { PracticeCard } from './practiceCards';
import { translate, type PlainMessageKey } from '../i18n/translate';
import type { AppLocaleId } from '../types';

/**
 * Steering Practice's daily set: how many cards, on which topic, from which
 * game. With no topic and no game it is the plain daily set -- what is due,
 * reviews first. A topic or a game narrows it to the cards that match and,
 * when too few of those are due, tops it up with the next ones coming due:
 * asking for ko means practising ko now, not being told nothing is due.
 * "Drill this game" asks for every card from one game, in move order.
 */
export interface PracticeSetFilter {
  /** A card tag: a puzzle tag, or where the card came from ('own-game', 'drill', 'remembered'). */
  tag: string | null;
  /** An own-game card's game (its review key, `source.gameId`). */
  gameId: string | null;
  size: number;
}

export const PRACTICE_SET_SIZES = [5, 10, 20] as const;
export const DEFAULT_PRACTICE_SET: PracticeSetFilter = { tag: null, gameId: null, size: 5 };
export const PRACTICE_SET_KEY = 'web-katrain:practice-set:v1';

/** Where a card came from, as the topic list names it. */
const ORIGIN_TOPICS: Record<string, PlainMessageKey> = {
  'own-game': 'practice.topic.own-game',
  drill: 'practice.topic.drill',
  remembered: 'practice.topic.remembered',
};

const validSize = (value: unknown): number =>
  PRACTICE_SET_SIZES.includes(value as (typeof PRACTICE_SET_SIZES)[number]) ? (value as number) : DEFAULT_PRACTICE_SET.size;

const validTag = (value: unknown): string | null =>
  typeof value === 'string' && (isPuzzleTag(value) || value in ORIGIN_TOPICS) ? value : null;

/** The count and topic last chosen; the game is never kept, it is asked for each time. */
export function loadPracticeSetPreference(read: (key: string) => string | null = readLocalStorage): PracticeSetFilter {
  try {
    const raw = JSON.parse(read(PRACTICE_SET_KEY) ?? 'null') as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_PRACTICE_SET;
    return { tag: validTag(raw.tag), gameId: null, size: validSize(raw.size) };
  } catch {
    return DEFAULT_PRACTICE_SET;
  }
}

export function savePracticeSetPreference(
  filter: PracticeSetFilter,
  write: (key: string, value: string) => boolean = writeLocalStorage
): void {
  write(PRACTICE_SET_KEY, JSON.stringify({ tag: validTag(filter.tag), size: validSize(filter.size) }));
}

/** A requested set with anything missing or unknown filled from `base`. */
export function resolvePracticeSet(requested: Partial<PracticeSetFilter> | null, base: PracticeSetFilter): PracticeSetFilter {
  if (!requested) return base;
  return {
    tag: requested.tag === undefined ? base.tag : validTag(requested.tag),
    gameId: requested.gameId === undefined ? base.gameId : (typeof requested.gameId === 'string' && requested.gameId ? requested.gameId : null),
    size: requested.size === undefined ? base.size : validSize(requested.size),
  };
}

type SetCard = Pick<PracticeCard, 'history' | 'suspended' | 'id' | 'tags' | 'origin' | 'source' | 'schedule' | 'createdAt'>;

export function matchesPracticeSet(card: SetCard, filter: Pick<PracticeSetFilter, 'tag' | 'gameId'>): boolean {
  if (card.suspended) return false;
  if (filter.gameId && card.source.gameId !== filter.gameId) return false;
  if (filter.tag && !card.tags.includes(filter.tag) && card.origin !== filter.tag) return false;
  return true;
}

/** The cards to ask this round. */
export function selectPracticeSet<T extends SetCard>(
  cards: readonly T[],
  now: number,
  filter: PracticeSetFilter,
  exclude?: ReadonlySet<string>
): T[] {
  const size = validSize(filter.size);
  const matching = cards.filter((card) => matchesPracticeSet(card, filter));
  if (filter.gameId) {
    // A game drilled whole, in the order it was played.
    return matching
      .filter((card) => !exclude?.has(card.id))
      .sort((a, b) => a.source.moveNumber - b.source.moveNumber || a.id.localeCompare(b.id))
      .slice(0, size);
  }
  const due = selectPracticeSession(matching, now, size, exclude);
  // Reserve one place in a full daily set for a recent checked mistake,
  // while still asking the most overdue reviews first.
  if (!filter.tag && size > 1 && due.length === size && due.every(c => c.schedule.reviews > 0)) {
    const newest = matching.filter(c => (c.history || c.origin === 'own-game' && c.tags.includes('missed'))
      && !c.schedule.reviews && isPracticeDue(c.schedule, now) && !exclude?.has(c.id))
      .sort((a, b) => (b.history?.lastAt ?? b.createdAt) - (a.history?.lastAt ?? a.createdAt))[0];
    if (newest) due[size - 1] = newest;
  }
  if (!filter.tag || due.length >= size) return due;
  const taken = new Set(due.map((card) => card.id));
  const ahead = matching
    .filter((card) => !taken.has(card.id) && !exclude?.has(card.id) && !isPracticeDue(card.schedule, now))
    .sort((a, b) => a.schedule.dueAt - b.schedule.dueAt || a.id.localeCompare(b.id));
  return [...due, ...ahead].slice(0, size);
}

export interface PracticeSetOptions {
  topics: Array<{ tag: string; label: string; count: number }>;
  games: Array<{ gameId: string; title: string; count: number }>;
}

/** Keep a selected topic or game visible even after its last card disappears.
 * Otherwise the browser displays "All" while a hidden filter excludes every card. */
export function practiceSetOptions(
  cards: readonly SetCard[], locale: AppLocaleId = 'en', selected?: PracticeSetFilter,
): PracticeSetOptions {
  const counts = new Map<string, number>();
  const games = new Map<string, { title: string; count: number; latest: number }>();
  for (const card of cards) {
    if (card.suspended) continue;
    const tags = new Set([card.origin, ...card.tags]);
    for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    const gameId = card.source.gameId;
    if (gameId) {
      const held = games.get(gameId);
      games.set(gameId, {
        title: held?.title ?? card.source.title,
        count: (held?.count ?? 0) + 1,
        latest: Math.max(held?.latest ?? 0, card.createdAt),
      });
    }
  }
  const topics: PracticeSetOptions['topics'] = [];
  for (const [tag, key] of Object.entries(ORIGIN_TOPICS)) {
    const count = counts.get(tag) ?? 0;
    if (count > 0 || selected?.tag === tag) topics.push({ tag, label: translate(locale, key), count });
  }
  for (const tag of PUZZLE_TAGS) {
    const count = counts.get(tag) ?? 0;
    if (count > 0 || selected?.tag === tag) topics.push({ tag, label: puzzleTagLabel(tag, locale), count });
  }
  if (selected?.gameId && !games.has(selected.gameId)) {
    games.set(selected.gameId, { title: translate(locale, 'practice.set.oneGame'), count: 0, latest: 0 });
  }
  return {
    topics,
    games: [...games.entries()]
      .sort((a, b) => b[1].latest - a[1].latest)
      .map(([gameId, game]) => ({ gameId, title: game.title, count: game.count })),
  };
}

/**
 * "Ko, up to 10 cards", "Game: Ann vs Bob, up to 5 cards", for the set's
 * summary line. The topic is named from `options`, so build them in the same
 * locale.
 */
export function describePracticeSet(filter: PracticeSetFilter, options: PracticeSetOptions, locale: AppLocaleId = 'en'): string {
  const size = filter.size;
  const game = filter.gameId
    ? options.games.find((item) => item.gameId === filter.gameId)?.title ?? translate(locale, 'practice.set.oneGame')
    : null;
  const topic = filter.tag ? options.topics.find((item) => item.tag === filter.tag)?.label ?? filter.tag : null;
  if (game !== null && topic !== null) return translate(locale, 'practice.set.summary.gameTopic', { game, topic, size });
  if (game !== null) return translate(locale, 'practice.set.summary.game', { game, size });
  if (topic !== null) return translate(locale, 'practice.set.summary.topic', { topic, size });
  return translate(locale, 'practice.set.summary.all', { size });
}
