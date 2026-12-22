import type { AppLocaleId, GameNode, Player } from '../types';
import { formatList, translate, translatePlural } from '../i18n/translate';
import { computeGameReport, type GameReport } from './gameReport';
import { computeGameTags, type GameTag } from './gameTags';
import type { ActiveBranchMap } from './branchNavigation';
import { isDrillSolved, type DrillVerdict } from './mistakeDrill';
import { DEFAULT_KEY_MOMENT_COUNT, levelCandidateNodeIds, selectKeyMoments, type KeyMoment, type KeyMomentPlayerFilter } from './keyMoments';
import { strongerRank, type LevelChances } from './levelMistakes';
import { formatStudentLevel, type StudentLevel } from './studentLevel';
import { countMoveQualityBands, type MoveQualityCounts } from './moveQuality';
import type { MoveLabel } from './moveLabels';

/**
 * A guided review: the game's few key moments, one at a time, each asked as a
 * question before it is explained.
 *
 *   analyzing -> summary -> moment (asking -> answered) x N -> done
 *
 * Modelled on Chess.com's Game Review, Lichess's "learn from your mistakes"
 * and AI Sensei's top three: a summary first so the student knows how the game
 * went, then the board put back *before* each key move with the hints hidden
 * and a plain question -- what would you play? -- graded by the drill's own
 * grader, then the cost of what was actually played and the engine's line.
 *
 * Pure: the store holds a session and calls these to move it along; the
 * session records only ids and results, so it stays a description of what to
 * ask rather than a second copy of the game.
 */

type GuidedReviewPhase = 'analyzing' | 'summary' | 'moment' | 'done';

interface GuidedReviewAnswer {
  /** The grade, or null when the student asked to be shown instead. */
  verdict: DrillVerdict | null;
  /** The point the student chose, for the board mark. */
  guess: { x: number; y: number } | null;
}

export interface GuidedReviewSession {
  phase: GuidedReviewPhase;
  pendingGuess?: { x: number; y: number } | null;
  player: KeyMomentPlayerFilter;
  count: number;
  moments: KeyMoment[];
  /** Index into `moments` of the moment on screen. */
  index: number;
  /** Latest answer per moment, keyed by the moment's node id. */
  answers: Record<string, GuidedReviewAnswer>;
  /**
   * Moments solved on the first answer. A second attempt ("Try again") never
   * adds to it, so the closing tally means what it says.
   */
  solvedNodeIds: string[];
  /** Moments answered or revealed at least once. */
  attemptedNodeIds: string[];
  /** How far into the engine's line the board is showing, or null for not at all. */
  lineStep: number | null;
  /** Whether read-first was already on before the review switched it on. */
  readFirstBefore: boolean;
  /**
   * What KataGo's human network says about the mistakes, once asked. Used only
   * while its level is still the student's.
   */
  levelChances?: LevelChances;
  /** Where asking it stands; absent when it was not asked. */
  levelRanking?: 'running' | 'done' | 'failed';
}

export function createGuidedReviewSession(args: {
  phase: 'analyzing' | 'summary';
  player?: KeyMomentPlayerFilter;
  count?: number;
  moments?: KeyMoment[];
  readFirstBefore: boolean;
}): GuidedReviewSession {
  return {
    phase: args.phase,
    player: args.player ?? 'all',
    count: args.count ?? DEFAULT_KEY_MOMENT_COUNT,
    moments: args.moments ?? [],
    index: 0,
    answers: {},
    solvedNodeIds: [],
    attemptedNodeIds: [],
    lineStep: null,
    readFirstBefore: args.readFirstBefore,
  };
}

/** The moment on screen, or null outside the moment phase. */
export function currentGuidedReviewMoment(session: GuidedReviewSession | null): KeyMoment | null {
  if (!session || session.phase !== 'moment') return null;
  return session.moments[session.index] ?? null;
}

export function isGuidedReviewAnswered(session: GuidedReviewSession, moment: KeyMoment): boolean {
  return Object.prototype.hasOwnProperty.call(session.answers, moment.nodeId);
}

/**
 * True while the review is waiting for the student's move at `nodeId`, which
 * is when a board click must be taken as the answer rather than played.
 */
