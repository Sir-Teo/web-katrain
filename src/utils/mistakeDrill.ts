import type { AppLocaleId, CandidateMove, GameNode, Player } from '../types';
import { translate } from '../i18n/translate';
import { en } from '../i18n/messages/en';
import { getActiveChild, type ActiveBranchMap } from './branchNavigation';
import { computeNodePointsLost } from './nodeAnalysis';
import { formatBoardMoveLabel } from '../lib/gtp';

/**
 * Walking your own mistakes and being asked to find the better move.
 *
 * A review that only *shows* the engine's answer is read, agreed with and
 * forgotten. The value is in being put back into the position with the answer
 * hidden and having to commit to a move -- which is why every strong chess site
 * ships this and why it is the one review surface people actually finish.
 *
 * The drill grades against what the engine already worked out for the
 * position wherever it can: the numbers a player sees here are then the same
 * ones the rest of the app showed them, and a drill can run instantly on a
 * reviewed game with no engine at all. Only a guess that analysis never looked
 * at gets a search of its own -- a short one, started for that point, and
 * graded by the same thresholds (see `DrillGuessEvaluation`).
 */

export type DrillSide = 'both' | 'black' | 'white';

export interface DrillMistake {
  /** The node holding the move that was actually played. */
  nodeId: string;
  /** The position the drill puts the player back into: the parent of that move. */
  parentNodeId: string;
  /** 1-based move number of the played move within the line. */
  moveNumber: number;
  /** Who has to find the better move. */
  player: Player;
  /** What the played move gave up, in points. */
  pointsLost: number;
  /** Where it was played, for the reveal. */
  played: { x: number; y: number };
}

/** How close to the engine's own pick still counts as solving the position. */
export const DRILL_CLOSE_ENOUGH_LOSS = 1;

export type DrillVerdictKind =
  /** The engine's own first choice. */
  | 'best'
  /** Not the top move, but close enough to it to count. */
  | 'good'
  /** Better than what was played, but still gives up more than it should. */
  | 'better'
  /** No better than the move being drilled. */
  | 'miss';

/**
 * Where a verdict's `guessPointsLost` came from: the drilled position's own
 * analysis, or a short search started for this one guess because that analysis
 * never looked at the point. The second is shallower, and the copy says so.
 */
export type DrillVerdictSource = 'analysis' | 'search';

export interface DrillVerdict {
  kind: DrillVerdictKind;
  /** Label of the guessed point, e.g. `Q16`. */
  guessLabel: string;
  /** Label of the engine's own pick. */
  bestLabel: string;
  /**
   * What the guess gives up, or null when the engine never evaluated that point
   * -- which is not the same as knowing it is bad, and is not reported as if it
   * were.
   */
  guessPointsLost: number | null;
  /** What the move actually played gave up, for the comparison. */
  playedPointsLost: number;
  /** Absent on verdicts graded from the candidate list alone; see `DrillVerdictSource`. */
  source?: DrillVerdictSource;
}

/**
 * A short engine search's reading of a guess the drilled position's analysis
 * never listed: the points it gives up against that analysis's best move, from
 * the side to move.
 *
 * It names the point it was measured for, so a result that lands after the
 * player has moved on -- or that belongs to an earlier guess -- grades nothing
 * rather than grading the wrong move.
 */
export interface DrillGuessEvaluation {
  x: number;
  y: number;
  pointsLost: number;
}

/** The subset of a candidate the grader reads; practice cards store only this. */
export type DrillGradeCandidate = Pick<CandidateMove, 'x' | 'y' | 'pointsLost' | 'relativePointsLost' | 'order'>;

function bestCandidate<T extends Pick<CandidateMove, 'order'>>(moves: readonly T[]): T | null {
  return moves.find((move) => move.order === 0) ?? moves[0] ?? null;
}

const samePoint = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => a.x === b.x && a.y === b.y;

const finiteOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * What a guess is worth, before any of it is put into words: the shared core
 * of `gradeDrillGuess` and the practice cards' grader.
 *
 * `playedPointsLost` is null when there is no move being drilled -- a position
 * the player asked to remember rather than one they got wrong -- and then
 * "better than what was played" has nothing to be better than, so only an
 * answer within the close-enough margin counts.
 */
