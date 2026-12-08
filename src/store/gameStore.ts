/**
 * The app's one store, `useGameStore`, composed from the slices in
 * `./slices`. Each slice owns its part of the state and the actions on it;
 * what several slices share (run tokens, AI timers, edit history, review
 * bookkeeping, the initial position) lives in `./slices/shared`.
 *
 * Importers keep using this module: the store, its type and the helpers that
 * used to be defined here are re-exported below.
 */
import { createWithEqualityFn as create } from 'zustand/traditional';
import type { GameStore } from './slices/types';
import { createPlaySlice } from './slices/playSlice';
import { createEditSlice } from './slices/editSlice';
import { createLibrarySlice } from './slices/librarySlice';
import { createUiSlice, queueNotifications } from './slices/uiSlice';
import { createAnalysisSlice, trackAnalysisCacheSize } from './slices/analysisSlice';
import { createGameAnalysisSlice } from './slices/gameAnalysisSlice';
import { createAiSlice, watchForStrandedAi } from './slices/aiSlice';
import { createStudySlice, finishGuidedReviewAfterAnalysis } from './slices/studySlice';

export type { GameStore } from './slices/types';
export { isAnalysisCanceled } from './slices/shared/analysisJobs';
export { gameReviewHasWork, REVIEW_OFFER_MIN_MOVES, storeGameNodeAnalysis } from './slices/shared/gameReview';
export { setNotificationHeld } from './slices/uiSlice';
export { heuristicLegalMoves } from './slices/aiSlice';

export const useGameStore = create<GameStore>((...a) => ({
  ...createPlaySlice(...a),
  ...createEditSlice(...a),
  ...createLibrarySlice(...a),
  ...createUiSlice(...a),
  ...createAnalysisSlice(...a),
  ...createGameAnalysisSlice(...a),
  ...createAiSlice(...a),
  ...createStudySlice(...a),
}));

// Subscriptions that react to the store as a whole. Listeners run in the
// order they subscribed, so these keep the order they were made in before
// the split.
watchForStrandedAi(useGameStore);
finishGuidedReviewAfterAnalysis(useGameStore);
queueNotifications(useGameStore);
trackAnalysisCacheSize(useGameStore);
