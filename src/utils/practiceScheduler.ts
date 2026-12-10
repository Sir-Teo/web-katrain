/**
 * When to show a practice card again: a Leitner box schedule.
 *
 * Why Leitner rather than SM-2. A Go position yields one honest bit -- found
 * the move, or did not -- and SM-2 is built around a 0-5 self-rating that
 * steers a per-card ease factor. Fed only Again/Good it degenerates into fixed
 * multipliers anyway, and its ease can only fall: a position missed a few times
 * early sinks into "ease hell" and is shown far too often for good. Fixed boxes
 * are what GoProblems and most paper flashcard systems use, they never drift,
 * and they can be explained in one line -- "box 3 of 5, next in a week" --
 * which matters for a schedule people are asked to trust.
 *
 * The boxes:
 *   0       never answered (a new card)
 *   1..5    answered; the card comes back after 1, 3, 7, 14 or 30 days
 * Good moves a card up one box, to at most the last. Again sends it to box 1:
 * seen tomorrow, and climbing from the start.
 *
 * Due dates fall on local midnight, not "24 hours later". Someone practising
 * at 8pm should find tomorrow's cards there when they sit down at 7pm the next
 * evening; an exact interval would hide them for one more hour and break the
 * daily habit this exists to build.
 */

import { translate, translatePlural } from '../i18n/translate';
import type { AppLocaleId } from '../types';

export const LEITNER_INTERVAL_DAYS = [1, 3, 7, 14, 30] as const;
export const LEITNER_TOP_BOX = LEITNER_INTERVAL_DAYS.length;

/** How many cards a daily session asks. */
const DAILY_PRACTICE_SIZE = 5;

export type PracticeOutcome = 'again' | 'good';

export interface PracticeSchedule {
  /** 0 for a card never answered, otherwise 1..LEITNER_TOP_BOX. */
  box: number;
  /** When the card is next due, ms since the epoch. A new card is due at once. */
  dueAt: number;
  /** Answers recorded, either outcome. */
  reviews: number;
  /** Times a card answered Good was then missed: an Again, or a failed drill. */
  lapses: number;
  lastReviewedAt: number | null;
  lastOutcome: PracticeOutcome | null;
}

export function createPracticeSchedule(now: number): PracticeSchedule {
  return { box: 0, dueAt: now, reviews: 0, lapses: 0, lastReviewedAt: null, lastOutcome: null };
}

export function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * Local midnight `days` days after the day `ms` falls on. Through the calendar
 * rather than `days * 86400000`, so a daylight-saving change in between still
 * lands on midnight.
 */
export function addLocalDays(ms: number, days: number): number {
  const date = new Date(startOfLocalDay(ms));
  date.setDate(date.getDate() + days);
  return date.getTime();
}

function intervalDaysForBox(box: number): number {
  const index = Math.max(1, Math.min(LEITNER_TOP_BOX, Math.round(box))) - 1;
  return LEITNER_INTERVAL_DAYS[index]!;
}

export function schedulePracticeOutcome(schedule: PracticeSchedule, outcome: PracticeOutcome, now: number): PracticeSchedule {
  const box = outcome === 'good' ? Math.min(LEITNER_TOP_BOX, Math.max(0, schedule.box) + 1) : 1;
  return {
    box,
    dueAt: addLocalDays(now, intervalDaysForBox(box)),
    reviews: schedule.reviews + 1,
    lapses: schedule.lapses + (outcome === 'again' && schedule.lastOutcome === 'good' ? 1 : 0),
    lastReviewedAt: now,
    lastOutcome: outcome,
  };
}

/**
 * Failing a position again in a drill, outside practice. That is as much a
 * miss as an Again, and arguably a better-measured one -- it happened in a real
 * review rather than in a session the player knew was a test -- so the card is
 * due again at once, from box 1 if it had climbed at all.
 */
export function lapsePracticeSchedule(schedule: PracticeSchedule, now: number): PracticeSchedule {
  if (schedule.box === 0) return { ...schedule, dueAt: Math.min(schedule.dueAt, now) };
  return {
    ...schedule,
    box: 1,
    dueAt: now,
    lapses: schedule.lapses + (schedule.lastOutcome === 'good' ? 1 : 0),
    lastOutcome: 'again',
  };
}

export function isPracticeDue(schedule: PracticeSchedule, now: number): boolean {
  return schedule.dueAt <= now;
}

function isPracticeUnseen(schedule: PracticeSchedule): boolean {
  return schedule.reviews === 0;
}

type Scheduled = { id: string; createdAt: number; schedule: PracticeSchedule };

/**
 * Cards ready to practise: every card whose due date has come, new ones
 * included. This is the number on the "N due" badges.
 */
export function countDuePractice(cards: readonly Scheduled[], now: number): number {
  let count = 0;
  for (const card of cards) if (isPracticeDue(card.schedule, now)) count++;
  return count;
}

/**
 * The cards for one session, in the order to ask them.
 *
 * Reviews first -- a card that has been answered and come due again is the
 * point of spacing, and it decays while it waits -- most overdue first, the
 * lower box breaking a tie since it is the less secure. Then new cards, newest
 * first: the mistake made yesterday is the one still worth something, and a
 * backlog from a drill of forty positions should not bury it.
 */
export function selectPracticeSession<T extends Scheduled>(
  cards: readonly T[],
  now: number,
  size: number = DAILY_PRACTICE_SIZE,
  exclude?: ReadonlySet<string>
): T[] {
  const ready = cards.filter((card) => isPracticeDue(card.schedule, now) && !exclude?.has(card.id));
  const reviews = ready
    .filter((card) => !isPracticeUnseen(card.schedule))
    .sort((a, b) => a.schedule.dueAt - b.schedule.dueAt || a.schedule.box - b.schedule.box || a.createdAt - b.createdAt);
  const fresh = ready
    .filter((card) => isPracticeUnseen(card.schedule))
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  return [...reviews, ...fresh].slice(0, Math.max(0, size));
}

/** "today", "tomorrow", "in 3 days", for the reveal after an answer. */
export function describePracticeDue(dueAt: number, now: number, locale: AppLocaleId = 'en'): string {
  const days = Math.round((startOfLocalDay(dueAt) - startOfLocalDay(now)) / 86_400_000);
  if (days <= 0) return translate(locale, 'practice.due.today');
  if (days === 1) return translate(locale, 'practice.due.tomorrow');
  return translatePlural(locale, 'practice.due.inDays', days, { count: days });
}

export function describePracticeBox(box: number, locale: AppLocaleId = 'en'): string {
  return box <= 0
    ? translate(locale, 'practice.box.new')
    : translate(locale, 'practice.box.number', { box: Math.min(box, LEITNER_TOP_BOX), total: LEITNER_TOP_BOX });
}
