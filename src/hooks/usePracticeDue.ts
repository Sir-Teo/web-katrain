import { useEffect } from 'react';
import { usePracticeStore } from '../store/practiceStore';
import { addLocalDays } from '../utils/practiceScheduler';

/** setTimeout's ceiling; a longer delay fires at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * The practice badges' count: loads the cards once, and recounts what is due
 * when only the clock has changed -- the tab coming back into view after a
 * night away, or local midnight passing with the app open. Cards fall due at
 * the start of a day, so those are the moments the count can grow on its own.
 */
export function usePracticeDue(): { dueCount: number; cardCount: number } {
  const dueCount = usePracticeStore((state) => state.dueCount);
  const cardCount = usePracticeStore((state) => state.cards.length);

  useEffect(() => {
    void usePracticeStore.getState().load();
    const refresh = () => usePracticeStore.getState().refreshDue();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleMidnight = () => {
      const now = Date.now();
      // A second past midnight, so the recount reads the new day.
      const delay = Math.min(addLocalDays(now, 1) - now + 1000, MAX_TIMEOUT_MS);
      timer = setTimeout(() => {
        refresh();
        scheduleMidnight();
      }, delay);
    };
    scheduleMidnight();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return { dueCount, cardCount };
}

/** "3 due" for a badge; null when there is nothing to show. */
export function practiceDueBadgeText(dueCount: number): string | null {
  if (dueCount <= 0) return null;
  return `${dueCount > 99 ? '99+' : dueCount} due`;
}

/** The accessible name of a control that opens practice, with its count. */
export function practiceActionLabel(label: string, dueCount: number): string {
  if (dueCount <= 0) return label;
  return `${label}, ${dueCount} ${dueCount === 1 ? 'card' : 'cards'} due`;
}
