import type { GameNode, GameRules, GameSettings } from '../types';
import { computeGameReport } from '../utils/gameReport';
import { getEffectiveEvalThresholds } from '../utils/studentLevel';
import type { ReviewEngineContext } from '../utils/progressiveReview';
import { buildOwnGamePuzzleCards, findOwnGamePuzzles, type OwnGamePuzzle } from '../utils/ownGamePuzzles';
import { computeReviewSummary, type ReviewSummary } from '../utils/reviewSummary';
import { loadReviewSummary, saveReviewSummary } from '../utils/reviewSummaryStorage';
import { reviewGameKey } from '../utils/reviewGameTree';
import { reviewRole, saveReviewRole, savedReviewRole, type ReviewRole } from '../utils/reviewRole';
import { replayPracticePosition, type PracticeCard } from '../utils/practiceCards';
import { checkLesson, lessonSearch } from '../utils/playOut';
import { moveLabelGap } from '../utils/moveLabels';
import type { GameStore } from './slices/types';
import { usePracticeStore } from './practiceStore';

/** Whose moves the puzzles and figures are about. */
export function studentSidesFor(root: GameNode) {
  const role = reviewRole(root);
  const side = role === 'study' ? null : role;
  return { side, sides: side ? [side] : [] };
}

/** Correcting a game never changes a manually saved card or another game's statistics. */
export async function changeReviewRole(key: string, role: ReviewRole, state: GameStore | null) {
  saveReviewRole(key, role);
  const side = role === 'study' ? null : role;
  await usePracticeStore.getState().setGameSide(key, side);
  const previous = await loadReviewSummary(key);
  if (!previous || savedReviewRole(key) !== role) return;
  if (state && reviewGameKey(state.rootNode) === key && !state.isGameAnalysisRunning && state.rootNode.children[0]?.analysis) {
    // Persist the chosen side immediately so Progress ("Yours, where known") reflects
    // it right away instead of showing an empty state while puzzle verification runs.
    await saveReviewSummary({ ...previous, studentSide: side });
    await keepReviewResults({
      root: state.rootNode, settings: state.settings, rules: state.settings.gameRules,
      engine: { engineSource: state.settings.engineSource, backend: state.engineBackend },
      libraryItemId: previous.libraryItemId, source: previous.source, now: previous.reviewedAt, key,
    });
    return;
  }
  // Both sides' move stats are retained. Old aggregate puzzle tags cannot be
  // attributed to a different player without reopening the source game.
  await saveReviewSummary({ ...previous, studentSide: side, puzzles: { missed: 0, onlyMove: 0, missedTags: {} } });
}

/** The puzzles on the reviewed main line under `root`. */
function candidatePuzzles(args: {
  root: GameNode;
  settings: GameSettings;
  sides: readonly ('black' | 'white')[];
}): OwnGamePuzzle[] {
  const thresholds = getEffectiveEvalThresholds(args.settings);
  const report = computeGameReport({ currentNode: args.root, thresholds, labelThresholds: thresholds });
  return findOwnGamePuzzles({
    entries: report.moveEntries,
    thresholds,
    sides: args.sides,
    minVisits: 0,
    forVerification: true,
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
  engine: ReviewEngineContext;
  libraryItemId: string | null;
  source: ReviewSummary['source'];
  now?: number;
  key?: string;
  signal?: AbortSignal;
}): Promise<{ summary: ReviewSummary; cardsAdded: number }> {
  const now = args.now ?? Date.now();
  const key = args.key ?? reviewGameKey(args.root);
  const { side, sides } = studentSidesFor(args.root);
  const thresholds = getEffectiveEvalThresholds(args.settings);
  const proposed = side ? candidatePuzzles({ ...args, sides })
    .sort((a, b) => b.pointsLost - a.pointsLost || b.gap - a.gap).slice(0, 2) : [];
  const puzzles: OwnGamePuzzle[] = [];
  const cards: PracticeCard[] = [];
  const engine = lessonSearch(args.settings, true, args.engine.backend);
  args.signal?.throwIfAborted();
  args.signal?.addEventListener('abort', engine.cancel, { once: true });
  try {
    for (const puzzle of proposed) {
      const [candidate] = buildOwnGamePuzzleCards({ puzzles: [puzzle], root: args.root, rules: args.rules, gameId: key, now });
      if (!candidate) continue;
      const position = replayPracticePosition(candidate.position);
      if (!position) continue;
      const verified = await checkLesson(candidate, position, engine, moveLabelGap(thresholds));
      if (verified) {
        cards.push(verified);
        puzzles.push(puzzle);
      } else {
        await usePracticeStore.getState().suspend(candidate);
      }
    }
  } catch {
    // Interactive work, timeouts or offline models can interrupt verification.
    // Keep completed checks and the game report, never guess an answer key.
  } finally {
    args.signal?.removeEventListener('abort', engine.cancel);
    engine.cancel();
  }
  args.signal?.throwIfAborted();
  if (reviewRole(args.root) !== (side ?? 'study')) return keepReviewResults(args);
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