export function isGuidedReviewAsking(session: GuidedReviewSession | null, nodeId: string): boolean {
  const moment = currentGuidedReviewMoment(session);
  return !!moment && moment.parentNodeId === nodeId && !isGuidedReviewAnswered(session!, moment);
}

/** Moves to a moment; past the last one is the finish screen. */
export function goToGuidedReviewMoment(session: GuidedReviewSession, index: number): GuidedReviewSession {
  if (index >= session.moments.length) return { ...session, phase: 'done', lineStep: null };
  return { ...session, phase: 'moment', index: Math.max(0, index), lineStep: null };
}

export function recordGuidedReviewAnswer(
  session: GuidedReviewSession,
  answer: GuidedReviewAnswer
): GuidedReviewSession {
  const moment = currentGuidedReviewMoment(session);
  if (!moment) return session;
  const firstAttempt = !session.attemptedNodeIds.includes(moment.nodeId);
  const solved = firstAttempt && !!answer.verdict && isDrillSolved(answer.verdict.kind);
  return {
    ...session,
    answers: { ...session.answers, [moment.nodeId]: answer },
    attemptedNodeIds: firstAttempt ? [...session.attemptedNodeIds, moment.nodeId] : session.attemptedNodeIds,
    solvedNodeIds: solved ? [...session.solvedNodeIds, moment.nodeId] : session.solvedNodeIds,
    lineStep: null,
  };
}

/** Clears the moment's answer so it is asked again. */
export function retryGuidedReviewMoment(session: GuidedReviewSession): GuidedReviewSession {
  const moment = currentGuidedReviewMoment(session);
  if (!moment || !isGuidedReviewAnswered(session, moment)) return session;
  const answers = { ...session.answers };
  delete answers[moment.nodeId];
  return { ...session, answers, lineStep: null };
}

/** Steps the engine's line on the board, clamped to the line. */
export function stepGuidedReviewLine(session: GuidedReviewSession, delta: number): GuidedReviewSession {
  const moment = currentGuidedReviewMoment(session);
  if (!moment || moment.pv.length === 0) return session;
  const from = session.lineStep ?? -1;
  const next = Math.max(0, Math.min(moment.pv.length - 1, from + delta));
  return next === session.lineStep ? session : { ...session, lineStep: next };
}

function playerName(player: Player, locale: AppLocaleId): string {
  return translate(locale, player === 'black' ? 'common.black' : 'common.white');
}

export function guidedReviewPromptText(moment: KeyMoment, index: number, total: number, locale: AppLocaleId = 'en'): string {
  return translate(locale, 'review.prompt', {
    index: index + 1,
    total,
    move: moment.moveNumber,
    player: playerName(moment.player, locale),
  });
}

function formatPercent(fraction: number): string {
  return `${Math.round(Math.max(0, fraction) * 100)}%`;
}

/**
 * What the move actually played cost, for after the student has answered.
 * The win-rate figure is left out when it barely moved: "lost 0% win rate"
 * under a move chosen for its points only distracts. It does not name the
 * engine's move: the verdict above it already has, and on a phone every line
 * of the strip is a line of board it covers.
 */
export function guidedReviewCostText(moment: KeyMoment, locale: AppLocaleId = 'en'): string {
  const points = moment.pointsLost.toFixed(1);
  const params = {
    player: playerName(moment.player, locale),
    move: moment.moveLabel,
    band: translate(locale, `moveQuality.label.${moment.band}`),
    points,
  };
  // Counted as printed: "1.0 point", not "1.0 points" from the unrounded 0.98.
  const count = Number(points);
  return moment.winRateLost >= 0.02
    ? translatePlural(locale, 'review.costWithWinRate', count, { ...params, winRate: formatPercent(moment.winRateLost) })
    : translatePlural(locale, 'review.cost', count, params);
}

/**
 * How often players at the student's level and a stronger one play the move,
 * once the human network was asked. Null when neither would: that says nothing
 * the student can use.
 */
export function guidedReviewLevelChanceText(moment: KeyMoment, level: StudentLevel, locale: AppLocaleId = 'en'): string | null {
  const { own = 0, stronger = 0 } = moment.levelChance ?? {};
  if (own < 0.01 && stronger < 0.01) return null;
  const chance = (value: number) => (value < 0.01 ? translate(locale, 'review.levelChance.underOne') : formatPercent(value));
  const { count, unit } = strongerRank(level);
  return translate(locale, 'review.levelChance', {
    level: formatStudentLevel(level, locale),
    stronger: translate(locale, `level.${unit}`, { count }),
    own: chance(own),
    higher: chance(stronger),
  });
}

