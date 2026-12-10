import type { AppLocaleId, Player } from '../types';
import { translate, type PlainMessageKey } from '../i18n/translate';
import { classifyMoveQuality } from './moveQuality';
import { puzzleTagLabel, type PuzzleTag } from './puzzleTags';
import { estimateRank, rankLabelOf } from './rankEstimate';
import type { RankHistoryEntry } from './rankHistory';
import { REVIEW_PHASES, type ReviewPhase, type ReviewPlayerStats, type ReviewSummary } from './reviewSummary';

/**
 * The Progress view's figures, added up from stored review summaries
 * (utils/reviewSummary) on this device: nothing is sent anywhere, and nothing
 * is kept but the summaries themselves.
 *
 * Whose moves count: the student's side, in games where it is known ("This
 * was me", the OGS username, a name kept before). Games where nobody said
 * which side was theirs count both players only when the view is asked to.
 *
 * Mistakes are banded from each move's points lost at the level the student
 * has now, not the level they had when the game was reviewed, so the bands
 * mean the same thing across the whole range.
 */

export type ProgressRange = '30d' | '90d' | '365d' | 'all';
export type ProgressPerspective = 'student' | 'both';
export type MistakeBand = 'inaccuracy' | 'mistake' | 'blunder';

export const PROGRESS_RANGES: ReadonlyArray<{ id: ProgressRange; days: number | null }> = [
  { id: '30d', days: 30 },
  { id: '90d', days: 90 },
  { id: '365d', days: 365 },
  { id: 'all', days: null },
];

const RANGE_KEYS = {
  '30d': 'progress.range.30d',
  '90d': 'progress.range.90d',
  '365d': 'progress.range.365d',
  all: 'progress.range.all',
} as const satisfies Record<ProgressRange, PlainMessageKey>;

/** "Last 30 days" ... "All time", for the range picker. */
export function progressRangeLabel(range: ProgressRange, locale: AppLocaleId = 'en'): string {
  return translate(locale, RANGE_KEYS[range]);
}

/** The bands as the move-quality ladder names them over a count: "Inaccuracies", "Mistakes", "Blunders". */
export const MISTAKE_BANDS: ReadonlyArray<{ band: MistakeBand; key: PlainMessageKey }> = [
  { band: 'inaccuracy', key: 'moveQuality.heading.inaccuracy' },
  { band: 'mistake', key: 'moveQuality.heading.mistake' },
  { band: 'blunder', key: 'moveQuality.heading.blunder' },
];

const PHASE_KEYS = {
  opening: 'progress.phase.opening',
  middleGame: 'progress.phase.middleGame',
  endgame: 'progress.phase.endgame',
} as const satisfies Record<ReviewPhase, PlainMessageKey>;

/** "Opening", "Middle game", "Endgame". */
export function progressPhaseLabel(phase: ReviewPhase, locale: AppLocaleId = 'en'): string {
  return translate(locale, PHASE_KEYS[phase]);
}

/** Fewer reviewed games than this and the view shows how to get some instead. */
export const PROGRESS_MIN_GAMES = 3;

const DAY = 86_400_000;

/** When a game counts as played: its record's date, else when it was reviewed. */
export const summaryDate = (summary: Pick<ReviewSummary, 'playedAt' | 'reviewedAt'>): number =>
  summary.playedAt ?? summary.reviewedAt;

export function filterByRange<T extends Pick<ReviewSummary, 'playedAt' | 'reviewedAt'>>(
  summaries: readonly T[],
  range: ProgressRange,
  now: number
): T[] {
  const days = PROGRESS_RANGES.find((item) => item.id === range)?.days ?? null;
  if (days === null) return [...summaries];
  const since = now - days * DAY;
  return summaries.filter((summary) => summaryDate(summary) >= since);
}

