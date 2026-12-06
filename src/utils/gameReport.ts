import type { AppLocaleId, CandidateMove, FloatArray, GameNode, Player } from '../types';
import { translate, translatePlural } from '../i18n/translate';
import { isReportReadyAnalysis } from './analysisCoverage';
import { getCurrentLineNodes, type ActiveBranchMap } from './branchNavigation';
import { DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from './nodeAnalysis';
import { formatGtpMove } from '../lib/gtp';
import { labelMoves, type MoveLabel } from './moveLabels';

const ADDITIONAL_MOVE_ORDER = 999; // KaTrain core/constants.py
const KAYA_PHASE_THRESHOLDS: Record<number, { openingEnd: number; middleEnd: number }> = {
  9: { openingEnd: 15, middleEnd: 40 },
  13: { openingEnd: 30, middleEnd: 80 },
  19: { openingEnd: 50, middleEnd: 150 },
};

export type MovePolicyCategory = 'aiMove' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
type MovePolicyDistribution = Record<MovePolicyCategory, number> & { total: number };

export const MOVE_POLICY_CATEGORIES: MovePolicyCategory[] = ['aiMove', 'good', 'inaccuracy', 'mistake', 'blunder'];

const POLICY_CATEGORY_ACCURACY: Record<MovePolicyCategory, number> = {
  aiMove: 100,
  good: 80,
  inaccuracy: 50,
  mistake: 20,
  blunder: 0,
};

const POLICY_CLASSIFICATION_THRESHOLDS = {
  goodMaxRank: 3,
  inaccuracyMaxRank: 10,
  mistakeMaxRank: 20,
  goodMinRelativePrior: 0.5,
  inaccuracyMinRelativePrior: 0.1,
  mistakeMinRelativePrior: 0.02,
} as const;

type GameReportPhase = 'opening' | 'middleGame' | 'endgame';
export type GameReportPhaseFilter = 'all' | GameReportPhase;
export type GameReportMistakeSort = 'loss' | 'policy';

export const GAME_REPORT_PHASES: Array<{ key: GameReportPhaseFilter; label: string; compactLabel: string }> = [
  { key: 'all', label: 'Entire Game', compactLabel: 'All' },
  { key: 'opening', label: 'Opening', compactLabel: 'Opening' },
  { key: 'middleGame', label: 'Middle Game', compactLabel: 'Middle' },
  { key: 'endgame', label: 'Endgame', compactLabel: 'Endgame' },
];

/**
 * "#3", or "unranked" when the engine gave the move no policy rank.
 *
 * The report shows a rank in two places and they had drifted: the mistake rows
 * said "unranked" while the critical-swing chips printed a literal "#?", which
 * reads as a rendering fault rather than as missing data. Ranks are 1-based, so
 * 0 counts as absent.
 */
export function formatPolicyRank(rank: number | null | undefined, locale: AppLocaleId = 'en'): string {
  return rank ? `#${rank}` : translate(locale, 'report.policy.rankUnranked');
}

/**
 * The "generated at" line on the printed report cover.
 *
 * Minute precision, matching formatLibraryTimestamp and the save status. The
 * locale defaults to the reader's, as those two do: this was pinned to en-US,
 * so a report printed in Berlin dated itself "Sep 9, 2026 · 05:23 PM" while the
 * library list two panels away read "9. Sept. 2026, 17:23".
 */
export function formatReportTimestamp(
  generatedAt: Date,
  locales: Intl.LocalesArgument = [],
): string {
  const date = generatedAt.toLocaleDateString(locales, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const time = generatedAt.toLocaleTimeString(locales, { hour: '2-digit', minute: '2-digit' });
  return `${date} · ${time}`;
}

export function getPhaseThresholds(boardSize: number): { openingEnd: number; middleEnd: number } {
  const size = Math.max(1, Math.trunc(boardSize));
  const known = KAYA_PHASE_THRESHOLDS[size];
  if (known) return known;
  const openingEnd = Math.max(1, Math.round(size * size * 0.16));
  const middleEnd = Math.max(openingEnd + 1, Math.round(size * size * 0.5));
  return { openingEnd, middleEnd };
}

export function getMovePhase(moveNumber: number, boardSize: number): GameReportPhase {
  const move = Math.max(1, Math.trunc(moveNumber));
  const { openingEnd, middleEnd } = getPhaseThresholds(boardSize);
  if (move <= openingEnd) return 'opening';
  if (move <= middleEnd) return 'middleGame';
  return 'endgame';
}

/** A policy category's name: the move-quality band's, except for the engine's own choice. */
export function formatPolicyCategory(category: MovePolicyCategory | undefined, locale: AppLocaleId = 'en'): string {
  if (!category) return translate(locale, 'report.policy.unranked');
  if (category === 'aiMove') return translate(locale, 'report.policy.aiMove');
  return translate(locale, `moveQuality.label.${category}`);
}

/** A phase's name in `locale`; GAME_REPORT_PHASES keeps the English ones. */
export function getPhaseLabel(phase: GameReportPhaseFilter, locale: AppLocaleId = 'en'): string {
  return translate(locale, `report.phase.${phase}`);
}

/** The short name a narrow phase tab shows. */
export function getPhaseCompactLabel(phase: GameReportPhaseFilter, locale: AppLocaleId = 'en'): string {
  return translate(locale, `report.phaseShort.${phase}`);
}

export function getPhaseMoveRange(
  boardSize: number,
  phase: GameReportPhaseFilter
): { start: number; end: number } | null {
  if (phase === 'all') return null;
  const { openingEnd, middleEnd } = getPhaseThresholds(boardSize);
  if (phase === 'opening') return { start: 1, end: openingEnd };
  if (phase === 'middleGame') return { start: openingEnd + 1, end: middleEnd };
  return { start: middleEnd + 1, end: Number.MAX_SAFE_INTEGER };
}

export function getPhaseAnalysisMoveRange(boardSize: number, phase: GameReportPhaseFilter): [number, number] | null {
  const range = getPhaseMoveRange(boardSize, phase);
  if (!range) return null;
  const start = Math.max(0, range.start - 1);
  const end = range.end === Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : Math.max(start, range.end - 1);
  return [start, end];
}

export function getPointLossBucket(pointsLost: number, thresholds: readonly number[]): number {
  const safeThresholds = thresholds.length ? thresholds : DEFAULT_EVAL_THRESHOLDS;
  return getEvaluationClass(Math.max(0, pointsLost), safeThresholds, safeThresholds.length);
}

function computePointsLostStrict(node: GameNode): number | null {
  const move = node.move;
  const parent = node.parent;
  if (!move || !parent) return null;
  if (!hasReportCandidateMoves(parent) || !hasReportPositionAnalysis(node)) return null;
  const parentScore = parent.analysis?.rootScoreLead;
  const childScore = node.analysis?.rootScoreLead;
  if (typeof parentScore !== 'number' || typeof childScore !== 'number') return null;
  const sign = move.player === 'black' ? 1 : -1;
  return sign * (parentScore - childScore);
}

function hasReportPositionAnalysis(node: GameNode): boolean {
  return isReportReadyAnalysis(node.analysis);
}

function hasReportCandidateMoves(node: GameNode): boolean {
  const analysis = node.analysis;
  if (!analysis || !hasReportPositionAnalysis(node)) return false;
  return analysis.moves.length > 0;
}

function bestCandidateMove(moves: CandidateMove[] | undefined): CandidateMove | null {
  if (!moves || moves.length === 0) return null;
  return moves.find((m) => m.order === 0) ?? moves[0] ?? null;
}

function candidateRank(candidate: CandidateMove, candidates: CandidateMove[]): number {
  if (Number.isFinite(candidate.order) && candidate.order >= 0) return Math.floor(candidate.order) + 1;
  const index = candidates.indexOf(candidate);
  return index >= 0 ? index + 1 : 1;
}

export function classifyMoveByRankAndPolicy(rank: number, relativePrior: number): MovePolicyCategory {
  if (rank === 1) return 'aiMove';

  let rankCategory: MovePolicyCategory;
  if (rank === 0) rankCategory = 'blunder';
  else if (rank <= POLICY_CLASSIFICATION_THRESHOLDS.goodMaxRank) rankCategory = 'good';
  else if (rank <= POLICY_CLASSIFICATION_THRESHOLDS.inaccuracyMaxRank) rankCategory = 'inaccuracy';
  else if (rank <= POLICY_CLASSIFICATION_THRESHOLDS.mistakeMaxRank) rankCategory = 'mistake';
  else rankCategory = 'blunder';

  let priorCategory: MovePolicyCategory;
  if (relativePrior >= 1) priorCategory = 'aiMove';
  else if (relativePrior >= POLICY_CLASSIFICATION_THRESHOLDS.goodMinRelativePrior) priorCategory = 'good';
  else if (relativePrior >= POLICY_CLASSIFICATION_THRESHOLDS.inaccuracyMinRelativePrior) priorCategory = 'inaccuracy';
  else if (relativePrior >= POLICY_CLASSIFICATION_THRESHOLDS.mistakeMinRelativePrior) priorCategory = 'mistake';
  else priorCategory = 'blunder';

  const rankIndex = MOVE_POLICY_CATEGORIES.indexOf(rankCategory);
  const priorIndex = MOVE_POLICY_CATEGORIES.indexOf(priorCategory);
  return MOVE_POLICY_CATEGORIES[Math.min(rankIndex, priorIndex)] ?? 'blunder';
}

function rawPolicyPrior(
  policy: FloatArray | number[] | undefined,
  move: { x: number; y: number },
  boardSize: number
): number {
  if (!policy) return 0;
  const index = move.x < 0 || move.y < 0 ? boardSize * boardSize : move.y * boardSize + move.x;
  return finitePrior(policy[index]);
}

function finitePrior(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function createPolicyDistribution(): MovePolicyDistribution {
  return {
    aiMove: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    total: 0,
  };
}

/**
 * The policy's own view of the move played.
 *
 * "Of top" is measured against the highest prior among the candidates, which
 * is what the policy net actually preferred. It used to be measured against
 * the prior of the move the *search* preferred, so a played move with a bigger
 * prior than the search's pick read as "179% of top" -- a figure that made no
 * sense to anyone reading the report.
 *
 * A move the search never listed still has a prior: the raw policy array is
 * kept on the analysis, so it is read from there rather than rounded to zero.
 */
function policyClassification(args: {
  move: { x: number; y: number };
  candidates: CandidateMove[];
  topCandidate: CandidateMove | null;
  policy?: FloatArray | number[];
  boardSize: number;
}): MoveReportEntry['policy'] | undefined {
  const playedCandidate = args.candidates.find((candidate) => candidate.x === args.move.x && candidate.y === args.move.y) ?? null;
  // Outside the candidates, only the raw policy knows the move's prior. Fast
  // review keeps none, and reading that as a zero prior made every such move a
  // "Blunder, unranked, 0% of top" -- a fifth of a professional game, some at
  // a 1.7-point loss. Without it the policy's view is unknown, not bad.
  const hasRawPolicy = !!args.policy && args.policy.length > 0;
  if (!playedCandidate && !hasRawPolicy) return undefined;
  const topPrior = args.candidates.reduce(
    (best, candidate) => Math.max(best, finitePrior(candidate.prior)),
    finitePrior(args.topCandidate?.prior)
  );
  const playedPrior = playedCandidate
    ? finitePrior(playedCandidate.prior)
    : rawPolicyPrior(args.policy, args.move, args.boardSize);
  const relativePrior = topPrior > 0 ? Math.min(1, playedPrior / topPrior) : 0;
  const rank = playedCandidate ? candidateRank(playedCandidate, args.candidates) : 0;

  return {
    rank,
    playedPrior,
    topPrior,
    relativePrior,
    category: classifyMoveByRankAndPolicy(rank, relativePrior),
  };
}

function nodesForCurrentBranch(currentNode: GameNode, activeBranchChildIds: ActiveBranchMap = {}): GameNode[] {
  return getCurrentLineNodes(currentNode, activeBranchChildIds);
}

export type PlayerReportStats = {
  numMoves: number;
  accuracy?: number;
  complexity?: number;
  meanPtLoss?: number;
  weightedPtLoss?: number;
  totalPtLoss?: number;
  meanPtSwing?: number;
  totalPtSwing?: number;
  maxPtLoss?: number;
  aiTopMove?: number;
  aiTop5Move?: number;
  aiApprovedMove?: number;
  policyAccuracy?: number;
  policyDistribution?: MovePolicyDistribution;
  /** Moves labelled Only move and Miss (utils/moveLabels). */
  onlyMoves?: number;
  misses?: number;
};

/**
 * The report's accuracy from a player's weighted mean point loss, KaTrain's
 * formula: `100 * 0.75 ^ loss`. Each point of weighted loss costs a quarter of
 * what is left: 0 points is 100, 1 point 75, 2 points 56, 4 points 32.
 *
 * The weighted loss is `sum(loss * adj) / sum(adj)` over the player's moves,
 * with `adj = clamp(max(complexity, loss / 4), 0.05, 1)` and `complexity` the
 * policy-weighted mean loss of the engine's candidates, capped at 1. A move in
 * a position with nothing to get wrong barely counts, and a big loss always
 * counts in full (docs/engine.md, "Game report accuracy").
 */
export function accuracyFromWeightedPointLoss(weightedPtLoss: number): number {
  return 100 * Math.pow(0.75, Math.max(0, weightedPtLoss));
}

/**
 * Where the played move sits in the human network's policy: how often a player of
 * that rank plays it, and its rank among their choices.
 */
export function humanPolicyStats(args: {
  move: { x: number; y: number };
  humanPolicy?: FloatArray;
  boardSize: number;
}): { prior: number; rank: number } | null {
  const policy = args.humanPolicy;
  if (!policy) return null;
  const { x, y } = args.move;
  const idx = x < 0 || y < 0 ? args.boardSize * args.boardSize : y * args.boardSize + x;
  const prior = policy[idx] ?? -1;
  if (!(prior >= 0)) return null;

  let rank = 1;
  for (let i = 0; i <= args.boardSize * args.boardSize; i++) {
    const other = policy[i] ?? -1;
    if (other > prior) rank += 1;
  }
  return { prior, rank };
}

export type MoveReportEntry = {
  node: GameNode;
  moveNumber: number;
  player: Player;
  move: string;
  pointsLost: number;
  pointsGained: number;
  scoreBefore: number;
  scoreAfter: number;
  scoreDelta: number;
  scoreSwing: number;
  winRateBefore: number;
  winRateAfter: number;
  winRateDelta: number;
  winRateSwing: number;
  phase: GameReportPhase;
  topMove?: string;
  topCandidate?: CandidateMove;
  isTopMove?: boolean;
  pv?: string[];
  /**
   * How likely a player of the configured rank was to play this move, from
   * KataGo's human network. Present only when that network was loaded during the
   * analysis; it is what makes a mistake list level-appropriate rather than
   * absolute (docs/Analysis_Engine.md, "Possible metrics that might be interesting").
   */
  humanPrior?: number;
  humanRank?: number;
  policy?: {
    rank: number;
    playedPrior: number;
    topPrior: number;
    relativePrior: number;
    category: MovePolicyCategory;
  };
  /** Only move or Miss, when the move earns one (utils/moveLabels). */
  label?: MoveLabel;
};

export type GameReport = {
  thresholds: readonly number[];
  labels: string[];
  histogram: Array<Record<Player, number>>;
  stats: Record<Player, PlayerReportStats>;
  moveEntries: MoveReportEntry[];
  movesInFilter: number;
};

type GameReportStudyFocus = {
  phase: GameReportPhaseFilter;
  player: Player;
  score: number;
  analyzedMoves: number;
  weightedPtLoss: number;
  meanPtLoss: number;
  policyAccuracy?: number;
  topEntry?: MoveReportEntry;
  policyProblem?: {
    category: MovePolicyCategory;
    count: number;
    ratio: number;
  };
  issueLabel: string;
  beginnerTip: string;
  proTip: string;
};

function playerLabel(player: Player, locale: AppLocaleId = 'en'): string {
  return translate(locale, player === 'black' ? 'common.black' : 'common.white');
}

/**
 * The engine's suggested line for a report entry: its first choice, then that
 * candidate's principal variation. KataGo's PV usually starts with the
 * candidate itself; when it does not, the candidate is put in front.
 */
export function getEntryContinuation(entry: Pick<MoveReportEntry, 'topMove' | 'pv'>): string[] {
  const pv = entry.pv ?? [];
  return entry.topMove && (pv.length === 0 || pv[0] !== entry.topMove) ? [entry.topMove, ...pv] : [...pv];
}

/** One position of the printed graph: Black's win rate (0-1) and score lead, or null where unanalysed. */
export type ReportGraphPoint = { moveNumber: number; winRate: number | null; scoreLead: number | null };

/**
 * The win rate and score lead of every position on the line, from whatever
 * analysis it has -- the quick graph's value-only sweep included, since a
 * graph is what that sweep is for. `range` keeps moves by move number, as the
 * on-screen graph's phase view does.
 */
export function collectReportGraphPoints(
  lineNodes: readonly GameNode[],
  range?: { start: number; end: number } | null
): ReportGraphPoint[] {
  const points: ReportGraphPoint[] = [];
  for (const node of lineNodes) {
    const moveNumber = node.gameState.moveHistory.length;
    if (range && (moveNumber < range.start || moveNumber > range.end)) continue;
    // Setup and comment nodes share a move number with the move before them;
    // the graph keeps one point per number, the latest.
    if (points.length > 0 && points[points.length - 1]!.moveNumber === moveNumber) points.pop();
    const winRate = node.analysis?.rootWinRate;
    const scoreLead = node.analysis?.rootScoreLead;
    points.push({
      moveNumber,
      winRate: typeof winRate === 'number' && Number.isFinite(winRate) ? winRate : null,
      scoreLead: typeof scoreLead === 'number' && Number.isFinite(scoreLead) ? scoreLead : null,
    });
  }
  return points;
}

export function describeReportSwing(entry: MoveReportEntry, locale: AppLocaleId = 'en'): string {
  const player = playerLabel(entry.player, locale);
  const wasLeadingBefore =
    (entry.player === 'black' && entry.scoreBefore > 0) ||
    (entry.player === 'white' && entry.scoreBefore < 0);
  const isLeadingAfter =
    (entry.player === 'black' && entry.scoreAfter > 0) ||
    (entry.player === 'white' && entry.scoreAfter < 0);

  if (!wasLeadingBefore && isLeadingAfter) return translate(locale, 'report.swing.takesLead', { player });
  if (wasLeadingBefore && !isLeadingAfter) return translate(locale, 'report.swing.losesLead', { player });
  if (entry.pointsLost > 0) return translate(locale, 'report.swing.loses', { player, points: entry.pointsLost.toFixed(1) });
  if (entry.pointsGained > 0) return translate(locale, 'report.swing.gains', { player, points: entry.pointsGained.toFixed(1) });

  const side = playerLabel(entry.scoreDelta >= 0 ? 'black' : 'white', locale);
  return translate(locale, 'report.swing.gains', { player: side, points: entry.scoreSwing.toFixed(1) });
}


/**
 * How the study-focus row should describe its move.
 *
 * The row is the worst move of the phase for that player, which on a clean
 * game -- or on any game whose analysis found no losses -- is a move that gave
 * up nothing. It was rendered with a hardcoded minus sign in the danger colour
 * and the line "Engine preferred R16" under a move that *was* R16: a loss of
 * "-0.00" and a correction that corrected nothing.
 */
export function describeStudyFocusEntry(entry: MoveReportEntry, locale: AppLocaleId = 'en'): {
  /** What the move cost, or a plain statement that it cost nothing. */
  lossLabel: string;
  /** Whether that cost is real, so the caller knows to paint it as a loss. */
  lostPoints: boolean;
  /** What the engine thought of it. */
  engineLabel: string;
} {
  // Below this the figure rounds to zero at the two decimals the row shows.
  const lostPoints = entry.pointsLost >= 0.005;
  const isTopMove = entry.isTopMove === true || (!!entry.topMove && entry.topMove === entry.move);
  return {
    lossLabel: lostPoints ? `\u2212${entry.pointsLost.toFixed(2)}` : translate(locale, 'report.focus.noLoss'),
    lostPoints,
    engineLabel: isTopMove
      ? translate(locale, 'report.focus.engineOwn')
      : entry.topMove
        ? translate(locale, 'report.focus.enginePreferred', { move: entry.topMove })
        : translate(locale, 'report.focus.noPreference'),
  };
}

const POLICY_CATEGORY_SEVERITY: Record<MovePolicyCategory, number> = {
  aiMove: 0,
  good: 1,
  inaccuracy: 2,
  mistake: 3,
  blunder: 4,
};

function policySeverity(entry: MoveReportEntry): number {
  return entry.policy ? POLICY_CATEGORY_SEVERITY[entry.policy.category] : -1;
}

export function sortMoveReportEntries(
  entries: MoveReportEntry[],
  sort: GameReportMistakeSort = 'loss'
): MoveReportEntry[] {
  const sorted = [...entries];
  if (sort === 'policy') {
    sorted.sort((a, b) => {
      const severityDiff = policySeverity(b) - policySeverity(a);
      if (severityDiff !== 0) return severityDiff;

      const aPrior = a.policy?.relativePrior ?? Number.POSITIVE_INFINITY;
      const bPrior = b.policy?.relativePrior ?? Number.POSITIVE_INFINITY;
      const priorDiff = aPrior - bPrior;
      if (priorDiff !== 0) return priorDiff;

      const rankDiff = (b.policy?.rank ?? -1) - (a.policy?.rank ?? -1);
      if (rankDiff !== 0) return rankDiff;

      const lossDiff = b.pointsLost - a.pointsLost;
      if (lossDiff !== 0) return lossDiff;

      return a.moveNumber - b.moveNumber;
    });
    return sorted;
  }

  sorted.sort((a, b) => {
    const lossDiff = b.pointsLost - a.pointsLost;
    if (lossDiff !== 0) return lossDiff;
    return a.moveNumber - b.moveNumber;
  });
  return sorted;
}

export function getReportTurningPoints(
  entries: MoveReportEntry[],
  threshold = 5,
  limit = 5
): MoveReportEntry[] {
  return [...entries]
    .filter((entry) => entry.scoreSwing >= threshold)
    .sort((a, b) => {
      const swingDiff = b.scoreSwing - a.scoreSwing;
      if (swingDiff !== 0) return swingDiff;
      return a.moveNumber - b.moveNumber;
    })
    .slice(0, limit);
}

export function getReportRecoveries(
  entries: MoveReportEntry[],
  threshold = 1.5,
  limit = 5
): MoveReportEntry[] {
  return [...entries]
    .filter((entry) => entry.pointsGained >= threshold)
    .sort((a, b) => {
      const gainDiff = b.pointsGained - a.pointsGained;
      if (gainDiff !== 0) return gainDiff;
      return a.moveNumber - b.moveNumber;
    })
    .slice(0, limit);
}

function getMostSeverePolicyProblem(distribution: MovePolicyDistribution | undefined): GameReportStudyFocus['policyProblem'] {
  if (!distribution || distribution.total <= 0) return undefined;
  const problemCategories: MovePolicyCategory[] = ['blunder', 'mistake', 'inaccuracy'];
  let best: { category: MovePolicyCategory; count: number } | null = null;
  for (const category of problemCategories) {
    const count = distribution[category] ?? 0;
    if (count <= 0) continue;
    if (!best || count > best.count) best = { category, count };
  }
  if (!best) return undefined;
  return {
    category: best.category,
    count: best.count,
    ratio: best.count / distribution.total,
  };
}

function studyFocusIssueLabel(args: {
  topEntry: MoveReportEntry | undefined;
  policyProblem: GameReportStudyFocus['policyProblem'];
  weightedPtLoss: number;
  locale: AppLocaleId;
}): string {
  const { topEntry, policyProblem, weightedPtLoss, locale } = args;
  if (topEntry && topEntry.pointsLost >= 3) {
    return translate(locale, 'report.focus.issue.reviewMove', {
      move: topEntry.moveNumber,
      points: topEntry.pointsLost.toFixed(1),
    });
  }
  if (policyProblem && policyProblem.category !== 'inaccuracy') {
    return translatePlural(
      locale,
      policyProblem.category === 'blunder' ? 'report.focus.issue.blunders' : 'report.focus.issue.mistakes',
      policyProblem.count,
      { count: policyProblem.count }
    );
  }
  return translate(locale, 'report.focus.issue.consistency', { loss: weightedPtLoss.toFixed(1) });
}

function studyFocusBeginnerTip(topEntry: MoveReportEntry | undefined, locale: AppLocaleId): string {
  if (!topEntry) return translate(locale, 'report.focus.tip.slowly');
  return topEntry.topMove
    ? translate(locale, 'report.focus.tip.replayCompare', { move: topEntry.moveNumber, best: topEntry.topMove })
    : translate(locale, 'report.focus.tip.replay', { move: topEntry.moveNumber });
}

function studyFocusProTip(args: {
  phase: GameReportPhaseFilter;
  player: Player;
  policyProblem: GameReportStudyFocus['policyProblem'];
  locale: AppLocaleId;
}): string {
  const { locale } = args;
  // Mid-sentence in English, so lower case there; the other scripts have none.
  const phase = getPhaseLabel(args.phase, locale).toLowerCase();
  const player = playerLabel(args.player, locale);
  if (args.policyProblem) {
    const category = formatPolicyCategory(args.policyProblem.category, locale).toLowerCase();
    return translate(locale, 'report.focus.tip.policy', { player, phase, category });
  }
  return translate(locale, 'report.focus.tip.loss', { player, phase });
}

export function getReportStudyFocus(args: {
  reportsByPhase: Partial<Record<GameReportPhaseFilter, GameReport>>;
  phaseFilter?: GameReportPhaseFilter;
  playerFilter?: 'all' | Player;
  locale?: AppLocaleId;
}): GameReportStudyFocus | null {
  const locale = args.locale ?? 'en';
  const requestedPhase = args.phaseFilter ?? 'all';
  const phaseGroups: GameReportPhaseFilter[][] =
    requestedPhase === 'all' ? [['opening', 'middleGame', 'endgame'], ['all']] : [[requestedPhase]];
  const players: Player[] = args.playerFilter && args.playerFilter !== 'all' ? [args.playerFilter] : ['black', 'white'];

  for (const phases of phaseGroups) {
    let best: GameReportStudyFocus | null = null;
    for (const phase of phases) {
      const report = args.reportsByPhase[phase];
      if (!report) continue;
      for (const player of players) {
        const stats = report.stats[player];
        if (!stats || stats.numMoves <= 0) continue;

        const entries = sortMoveReportEntries(
          report.moveEntries.filter((entry) => entry.player === player),
          'loss'
        );
        const topEntry = entries[0];
        const policyProblem = getMostSeverePolicyProblem(stats.policyDistribution);
        const weightedPtLoss = stats.weightedPtLoss ?? stats.meanPtLoss ?? 0;
        const meanPtLoss = stats.meanPtLoss ?? 0;
        const maxPtLoss = stats.maxPtLoss ?? topEntry?.pointsLost ?? 0;
        const policyPenalty = typeof stats.policyAccuracy === 'number' ? Math.max(0, (100 - stats.policyAccuracy) / 25) : 0;
        const severePolicyRatio =
          ((stats.policyDistribution?.blunder ?? 0) + (stats.policyDistribution?.mistake ?? 0)) /
          Math.max(1, stats.policyDistribution?.total ?? 0);
        const score = weightedPtLoss + maxPtLoss * 0.25 + policyPenalty + severePolicyRatio * 4;
        const focus: GameReportStudyFocus = {
          phase,
          player,
          score,
          analyzedMoves: stats.numMoves,
          weightedPtLoss,
          meanPtLoss,
          policyAccuracy: stats.policyAccuracy,
          topEntry,
          policyProblem,
          issueLabel: studyFocusIssueLabel({ topEntry, policyProblem, weightedPtLoss, locale }),
          beginnerTip: studyFocusBeginnerTip(topEntry, locale),
          proTip: studyFocusProTip({ phase, player, policyProblem, locale }),
        };

        if (
          !best ||
          focus.score > best.score ||
          (focus.score === best.score && (focus.topEntry?.moveNumber ?? Number.MAX_SAFE_INTEGER) < (best.topEntry?.moveNumber ?? Number.MAX_SAFE_INTEGER))
        ) {
          best = focus;
        }
      }
    }
    if (best) return best;
  }

  return null;
}

export function computeGameReport(args: {
  currentNode: GameNode;
  thresholds: readonly number[];
  activeBranchChildIds?: ActiveBranchMap;
  depthFilter?: [number, number] | null;
  phaseFilter?: GameReportPhaseFilter;
  /**
   * The ladder Only move and Miss are judged on, when it differs from the one
   * the bands use: the report grades on the trainer ladder but labels at the
   * student's level.
   */
  labelThresholds?: readonly number[];
}): GameReport {
  const thresholds = args.thresholds?.length ? args.thresholds : DEFAULT_EVAL_THRESHOLDS;
  const depthFilter = args.depthFilter ?? null;
  const phaseFilter = args.phaseFilter ?? 'all';
  const [fromFrac, toFrac] = depthFilter ?? [0, 1e9]; // KaTrain uses fractions of board area.
  const boardSize = args.currentNode.gameState.board.length;
  const boardSquares = boardSize * boardSize;
  const fromDepth = Math.ceil(fromFrac * boardSquares);
  const toDepth = Math.ceil(toFrac * boardSquares);

  // The last bucket is the catch-all below the one above it. With a single
  // configured threshold there is no "one above it", and reading past the front
  // of the array printed the bucket as "< undefined" on the histogram.
  const lastBucketBound = thresholds[thresholds.length - 2] ?? thresholds[thresholds.length - 1];
  const labels = thresholds.map((t, i) =>
    i === thresholds.length - 1 ? `< ${lastBucketBound}` : `>= ${t}`);

  const histogram: Array<Record<Player, number>> = thresholds.map(() => ({ black: 0, white: 0 }));
  const aiTopMoveCount: Record<Player, number> = { black: 0, white: 0 };
  const aiTop5MoveCount: Record<Player, number> = { black: 0, white: 0 };
  const aiApprovedMoveCount: Record<Player, number> = { black: 0, white: 0 };
  const playerPtLoss: Record<Player, number[]> = { black: [], white: [] };
  const playerPtSwing: Record<Player, number[]> = { black: [], white: [] };
  const weights: Record<Player, Array<{ weight: number; adj: number }>> = { black: [], white: [] };
  const policyScores: Record<Player, number[]> = { black: [], white: [] };
  const policyDistributions: Record<Player, MovePolicyDistribution> = {
    black: createPolicyDistribution(),
    white: createPolicyDistribution(),
  };
  const moveEntries: MoveReportEntry[] = [];
  let movesInFilter = 0;

  const seq = nodesForCurrentBranch(args.currentNode, args.activeBranchChildIds);
  for (let depth = 0; depth < seq.length; depth++) {
    const n = seq[depth]!;
    const move = n.move;
    if (!move || !n.parent) continue;
    const moveNumber = n.gameState.moveHistory.length;
    const phase = getMovePhase(moveNumber, boardSize);
    if (phaseFilter !== 'all' && phase !== phaseFilter) continue;
    if (depth < fromDepth || depth >= toDepth) continue;
    movesInFilter += 1;
    const pointsLostRaw = computePointsLostStrict(n);
    if (pointsLostRaw == null) continue;
    const parent = n.parent;
    const parentScore = parent.analysis?.rootScoreLead;
    const childScore = n.analysis?.rootScoreLead;
    const parentWinRate = parent.analysis?.rootWinRate;
    const childWinRate = n.analysis?.rootWinRate;
    if (typeof parentScore !== 'number' || typeof childScore !== 'number') continue;
    if (typeof parentWinRate !== 'number' || typeof childWinRate !== 'number') continue;
    const pointsLost = Math.max(0, pointsLostRaw);
    const pointsGained = Math.max(0, -pointsLostRaw);
    const scoreDelta = childScore - parentScore;
    const scoreSwing = Math.abs(scoreDelta);
    const winRateDelta = childWinRate - parentWinRate;
    const bucket = getPointLossBucket(pointsLost, thresholds);
    const player: Player = move.player;
    const winRateSwing = player === 'black' ? winRateDelta : -winRateDelta;

    const cands = parent?.analysis?.moves;
    if (!parent || !cands || cands.length === 0) continue;

    playerPtLoss[player].push(pointsLost);
    playerPtSwing[player].push(pointsGained - pointsLost);
    histogram[bucket]![player] += 1;

    const top = bestCandidateMove(cands);
    if (top && top.x === move.x && top.y === move.y) aiTopMoveCount[player] += 1;

    const filtered = cands.filter((d) => d.order < ADDITIONAL_MOVE_ORDER && Number.isFinite(d.prior));
    const sumPrior = filtered.reduce((acc, d) => acc + (d.prior ?? 0), 0) || 1e-6;
    const weight =
      filtered.length === 0
        ? 0
        : Math.min(
            1.0,
            filtered.reduce((acc, d) => acc + Math.max(0, d.pointsLost) * (d.prior ?? 0), 0) / sumPrior
          );
    const adj = Math.max(0.05, Math.min(1.0, Math.max(weight, pointsLost / 4)));
    weights[player].push({ weight, adj });

    const approved = filtered.some(
      (d) => (d.order === 0 || (d.pointsLost < 0.5 && d.order < 5)) && d.x === move.x && d.y === move.y
    );
    if (approved) aiApprovedMoveCount[player] += 1;

    const human = humanPolicyStats({ move, humanPolicy: parent.analysis?.humanPolicy, boardSize });
    const policy = policyClassification({
      move,
      candidates: cands,
      topCandidate: top,
      policy: parent.analysis?.policy,
      boardSize,
    });
    if (policy) {
      if (policy.rank >= 1 && policy.rank <= 5) aiTop5MoveCount[player] += 1;
      policyDistributions[player][policy.category] += 1;
      policyDistributions[player].total += 1;
      policyScores[player].push(POLICY_CATEGORY_ACCURACY[policy.category]);
    }

    moveEntries.push({
      node: n,
      moveNumber,
      player,
      move: formatGtpMove(move.x, move.y, boardSize),
      pointsLost,
      pointsGained,
      scoreBefore: parentScore,
      scoreAfter: childScore,
      scoreDelta,
      scoreSwing,
      winRateBefore: parentWinRate,
      winRateAfter: childWinRate,
      winRateDelta,
      winRateSwing,
      phase,
      topMove: top ? formatGtpMove(top.x, top.y, boardSize) : undefined,
      topCandidate: top ?? undefined,
      isTopMove: top ? top.x === move.x && top.y === move.y : undefined,
      pv: top?.pv,
      humanPrior: human?.prior,
      humanRank: human?.rank,
      policy,
    });
  }

  const moveLabels = labelMoves(moveEntries, args.labelThresholds?.length ? args.labelThresholds : thresholds);
  const labelCounts: Record<Player, Record<MoveLabel, number>> = {
    black: { onlyMove: 0, miss: 0 },
    white: { onlyMove: 0, miss: 0 },
  };
  for (const entry of moveEntries) {
    const label = moveLabels.get(entry.node.id);
    if (!label) continue;
    entry.label = label;
    labelCounts[entry.player][label] += 1;
  }

  const stats = (['black', 'white'] as const).reduce<Record<Player, PlayerReportStats>>((acc, player) => {
    const pts = playerPtLoss[player];
    if (pts.length === 0) {
      acc[player] = { numMoves: 0 };
      return acc;
    }

    const ws = weights[player];
    const sumAdj = ws.reduce((a, w) => a + w.adj, 0) || 1e-6;
    const weightedPtLoss = pts.reduce((a, pt, i) => a + pt * (ws[i]?.adj ?? 0), 0) / sumAdj;
    const complexity = ws.reduce((a, w) => a + w.weight, 0) / pts.length;
    const totalPtLoss = pts.reduce((a, pt) => a + pt, 0);
    const meanPtLoss = totalPtLoss / pts.length;
    const swings = playerPtSwing[player];
    const totalPtSwing = swings.reduce((a, pt) => a + pt, 0);
    const meanPtSwing = totalPtSwing / pts.length;
    const accuracy = accuracyFromWeightedPointLoss(weightedPtLoss);
    const policy = policyScores[player];
    acc[player] = {
      numMoves: pts.length,
      accuracy,
      complexity,
      meanPtLoss,
      weightedPtLoss,
      totalPtLoss,
      meanPtSwing,
      totalPtSwing,
      maxPtLoss: Math.max(...pts),
      aiTopMove: aiTopMoveCount[player] / pts.length,
      aiTop5Move: aiTop5MoveCount[player] / pts.length,
      aiApprovedMove: aiApprovedMoveCount[player] / pts.length,
      policyAccuracy: policy.length > 0 ? policy.reduce((a, score) => a + score, 0) / policy.length : undefined,
      policyDistribution: { ...policyDistributions[player] },
      onlyMoves: labelCounts[player].onlyMove,
      misses: labelCounts[player].miss,
    };
    return acc;
  }, { black: { numMoves: 0 }, white: { numMoves: 0 } });

  return { thresholds, labels, histogram, stats, moveEntries, movesInFilter };
}