/** The note shown when one fight's several moves were folded into the moment. */
export function guidedReviewMergedText(moment: KeyMoment, locale: AppLocaleId = 'en'): string | null {
  if (moment.mergedMoveNumbers.length === 0) return null;
  const moves = moment.mergedMoveNumbers.map((move) => String(move));
  return translatePlural(locale, 'review.merged', moves.length, { moves: formatList(locale, moves) });
}

export function guidedReviewFinishText(
  session: Pick<GuidedReviewSession, 'moments' | 'solvedNodeIds' | 'attemptedNodeIds'>,
  locale: AppLocaleId = 'en'
): string {
  const total = session.moments.length;
  if (total === 0) return translate(locale, 'review.finished.none');
  const solved = session.solvedNodeIds.length;
  if (session.attemptedNodeIds.length === 0) return translatePlural(locale, 'review.finished.shown', total, { count: total });
  if (solved === total) return translate(locale, 'review.finished.all', { count: total });
  return translatePlural(locale, 'review.finished.some', total, { solved, total });
}

export interface GuidedReviewSummary {
  report: GameReport;
  bands: Record<Player, MoveQualityCounts>;
  /** Only moves found and Misses, per player (utils/moveLabels). */
  labels: Record<Player, Record<MoveLabel, number>>;
  tags: GameTag[];
  /** Positions on the line, and how many of them carry review-ready analysis. */
  analyzedMoves: number;
  totalMoves: number;
}

/**
 * Everything the summary card shows, computed with the same report the Game
 * Report modal uses so the accuracy here and there is one number.
 */
export function computeGuidedReviewSummary(args: {
  rootNode: GameNode;
  activeBranchChildIds: ActiveBranchMap;
  thresholds: readonly number[];
  result?: string;
}): GuidedReviewSummary {
  const report = computeGameReport({
    currentNode: args.rootNode,
    thresholds: args.thresholds,
    activeBranchChildIds: args.activeBranchChildIds,
  });
  const boardSize = args.rootNode.gameState.board.length;
  return {
    report,
    bands: countMoveQualityBands(report.moveEntries, args.thresholds),
    labels: {
      black: { onlyMove: report.stats.black.onlyMoves ?? 0, miss: report.stats.black.misses ?? 0 },
      white: { onlyMove: report.stats.white.onlyMoves ?? 0, miss: report.stats.white.misses ?? 0 },
    },
    tags: computeGameTags({
      entries: report.moveEntries,
      stats: report.stats,
      boardSize,
      moveCount: report.movesInFilter,
      result: args.result,
    }),
    analyzedMoves: report.moveEntries.length,
    totalMoves: report.movesInFilter,
  };
}

/** The key moments for a session, from the same report the summary reads. */
export function selectGuidedReviewMoments(args: {
  rootNode: GameNode;
  activeBranchChildIds: ActiveBranchMap;
  thresholds: readonly number[];
  player: KeyMomentPlayerFilter;
  count: number;
  levelChances?: LevelChances['byNode'];
}): KeyMoment[] {
  const report = computeGameReport({
    currentNode: args.rootNode,
    thresholds: args.thresholds,
    activeBranchChildIds: args.activeBranchChildIds,
  });
  return selectKeyMoments({
    entries: report.moveEntries,
    thresholds: args.thresholds,
    boardSize: args.rootNode.gameState.board.length,
    player: args.player,
    count: args.count,
    levelChances: args.levelChances,
  });
}

/** The mistakes to ask the human network about before the level reorders them. */
export function guidedReviewLevelCandidates(args: {
  rootNode: GameNode;
  activeBranchChildIds: ActiveBranchMap;
  thresholds: readonly number[];
  player: KeyMomentPlayerFilter;
}): string[] {
  const report = computeGameReport({
    currentNode: args.rootNode,
    thresholds: args.thresholds,
    activeBranchChildIds: args.activeBranchChildIds,
  });
  return levelCandidateNodeIds({
    entries: report.moveEntries,
    thresholds: args.thresholds,
    boardSize: args.rootNode.gameState.board.length,
    player: args.player,
  });
}