/** The sides of a game whose moves count. */
export function countedSides(summary: Pick<ReviewSummary, 'studentSide'>, perspective: ProgressPerspective): Player[] {
  if (summary.studentSide) return [summary.studentSide];
  return perspective === 'both' ? ['black', 'white'] : [];
}

interface Totals {
  moves: number;
  /** Accuracy summed weighted by moves, over the moves that had one. */
  accuracyWeighted: number;
  accuracyMoves: number;
  ptLoss: number;
  bands: Record<MistakeBand, number>;
}

const emptyTotals = (): Totals => ({
  moves: 0,
  accuracyWeighted: 0,
  accuracyMoves: 0,
  ptLoss: 0,
  bands: { inaccuracy: 0, mistake: 0, blunder: 0 },
});

const addSide = (totals: Totals, stats: Pick<ReviewPlayerStats, 'moves' | 'accuracy' | 'totalPtLoss'>): void => {
  totals.moves += stats.moves;
  totals.ptLoss += stats.totalPtLoss;
  if (stats.accuracy !== null && stats.moves > 0) {
    totals.accuracyWeighted += stats.accuracy * stats.moves;
    totals.accuracyMoves += stats.moves;
  }
};

const addBands = (totals: Totals, losses: readonly number[], thresholds: readonly number[]): void => {
  for (const loss of losses) {
    const band = classifyMoveQuality(loss, thresholds);
    if (band === 'inaccuracy' || band === 'mistake' || band === 'blunder') totals.bands[band]++;
  }
};

const round1 = (value: number): number => Math.round(value * 10) / 10;

export interface ProgressFigures {
  moves: number;
  /** Move-weighted accuracy, 0-100; null with no moves. */
  accuracy: number | null;
  /** Points lost per move. */
  ptLossPerMove: number | null;
}

const figures = (totals: Totals): ProgressFigures => ({
  moves: totals.moves,
  accuracy: totals.accuracyMoves > 0 ? round1(totals.accuracyWeighted / totals.accuracyMoves) : null,
  ptLossPerMove: totals.moves > 0 ? Math.round((totals.ptLoss / totals.moves) * 100) / 100 : null,
});

const per100 = (count: number, moves: number): number => (moves > 0 ? round1((count / moves) * 100) : 0);

export interface ProgressGame {
  key: string;
  title: string;
  date: number;
  side: Player | null;
  accuracy: number | null;
  ptLossPerMove: number | null;
}

export interface ProgressStats extends ProgressFigures {
  /** Games in range whose moves were counted. */
  games: number;
  /** Games in range left out because their side is not known. */
  unknownSide: number;
  phases: Record<ReviewPhase, ProgressFigures>;
  bands: Array<{ band: MistakeBand; label: string; count: number; per100: number }>;
  byColor: Record<Player, ProgressFigures & { games: number; mistakesPer100: number }>;
  /** One row a game, oldest first. */
  perGame: ProgressGame[];
  /** The puzzle tags of the positions the student missed, commonest first. */
  missedTags: Array<{ tag: PuzzleTag; label: string; count: number }>;
}

/**
 * Adds up `summaries` (already filtered to the range). `thresholds` is the
 * student's ladder now (utils/studentLevel); `locale` names the bands and the
 * topics, English by default.
 */
