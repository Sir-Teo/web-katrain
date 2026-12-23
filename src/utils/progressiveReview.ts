import { EMBEDDED_BACKEND, EMBEDDED_GPU_BACKEND } from '../engine/katago/embeddedConfig';
import type { ModelTierId } from '../engine/katago/modelTiers';
import type { GameSettings } from '../types';
import type { MoveReportEntry } from './gameReport';
import { keyMomentImportance } from './keyMoments';
import { clampAnalysisVisits } from './visitPresets';

/**
 * "Review game" in two passes, so the graph and report of a long game are
 * usable after one shallow search of every move, not a full review of each.
 *
 * 1. **Pass.** A shallow search of every position on the line, in order and
 *    with the search tree carried from each position to the next. It is enough
 *    for the graph, the move-quality bands and the report, which read it as
 *    preliminary while the review runs.
 * 2. **Key moves.** The moves the pass found most costly (points lost plus the
 *    win-rate swing, as the guided review ranks them) are searched again
 *    deeper, the position before and after each, and replace the pass's
 *    figures in place. The guided review picks its moments from the result.
 *
 * A value-only sweep (the "quick graph") is not a usable first pass: on the
 * bundled network its point losses correlated 0.26 with a 100-visit search
 * over a 231-move game and found 2 of that search's 5 costliest moves among
 * its top 12, where a 16-visit search found all 5 (docs/engine.md).
 */

export type GameReviewPhase = 'pass' | 'keyMoves';

/** How many of the pass's costliest moves the second phase searches again. */
export const REVIEW_KEY_MOVE_COUNT = 12;

export interface ReviewEngineContext {
  engineSource: GameSettings['engineSource'];
  /** The browser backend the engine reported, or null before it started. */
  backend: string | null | undefined;
  /** The named network in use (utils/reviewNetwork), or null for any other. */
  tier?: ModelTierId | null;
  /** The built-in engine's reference mode, which already runs one thread to its full visits. */
  reference?: boolean;
}

const isFastEngine = (engine: ReviewEngineContext): boolean =>
  engine.engineSource === 'local' || engine.backend === 'webgpu' || engine.backend === EMBEDDED_GPU_BACKEND;

/**
 * The Strong network on a processor evaluates a few positions a second, but
 * three of its visits judge a move better than eight of a small network's
 * (docs/engine.md, "Which network reviews"). So the pass takes few visits and
 * enough time to finish them: cut off at the small networks' 300 ms, a search
 * ended on the first look at the position and graded nothing.
 */
const isSlowStrongNetwork = (engine: ReviewEngineContext): boolean => (engine.tier === 'strong' || engine.tier === 'compact') && !isFastEngine(engine);
/**
 * A ceiling for a struggling device, not a pace. At 300 ms the clock ended
 * many searches short of their visits, at a different point each time, so two
 * reviews of one game disagreed.
 */
const PASS_MAX_MS = 1200;
const STRONG_PASS_VISITS = 3;
const STRONG_PASS_MAX_MS = 4000;
/** A goal it reaches in a second or two, so a finished review is not called preliminary for good. */
const STRONG_KEY_VISITS = 20;
const STRONG_KEY_MAX_MS = 4000;

/**
 * The pass's search: 8 visits on WASM and the CPU, 25 where the engine is
 * fast, never more than the fast-review setting, which is what the user asked
 * a quick search to cost. Fewer visits rank the moves worse and grade them
 * kinder: a pass held to a minute with 2-3 visits read a pro game at 94% and
 * 98% accuracy, against 73% and 70% at 8 visits (docs/engine.md).
 */
export function reviewPassBudget(
  settings: Pick<GameSettings, 'katagoFastVisits'>,
  engine: ReviewEngineContext
): { visits: number; maxTimeMs: number } {
  const fast = isFastEngine(engine);
  const strong = isSlowStrongNetwork(engine);
  const ceiling = fast ? 25 : strong ? STRONG_PASS_VISITS : 8;
  const fastVisits = Number.isFinite(settings.katagoFastVisits) ? Math.floor(settings.katagoFastVisits) : ceiling;
  return {
    visits: Math.max(2, Math.min(ceiling, fastVisits)),
    maxTimeMs: fast ? 400 : strong ? STRONG_PASS_MAX_MS : PASS_MAX_MS,
  };
}

/**
 * The built-in engine on the processor searches a key move to a fixed depth.
 * Ended by the clock instead, on all its threads, the same position got 234
 * visits in one review and 824 in another, and the two graded the game
 * differently. 250 takes about as long on four cores as the 1.2 s a position it
 * replaces; the ceiling is for devices much slower than that.
 */