export function classifyDrillGuess(args: {
  moves: readonly DrillGradeCandidate[];
  guess: { x: number; y: number };
  playedPointsLost: number | null;
  played?: { x: number; y: number } | null;
  evaluation?: DrillGuessEvaluation | null;
}): { kind: DrillVerdictKind; guessPointsLost: number | null; source: DrillVerdictSource } | null {
  const { moves, guess, playedPointsLost, played, evaluation } = args;
  const best = bestCandidate(moves);
  if (!best) return null;

  // Playing the drilled move again is the mistake, whatever the candidate
  // list says it costs: that figure is measured from the parent's search, the
  // mistake's from the score change across the move, and the two differ --
  // enough that replaying it read "better" or even "good enough".
  if (played && samePoint(played, guess)) {
    return { kind: 'miss', guessPointsLost: playedPointsLost, source: 'analysis' };
  }
  if (samePoint(best, guess)) return { kind: 'best', guessPointsLost: 0, source: 'analysis' };

  const candidate = moves.find((move) => samePoint(move, guess));
  const listed = finiteOrNull(candidate?.relativePointsLost) ?? finiteOrNull(candidate?.pointsLost);
  // An evaluation only stands in for the candidate list, never over it: the
  // list is the deeper search, and it is what the rest of the app shows.
  const searched = listed === null && evaluation && samePoint(evaluation, guess)
    ? finiteOrNull(evaluation.pointsLost)
    : null;
  const guessPointsLost = listed ?? searched;
  const source: DrillVerdictSource = listed === null && searched !== null ? 'search' : 'analysis';

  if (guessPointsLost === null) {
    // The engine never looked at this point, so the only honest thing to say is
    // that it did not consider it -- reporting it as a miss would be claiming a
    // measurement nobody made.
    return { kind: 'miss', guessPointsLost: null, source };
  }
  // "Good enough" still has to beat the move being drilled: with the mistake
  // threshold at its 0.5 minimum, a guess losing 0.95 against a played 0.6
  // counted as solving the position.
  if (guessPointsLost <= DRILL_CLOSE_ENOUGH_LOSS && (playedPointsLost === null || guessPointsLost < playedPointsLost)) {
    return { kind: 'good', guessPointsLost, source };
  }
  // "Better" has to mean better by enough to be a real difference; landing
  // within a rounding error of the move being drilled is not an improvement.
  if (playedPointsLost !== null && guessPointsLost <= playedPointsLost - DRILL_CLOSE_ENOUGH_LOSS) {
    return { kind: 'better', guessPointsLost, source };
  }
  return { kind: 'miss', guessPointsLost, source };
}

/**
 * True when grading `guess` needs a search the drilled position's analysis
 * never ran: it is not the move played, not the engine's pick, and not a
 * candidate with a measured loss.
 */
export function drillGuessNeedsEvaluation(
  moves: readonly DrillGradeCandidate[],
  guess: { x: number; y: number },
  played?: { x: number; y: number } | null
): boolean {
  const best = bestCandidate(moves);
  if (!best) return false;
  if (played && samePoint(played, guess)) return false;
  if (samePoint(best, guess)) return false;
  const candidate = moves.find(move => samePoint(move, guess));
  return finiteOrNull(candidate?.relativePointsLost) === null && finiteOrNull(candidate?.pointsLost) === null;
}

/**
 * The score the guess is measured against: the best candidate's own lead, which
 * is what a search of the position after that move would report -- the same
 * kind of number a search after the guess produces. The root's lead averages in
 * every move the search explored, so it sits slightly below the best move and
 * would flatter the guess. Black's perspective, like every stored lead.
 */
export function drillReferenceScoreLead(analysis: {
  rootScoreLead: number;
  moves: readonly Pick<CandidateMove, 'order' | 'scoreLead'>[];
}): number | null {
  return finiteOrNull(bestCandidate(analysis.moves)?.scoreLead) ?? finiteOrNull(analysis.rootScoreLead);
}

/**
 * Turns a search of the position after a guess into the points the guess gave
 * up. Both leads are Black's, so the mover's sign turns the gap into a loss for
 * whoever played the guess -- the convention `computeNodePointsLost` uses.
 */
export function drillPointsLostFromSearch(args: {
  mover: Player;
  referenceScoreLead: number;
  scoreLeadAfterGuess: number;
}): number {
  const sign = args.mover === 'black' ? 1 : -1;
  return sign * (args.referenceScoreLead - args.scoreLeadAfterGuess);
}

/**
 * The mistakes on the line currently being reviewed, in the order they were
 * played.
 *
 * Only nodes whose parent carries analysis can be drilled: without it there is
 * nothing to grade an answer against. Passes are skipped -- "find a better
 * move" has no board answer when the move under discussion was not on the
 * board.
 */