export function computeProgressStats(
  summaries: readonly ReviewSummary[],
  options: { thresholds: readonly number[]; perspective: ProgressPerspective; locale?: AppLocaleId }
): ProgressStats {
  const locale = options.locale ?? 'en';
  const all = emptyTotals();
  const phases: Record<ReviewPhase, Totals> = { opening: emptyTotals(), middleGame: emptyTotals(), endgame: emptyTotals() };
  const colors: Record<Player, Totals & { games: number }> = {
    black: { ...emptyTotals(), games: 0 },
    white: { ...emptyTotals(), games: 0 },
  };
  const tags = new Map<PuzzleTag, number>();
  const perGame: ProgressGame[] = [];
  let unknownSide = 0;

  const ordered = [...summaries].sort((a, b) => summaryDate(a) - summaryDate(b) || a.reviewedAt - b.reviewedAt);
  for (const summary of ordered) {
    const sides = countedSides(summary, options.perspective);
    if (sides.length === 0) {
      unknownSide++;
      continue;
    }
    const game = emptyTotals();
    for (const side of sides) {
      const stats = summary.stats[side];
      addSide(all, stats);
      addSide(game, stats);
      addBands(all, stats.losses, options.thresholds);
      addSide(colors[side], stats);
      addBands(colors[side], stats.losses, options.thresholds);
      colors[side].games++;
      for (const phase of REVIEW_PHASES) {
        const phaseStats = stats.phases[phase];
        addSide(phases[phase], { moves: phaseStats.moves, accuracy: phaseStats.accuracy, totalPtLoss: phaseStats.totalPtLoss });
      }
    }
    // Puzzles were found for the student's side, or both when it was not known.
    for (const [tag, count] of Object.entries(summary.puzzles.missedTags) as Array<[PuzzleTag, number]>) {
      tags.set(tag, (tags.get(tag) ?? 0) + count);
    }
    const gameFigures = figures(game);
    perGame.push({
      key: summary.key,
      title: summary.title,
      date: summaryDate(summary),
      side: summary.studentSide,
      accuracy: gameFigures.accuracy,
      ptLossPerMove: gameFigures.ptLossPerMove,
    });
  }

  const colorFigures = (side: Player) => ({
    ...figures(colors[side]),
    games: colors[side].games,
    mistakesPer100: per100(colors[side].bands.mistake + colors[side].bands.blunder, colors[side].moves),
  });

  return {
    ...figures(all),
    games: perGame.length,
    unknownSide,
    phases: { opening: figures(phases.opening), middleGame: figures(phases.middleGame), endgame: figures(phases.endgame) },
    bands: MISTAKE_BANDS.map(({ band, key }) => ({
      band,
      label: translate(locale, key),
      count: all.bands[band],
      per100: per100(all.bands[band], all.moves),
    })),
    byColor: { black: colorFigures('black'), white: colorFigures('white') },
    perGame,
    missedTags: [...tags.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, label: puzzleTagLabel(tag, locale), count })),
  };
}

export interface LevelPoint {
  at: number;
  /** Fractional inverse rank: lower is stronger. */
  inverseRank: number;
  rank: string;
  label: string;
}

/** The playing-level readings in range, oldest first: one a game marked "This was me". */
export function levelHistory(entries: readonly RankHistoryEntry[], range: ProgressRange, now: number): LevelPoint[] {
  const days = PROGRESS_RANGES.find((item) => item.id === range)?.days ?? null;
  const since = days === null ? -Infinity : now - days * DAY;
  const points: LevelPoint[] = [];
  for (const entry of entries) {
    const at = Date.parse(entry.savedAt);
    if (!Number.isFinite(at) || at < since) continue;
    const estimate = estimateRank(entry.curve);
    if (!estimate) continue;
    points.push({ at, inverseRank: estimate.inverseRank, rank: estimate.rank, label: entry.label });
  }
  return points.sort((a, b) => a.at - b.at);
}

/** A rank label such as "5k" or "3d" as the locale writes it short: 5k in English, 5级, 5級, 5급 elsewhere. */
export function localizeRankLabel(rank: string, locale: AppLocaleId = 'en'): string {
  const match = /^(\d+)([kd])$/.exec(rank);
  if (!match) return rank;
  return translate(locale, match[2] === 'k' ? 'level.kyuShort' : 'level.danShort', { count: Number(match[1]) });
}

/** "5k" for an inverse rank, for the level chart's axis. */
export const rankAxisLabel = (inverseRank: number, locale: AppLocaleId = 'en'): string =>
  localizeRankLabel(rankLabelOf(inverseRank), locale);