const isThreadedBuiltIn = (engine: ReviewEngineContext): boolean => engine.backend === EMBEDDED_BACKEND && !engine.reference;
const BUILT_IN_KEY_VISITS = 250;
const BUILT_IN_KEY_MAX_MS = 3000;
/** Side by side the engine gives each position one thread, so none depends on how threads interleave. */
export const REVIEW_KEY_GROUP_SIZE = 4;

export const reviewKeyGroupSize = (engine: ReviewEngineContext): number =>
  isThreadedBuiltIn(engine) ? REVIEW_KEY_GROUP_SIZE : 1;

/**
 * How many positions the pass searches side by side on WASM and the CPU. The
 * searches stay one leaf at a time each; their network calls go out as one
 * batch, which WASM evaluates at well under the cost of the same positions
 * one by one (engine/katago/searchGroup.ts, docs/engine.md).
 */
export const REVIEW_PASS_GROUP_SIZE = 8;

/**
 * WebGPU batches leaves within one search. Local KataGo can distribute
 * turns to analysis threads, and browser CPU backends batch across searches.
 */
export function reviewPassGroupSize(engine: ReviewEngineContext): number {
  return engine.engineSource === 'browser' && engine.backend === 'webgpu' ? 1 : REVIEW_PASS_GROUP_SIZE;
}

/**
 * Positions in the order a search group takes them: `size` stretches of the
 * line, one per search, and each step the next position of every stretch.
 * Each stretch is in line order, so its searches can carry the tree from one
 * position to the next, as one search walking the whole line does.
 */
export function searchGroupSteps<T>(items: readonly T[], size: number): T[][] {
  const stretches = Math.max(1, Math.min(Math.floor(size) || 1, items.length));
  const length = Math.ceil(items.length / stretches);
  const steps: T[][] = [];
  for (let step = 0; step < length; step++) {
    const group: T[] = [];
    for (let stretch = 0; stretch < stretches; stretch++) {
      const index = stretch * length + step;
      if (index < items.length) group.push(items[index]!);
    }
    steps.push(group);
  }
  return steps;
}

/**
 * A position searched at least this deep (or as deep as the Visits setting,
 * when that is lower) already counts as a key-move search: a KaTrain SGF's
 * stored analysis, a second "Review game", or a long look in live analysis.
 */
export const REVIEW_KEY_SATISFIED_VISITS = 100;

/**
 * The second phase's search: the Visits setting, capped by time so that twelve
 * moves (two positions each) take about half a minute on WASM.
 */
export function reviewKeyMoveBudget(
  settings: Pick<GameSettings, 'katagoVisits'>,
  engine: ReviewEngineContext
): { visits: number; maxTimeMs: number } {
  const visits = clampAnalysisVisits(settings.katagoVisits);
  if (isSlowStrongNetwork(engine)) return { visits: Math.min(visits, STRONG_KEY_VISITS), maxTimeMs: STRONG_KEY_MAX_MS };
  if (isThreadedBuiltIn(engine)) return { visits: Math.min(visits, BUILT_IN_KEY_VISITS), maxTimeMs: BUILT_IN_KEY_MAX_MS };
  return {
    visits,
    maxTimeMs: isFastEngine(engine) ? 2500 : 1200,
  };
}

/**
 * The moves the second phase deepens: the `count` most important by the guided
 * review's own measure, returned in game order so the search tree can be
 * carried from one position to the next. Passes and the engine's own first
 * choice are skipped: neither can become a key moment.
 */
export function selectReviewKeyMoves(
  entries: readonly MoveReportEntry[],
  count = REVIEW_KEY_MOVE_COUNT
): MoveReportEntry[] {
  const ranked = entries
    .filter((entry) => {
      const move = entry.node.move;
      return !!move && move.x >= 0 && move.y >= 0 && entry.isTopMove !== true;
    })
    .map((entry) => {
      const winRateBefore = entry.player === 'black' ? entry.winRateBefore : 1 - entry.winRateBefore;
      const winRateLost = Math.max(0, -entry.winRateSwing);
      return { entry, importance: keyMomentImportance({ pointsLost: entry.pointsLost, winRateLost, winRateBefore }) };
    })
    .filter((item) => item.importance > 0)
    .sort((a, b) => b.importance - a.importance || a.entry.moveNumber - b.entry.moveNumber)
    .slice(0, Math.max(0, count));
  return ranked.map((item) => item.entry).sort((a, b) => a.moveNumber - b.moveNumber);
}