export function collectDrillMistakes(args: {
  rootNode: GameNode;
  activeBranchChildIds?: ActiveBranchMap;
  /** Points lost at or above which a move counts as a mistake. */
  threshold: number;
  side?: DrillSide;
}): DrillMistake[] {
  const { rootNode, activeBranchChildIds = {}, threshold, side = 'both' } = args;
  const mistakes: DrillMistake[] = [];

  let node: GameNode | null = rootNode;
  while (node) {
    const child: GameNode | null = getActiveChild(node, activeBranchChildIds);
    if (!child) break;
    const move = child.move;
    const parentMoves = node.analysis?.moves;
    const best = parentMoves?.length ? bestCandidate(parentMoves) : null;
    // Nothing to find when the engine's move is the one played, and nothing
    // the board can answer when it is a pass: every point then graded short
    // of "solved", however well the player read the position.
    const hasBoardAnswer = !!best && best.x >= 0 && best.y >= 0 && !(move && best.x === move.x && best.y === move.y);
    if (move && move.x >= 0 && move.y >= 0 && hasBoardAnswer && (side === 'both' || move.player === side)) {
      const pointsLost = computeNodePointsLost(child);
      if (typeof pointsLost === 'number' && Number.isFinite(pointsLost) && pointsLost >= threshold) {
        mistakes.push({
          nodeId: child.id,
          parentNodeId: node.id,
          moveNumber: child.gameState.moveHistory.length,
          player: move.player,
          pointsLost,
          played: { x: move.x, y: move.y },
        });
      }
    }
    node = child;
  }

  return mistakes;
}

/**
 * Finds a node by id on the line a drill was collected from.
 *
 * The drill holds ids rather than node references so a session stays a plain
 * description of what to ask; this walks the same line `collectDrillMistakes`
 * did to turn one back into the node to navigate to.
 */
export function findNodeOnLine(
  rootNode: GameNode,
  activeBranchChildIds: ActiveBranchMap,
  nodeId: string
): GameNode | null {
  let node: GameNode | null = rootNode;
  while (node) {
    if (node.id === nodeId) return node;
    node = getActiveChild(node, activeBranchChildIds);
  }
  return null;
}

/**
 * Grades a guess against the analysis the drilled position already carries.
 *
 * `parentNode` is the position being drilled, so its candidates are the moves
 * available to the player who is about to go wrong.
 *
 * `evaluation` is what a short search said about a guess the candidates do not
 * list (see `drillGuessNeedsEvaluation`). It is injected rather than fetched so
 * this stays a pure function of what it is handed, and it is ignored unless it
 * was measured for this very point.
 */
export function gradeDrillGuess(
  parentNode: GameNode,
  guess: { x: number; y: number },
  playedPointsLost: number,
  /** The move actually played, which is never the answer. */
  played?: { x: number; y: number },
  evaluation?: DrillGuessEvaluation | null
): DrillVerdict | null {
  const moves = parentNode.analysis?.moves;
  if (!moves?.length) return null;
  const best = bestCandidate(moves);
  if (!best) return null;
  const graded = classifyDrillGuess({ moves, guess, playedPointsLost, played, evaluation });
  if (!graded) return null;

  const boardSize = parentNode.gameState.board.length;
  return {
    kind: graded.kind,
    guessLabel: formatBoardMoveLabel(guess, boardSize),
    bestLabel: formatBoardMoveLabel(best, boardSize),
    guessPointsLost: graded.guessPointsLost,
    playedPointsLost,
    ...(graded.source === 'search' ? { source: 'search' as const } : {}),
  };
}

/** True when the answer was good enough to count the position as solved. */
export function isDrillSolved(kind: DrillVerdictKind): boolean {
  return kind === 'best' || kind === 'good';
}

/**
 * A drill in progress.
 *
 * `solvedIds` rather than a running count so a second attempt at the same
 * position cannot inflate the tally, and so a player who goes back and forth
 * still ends with a number that means what it says.
 */
export interface MistakeDrillSession {
  mistakes: DrillMistake[];
  /** Index into `mistakes` of the position being asked about. */
  index: number;
  phase: 'asking' | 'answered' | 'done';
  /** The grade for the answer just given, or null when the answer was revealed. */
  verdict: DrillVerdict | null;
  /** True when the player asked to see the answer instead of finding it. */
  revealed: boolean;
  /** Ids of the mistakes solved on the first answer. */
  solvedIds: string[];
  side: DrillSide;
  /**
   * A guess the position's analysis never listed, waiting on the short search
   * that will grade it. The phase stays 'asking' meanwhile -- the answer is
   * still hidden, and nothing has been decided -- so every surface that gates
   * on the phase keeps working; this is only what the chip says and marks.
   */
  pendingGuess?: { x: number; y: number } | null;
  /** True once the position being answered was kept as a practice card. */
  savedForPractice?: boolean;
}

