import { describe, expect, it } from 'vitest';
import {
  addLocalDays,
  countDuePractice,
  createPracticeSchedule,
  describePracticeBox,
  describePracticeDue,
  lapsePracticeSchedule,
  LEITNER_INTERVAL_DAYS,
  LEITNER_TOP_BOX,
  schedulePracticeOutcome,
  selectPracticeSession,
  startOfLocalDay,
  type PracticeSchedule,
} from '../src/utils/practiceScheduler';

// 8pm local time, so "tomorrow" is four hours away rather than twenty-four.
const EVENING = new Date(2026, 2, 10, 20, 0, 0).getTime();
const DAY = 86_400_000;

const card = (id: string, schedule: Partial<PracticeSchedule>, createdAt = EVENING - DAY) => ({
  id,
  createdAt,
  schedule: { ...createPracticeSchedule(createdAt), ...schedule },
});

describe('Leitner intervals', () => {
  it('moves a card up one box per Good, with 1/3/7/14/30-day gaps, and stops at the top', () => {
    let schedule = createPracticeSchedule(EVENING);
    expect(schedule).toMatchObject({ box: 0, dueAt: EVENING, reviews: 0 });

    const seen: Array<{ box: number; days: number }> = [];
    let now = EVENING;
    for (let i = 0; i < 7; i++) {
      schedule = schedulePracticeOutcome(schedule, 'good', now);
      seen.push({ box: schedule.box, days: Math.round((schedule.dueAt - startOfLocalDay(now)) / DAY) });
      now = schedule.dueAt + 9 * 3_600_000; // answered at 9am on the due day
    }

    expect(seen.map((s) => s.box)).toEqual([1, 2, 3, 4, 5, 5, 5]);
    expect(seen.map((s) => s.days)).toEqual([...LEITNER_INTERVAL_DAYS, 30, 30]);
    expect(schedule.box).toBe(LEITNER_TOP_BOX);
    expect(schedule.reviews).toBe(7);
  });

  it('makes a card due at local midnight, not twenty-four hours later', () => {
    const next = schedulePracticeOutcome(createPracticeSchedule(EVENING), 'good', EVENING);

    expect(next.dueAt).toBe(new Date(2026, 2, 11, 0, 0, 0).getTime());
    // So the next evening, an hour earlier than today's session, it is waiting.
    expect(next.dueAt <= EVENING + DAY - 3_600_000).toBe(true);
  });

  it('counts calendar days across a daylight-saving change', () => {
    const start = new Date(2026, 2, 7, 12).getTime();
    const due = addLocalDays(start, 3);

    expect(new Date(due).getHours()).toBe(0);
    expect(new Date(due).getDate()).toBe(10);
  });
});

describe('lapses', () => {
  it('sends a missed card back to box 1, due tomorrow', () => {
    let schedule = createPracticeSchedule(EVENING);
    schedule = schedulePracticeOutcome(schedule, 'good', EVENING);
    schedule = schedulePracticeOutcome(schedule, 'good', EVENING + DAY);
    schedule = schedulePracticeOutcome(schedule, 'good', EVENING + 4 * DAY);
    expect(schedule.box).toBe(3);

    const missed = schedulePracticeOutcome(schedule, 'again', EVENING + 11 * DAY);

    expect(missed.box).toBe(1);
    expect(missed.dueAt).toBe(addLocalDays(EVENING + 11 * DAY, 1));
    expect(missed.lapses).toBe(1);
    expect(missed.lastOutcome).toBe('again');
  });

  it('only counts a lapse when the card had been answered Good', () => {
    let schedule = schedulePracticeOutcome(createPracticeSchedule(EVENING), 'again', EVENING);
    expect(schedule.lapses).toBe(0);
    schedule = schedulePracticeOutcome(schedule, 'again', EVENING + DAY);
    expect(schedule.lapses).toBe(0);
    schedule = schedulePracticeOutcome(schedule, 'good', EVENING + 2 * DAY);
    schedule = schedulePracticeOutcome(schedule, 'again', EVENING + 5 * DAY);
    expect(schedule.lapses).toBe(1);
  });

  it('treats failing the position again in a drill as a lapse, due at once', () => {
    let schedule = createPracticeSchedule(EVENING);
    schedule = schedulePracticeOutcome(schedule, 'good', EVENING);
    schedule = schedulePracticeOutcome(schedule, 'good', EVENING + DAY);
    const later = EVENING + 2 * DAY;

    const lapsed = lapsePracticeSchedule(schedule, later);

    expect(lapsed).toMatchObject({ box: 1, dueAt: later, lapses: 1, reviews: 2 });
    // A card never practised just stays new, and due.
    const fresh = lapsePracticeSchedule(createPracticeSchedule(EVENING), later);
    expect(fresh).toMatchObject({ box: 0, dueAt: EVENING, lapses: 0 });
  });
});

describe('due ordering', () => {
  it('asks due reviews first, most overdue first, then new cards newest first', () => {
    const cards = [
      card('new-old', {}, EVENING - 5 * DAY),
      card('review-recent', { box: 2, reviews: 2, dueAt: EVENING - DAY }),
      card('new-young', {}, EVENING - 2 * 3_600_000),
      card('review-overdue', { box: 4, reviews: 4, dueAt: EVENING - 6 * DAY }),
      card('not-due', { box: 3, reviews: 3, dueAt: EVENING + DAY }),
      card('review-tie-low-box', { box: 1, reviews: 1, dueAt: EVENING - DAY }),
    ];

    const session = selectPracticeSession(cards, EVENING, 10);

    expect(session.map((c) => c.id)).toEqual([
      'review-overdue',
      'review-tie-low-box',
      'review-recent',
      'new-young',
      'new-old',
    ]);
    expect(countDuePractice(cards, EVENING)).toBe(5);
  });

  it('takes five by default and can leave out cards already asked', () => {
    const cards = Array.from({ length: 8 }, (_, i) => card(`c${i}`, {}, EVENING - i * 1000));

    expect(selectPracticeSession(cards, EVENING).map((c) => c.id)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
    expect(selectPracticeSession(cards, EVENING, 5, new Set(['c0', 'c1', 'c2', 'c3', 'c4'])).map((c) => c.id))
      .toEqual(['c5', 'c6', 'c7']);
    expect(selectPracticeSession([], EVENING)).toEqual([]);
  });

  it('counts a card due the moment its day starts', () => {
    const due = schedulePracticeOutcome(createPracticeSchedule(EVENING), 'good', EVENING).dueAt;
    const cards = [card('a', { box: 1, reviews: 1, dueAt: due })];

    expect(countDuePractice(cards, due - 1)).toBe(0);
    expect(countDuePractice(cards, due)).toBe(1);
  });
});

describe('copy', () => {
  it('says when a card comes back and where it sits', () => {
    expect(describePracticeDue(EVENING, EVENING)).toBe('today');
    expect(describePracticeDue(addLocalDays(EVENING, 1), EVENING)).toBe('tomorrow');
    expect(describePracticeDue(addLocalDays(EVENING, 7), EVENING)).toBe('in 7 days');
    expect(describePracticeBox(0)).toBe('New');
    expect(describePracticeBox(3)).toBe('Box 3 of 5');
  });
});
