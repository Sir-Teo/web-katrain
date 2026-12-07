import type { GameNode } from '../types';
import { loadReviewSummary } from '../utils/reviewSummaryStorage';
import { reviewGameKey } from '../utils/reviewGameTree';
import { gameReviewHasWork, useGameStore } from './gameStore';
import { installBatchReview } from './batchReviewStore';
import { keepReviewResults } from './reviewResults';

/**
 * The study features' background work, started once per page after the app
 * (main.tsx):
 *
 * - Batch review's queue resumes where the last page left it.
 * - A game opened after a review -- in the background or on the board -- has
 *   its review put back from the stored evaluations at once, and is not
 *   offered "Review game" again.
 * - A "Review game" that runs to the end on the open board leaves the same
 *   summary and puzzles a batch review would.
 */

/** Puts back the review of a game opened after one, if it had one. */
async function restoreReviewOf(root: GameNode): Promise<void> {
  if (!root.children.length) return;
  const summary = await loadReviewSummary(reviewGameKey(root));
  if (!summary || useGameStore.getState().rootNode !== root) return;
  await useGameStore.getState().restorePersistedReview({ reviewed: true });
}

/** Keeps the results of a "Review game" that just finished on the open board. */
async function keepOpenReview(): Promise<void> {
  const state = useGameStore.getState();
  if (gameReviewHasWork(state)) return;
  await keepReviewResults({
    root: state.rootNode,
    rules: state.settings.gameRules,
    settings: state.settings,
    engine: { engineSource: state.settings.engineSource, backend: state.engineBackend },
    libraryItemId: null,
    source: 'review',
  });
}

let installed = false;

export function installStudyServices(): void {
  if (installed) return;
  installed = true;
  installBatchReview();
  void restoreReviewOf(useGameStore.getState().rootNode).catch(() => undefined);
  useGameStore.subscribe((state, previous) => {
    if (state.rootNode !== previous.rootNode) {
      void restoreReviewOf(state.rootNode).catch(() => undefined);
      return;
    }
    const reviewEnded = previous.isGameAnalysisRunning && previous.gameAnalysisType === 'review' && !state.isGameAnalysisRunning;
    if (reviewEnded) void keepOpenReview().catch(() => undefined);
  });
}
