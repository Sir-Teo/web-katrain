import { useEffect } from 'react';
import { useGameStore } from '../store/gameStore';
import { getPwaInstallEngaged, markPwaInstallEngaged } from '../utils/pwa';
import { createPwaEngagementTracker } from '../utils/pwaEngagement';

/**
 * Watches the game for the first real use -- a game's worth of moves, or a
 * review run to the end -- and records it, which is what lets the install card
 * appear. Saving and opening games record it where they happen in Layout.
 *
 * Nothing to watch once it has been recorded, on this visit or an earlier one,
 * so the store listener comes off as soon as it has done its job.
 */
export function usePwaInstallEngagement(): void {
  useEffect(() => {
    if (getPwaInstallEngaged()) return;
    let unsubscribe: (() => void) | null = null;
    const observe = createPwaEngagementTracker(() => {
      markPwaInstallEngaged();
      unsubscribe?.();
      unsubscribe = null;
    });
    unsubscribe = useGameStore.subscribe(observe);
    return () => {
      unsubscribe?.();
      unsubscribe = null;
    };
  }, []);
}