/**
 * Whether the drill is currently withholding the answer for `nodeId`.
 *
 * Every surface that would name the engine's move has to ask this: the board's
 * hints are only the most obvious one, and a metric strip reading "BEST MOVE
 * G4" under the board answers the question just as completely.
 */
/**
 * Whether anything that would name the engine's move at `nodeId` must hold it
 * back: a drill asking about the position, or a punish quiz armed on it.
 */
export function isAnswerHidden(
  state: { mistakeDrill: MistakeDrillSession | null; punishQuizArmedNodeId?: string | null },
  nodeId: string
): boolean {
  return isDrillHidingAnswer(state.mistakeDrill, nodeId) || state.punishQuizArmedNodeId === nodeId;
}

function isDrillHidingAnswer(drill: MistakeDrillSession | null, nodeId: string): boolean {
  if (!drill || drill.phase !== 'asking') return false;
  return drill.mistakes[drill.index]?.parentNodeId === nodeId;
}

export function drillPromptText(mistake: DrillMistake, index: number, total: number, locale: AppLocaleId = 'en'): string {
  return translate(locale, 'drill.prompt', {
    index: index + 1,
    total,
    move: mistake.moveNumber,
    player: translate(locale, mistake.player === 'black' ? 'common.black' : 'common.white'),
    points: mistake.pointsLost.toFixed(1),
  });
}

export function drillVerdictText(verdict: DrillVerdict, locale: AppLocaleId = 'en'): string {
  // A number from the short search is shallower than the review's own, and a
  // player comparing it with the candidate list deserves to know which it is.
  const quick = verdict.source === 'search';
  const guess = verdict.guessLabel;
  const best = verdict.bestLabel;
  switch (verdict.kind) {
    case 'best':
      return translate(locale, 'drill.verdict.best', { guess });
    case 'good': {
      // A candidate can score fractionally better than the engine's own pick,
      // and "gives up -1.1 points" is not a sentence. Nothing given up is
      // nothing given up.
      const lost = Math.max(0, verdict.guessPointsLost ?? 0);
      if (lost < 0.05) {
        return translate(locale, quick ? 'drill.verdict.goodNothingQuick' : 'drill.verdict.goodNothing', { guess, best });
      }
      return translate(locale, quick ? 'drill.verdict.goodQuick' : 'drill.verdict.good', { guess, best, lost: lost.toFixed(1) });
    }
    case 'better':
      return translate(locale, quick ? 'drill.verdict.betterQuick' : 'drill.verdict.better', {
        guess,
        best,
        lost: Math.max(0, verdict.guessPointsLost ?? 0).toFixed(1),
        played: verdict.playedPointsLost.toFixed(1),
      });
    default:
      return verdict.guessPointsLost === null
        ? translate(locale, 'drill.verdict.unconsidered', { guess, best })
        : translate(locale, quick ? 'drill.verdict.stillLosesQuick' : 'drill.verdict.stillLoses', {
            guess,
            best,
            lost: Math.max(0, verdict.guessPointsLost).toFixed(1),
          });
  }
}

/** What the drill chip says while a guess is being searched. */
export const DRILL_EVALUATING_TEXT = en['drill.evaluating'];

export function drillEvaluatingText(locale: AppLocaleId = 'en'): string {
  return translate(locale, 'drill.evaluating');
}

/** What to say when the player asked to be shown the answer instead of finding it. */
export function drillRevealText(mistake: DrillMistake, parentNode: GameNode, locale: AppLocaleId = 'en'): string {
  const boardSize = parentNode.gameState.board.length;
  const played = formatBoardMoveLabel(mistake.played, boardSize);
  const best = bestCandidate(parentNode.analysis?.moves ?? []);
  const bestLabel = best ? formatBoardMoveLabel(best, boardSize) : null;
  const points = mistake.pointsLost.toFixed(1);
  return bestLabel
    ? translate(locale, 'drill.reveal', { played, points, best: bestLabel })
    : translate(locale, 'drill.revealNoBest', { played, points });
}

export function drillSummaryText(solved: number, total: number, locale: AppLocaleId = 'en'): string {
  if (total === 0) return translate(locale, 'drill.summary.none');
  if (solved === total) return translate(locale, 'drill.summary.all', { count: total });
  return translate(locale, 'drill.summary.some', { solved, total });
}
