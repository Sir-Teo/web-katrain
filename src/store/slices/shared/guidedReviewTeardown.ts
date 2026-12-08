import type { GameStore } from '../types';

/**
 * What ending a guided review puts back: read-first returns to how the
 * student had it, rather than staying on because the review switched it on.
 */
export const guidedReviewTeardown = (state: Pick<GameStore, 'guidedReview' | 'readFirst'>) => ({
  guidedReview: null,
  readFirst: state.guidedReview && !state.guidedReview.readFirstBefore ? null : state.readFirst,
});
