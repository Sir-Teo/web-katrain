import type { GameNode, GameRules, GameSettings } from '../types';
import { computeGameReport } from '../utils/gameReport';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import { REVIEW_KEY_SATISFIED_VISITS, reviewKeyMoveBudget } from '../utils/progressiveReview';
import { buildOwnGamePuzzleCards, findOwnGamePuzzles, type OwnGamePuzzle } from '../utils/ownGamePuzzles';
import { computeReviewSummary, type ReviewSummary } from '../utils/reviewSummary';
import { saveReviewSummary } from '../utils/reviewSummaryStorage';
import { mainLineNodes, reviewGameKey } from '../utils/reviewGameTree';
import { decideStudentSide } from '../utils/studentSide';
import { loadRankHistory } from '../utils/rankHistory';
import { OGS_SYNC_USERNAME_STORAGE_KEY } from '../utils/ogsSync';
import { readLocalStorage } from '../utils/storage';
import { usePracticeStore } from './practiceStore';

/**
 * What a finished review leaves behind, whether it ran on the open board
 * ("Review game") or in the background (Batch review): the game's summary for
 * the Progress view, and its puzzles as practice cards.
 */

/** The depth a position must have been searched to for its puzzle to count: the key-move search's. */
export function puzzleMinVisits(settings: Pick<GameSettings, 'katagoVisits'>, engine: Parameters<typeof reviewKeyMoveBudget>[1]): number {
  return Math.min(reviewKeyMoveBudget(settings, engine).visits, REVIEW_KEY_SATISFIED_VISITS);
}

/** Whose moves the puzzles and figures are about. */
export function studentSidesFor(root: GameNode) {
  const decided = decideStudentSide({
    root,
    line: mainLineNodes(root),
    rankHistory: loadRankHistory(),
    ogsUsername: readLocalStorage(OGS_SYNC_USERNAME_STORAGE_KEY),
  });
  return { side: decided.side, sides: decided.side ? [decided.side] : (['black', 'white'] as const) };
}

/** The puzzles on the reviewed main line under `root`. */
export function findReviewPuzzles(args: {
  root: GameNode;
  settings: GameSettings;
  engine: Parameters<typeof reviewKeyMoveBudget>[1];
  sides: readonly ('black' | 'white')[];
}): OwnGamePuzzle[] {
  const thresholds = getEffectiveEvalThresholds(args.settings);
  const report = computeGameReport({ currentNode: args.root, thresholds, labelThresholds: thresholds });
  return findOwnGamePuzzles({
    entries: report.moveEntries,
    thresholds,
    sides: args.sides,
    minVisits: puzzleMinVisits(args.settings, args.engine),
  });
}

/**
 * Summarizes a reviewed game, keeps its puzzles as practice cards and its
 * summary in storage. Resolves to the summary and how many cards were new.
 */
export async function keepReviewResults(args: {
  root: GameNode;
  rules: GameRules;
  settings: GameSettings;
  engine: Parameters<typeof reviewKeyMoveBudget>[1];
  libraryItemId: string | null;
  source: ReviewSummary['source'];
  now?: number;
  key?: string;
}): Promise<{ summary: ReviewSummary; cardsAdded: number }> {
  const now = args.now ?? Date.now();
  const key = args.key ?? reviewGameKey(args.root);
  const { side, sides } = studentSidesFor(args.root);
  const puzzles = findReviewPuzzles({ root: args.root, settings: args.settings, engine: args.engine, sides });
  const cards = buildOwnGamePuzzleCards({ puzzles, root: args.root, rules: args.rules, gameId: key, now });
  const cardsAdded = cards.length > 0 ? await usePracticeStore.getState().addCards(cards) : 0;
  const summary = computeReviewSummary({
    root: args.root,
    key,
    thresholds: getEffectiveEvalThresholds(args.settings),
    libraryItemId: args.libraryItemId,
    source: args.source,
    studentSide: side,
    puzzles,
    now,
  });
  await saveReviewSummary(summary);
  return { summary, cardsAdded };
}
