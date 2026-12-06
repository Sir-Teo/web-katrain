import type { GameNode, Player } from '../types';
import { computeGameReport, type GameReport } from './gameReport';
import { formatGameInfoTitle, readRootInfoValue } from './gameInfoDisplay';
import type { OwnGamePuzzle } from './ownGamePuzzles';
import { isPuzzleTag, type PuzzleTag } from './puzzleTags';

/**
 * What a finished review of one game comes to, kept after the game is closed:
 * the figures the Progress view adds up across games (utils/progressStats),
 * and what Batch review shows for a game it has done.
 *
 * Small on purpose -- a few kilobytes a game -- and free of the game itself:
 * the positions' analysis is kept by utils/analysisPersistence, under the
 * positions' own keys, and the game by the library. Losses are kept move by
 * move rather than as band counts, so the bands can be drawn again at
 * whatever level the student has reached since.
 */

export type ReviewPhase = 'opening' | 'middleGame' | 'endgame';
export const REVIEW_PHASES: readonly ReviewPhase[] = ['opening', 'middleGame', 'endgame'];

export interface ReviewPhaseStats {
  moves: number;
  /** The report's accuracy for the phase, 100 x 0.75 ^ weighted loss; null with no moves. */
  accuracy: number | null;
  totalPtLoss: number;
}

export interface ReviewPlayerStats {
  moves: number;
  accuracy: number | null;
  totalPtLoss: number;
  phases: Record<ReviewPhase, ReviewPhaseStats>;
  /** Points lost by each analysed move, in move order, to a tenth. */
  losses: number[];
  onlyMoves: number;
  misses: number;
}

export interface ReviewPuzzleCounts {
  onlyMove: number;
  missed: number;
  /** Puzzle tags among the missed positions: what the student got wrong. */
  missedTags: Partial<Record<PuzzleTag, number>>;
}

export interface ReviewSummary {
  /** The game's review key (utils/reviewGameTree). */
  key: string;
  version: 1;
  libraryItemId: string | null;
  title: string;
  black: string;
  white: string;
  /** The record's DT, as written. */
  date: string | null;
  /** When it was played, from DT, as ms since the epoch at UTC midnight; null when DT does not say. */
  playedAt: number | null;
  result: string | null;
  boardSize: number;
  moveCount: number;
  reviewedAt: number;
  /** Batch review, or "Review game" on the open board. */
  source: 'batch' | 'review';
  /** The student's side, when known (utils/studentSide). */
  studentSide: Player | null;
  stats: Record<Player, ReviewPlayerStats>;
  puzzles: ReviewPuzzleCounts;
}

/** "2026-11-03", "2026-11", "2026" or "2026-11-03,04" to UTC midnight of the first day it names. */
export function parseSgfDate(value: string | null | undefined): number | null {
  const match = /(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/.exec(value ?? '');
  if (!match) return null;
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : 1;
  const day = match[3] ? Number(match[3]) : 1;
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Date.UTC(year, month - 1, day);
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function playerStats(reports: Record<'all' | ReviewPhase, GameReport>, player: Player): ReviewPlayerStats {
  const all = reports.all;
  const stats = all.stats[player];
  const phases = {} as Record<ReviewPhase, ReviewPhaseStats>;
  for (const phase of REVIEW_PHASES) {
    const phaseStats = reports[phase].stats[player];
    phases[phase] = {
      moves: phaseStats.numMoves,
      accuracy: phaseStats.numMoves > 0 && typeof phaseStats.accuracy === 'number' ? phaseStats.accuracy : null,
      totalPtLoss: round1(phaseStats.totalPtLoss ?? 0),
    };
  }
  return {
    moves: stats.numMoves,
    accuracy: stats.numMoves > 0 && typeof stats.accuracy === 'number' ? stats.accuracy : null,
    totalPtLoss: round1(stats.totalPtLoss ?? 0),
    phases,
    losses: all.moveEntries.filter((entry) => entry.player === player).map((entry) => round1(entry.pointsLost)),
    onlyMoves: stats.onlyMoves ?? 0,
    misses: stats.misses ?? 0,
  };
}

export function countPuzzles(puzzles: readonly Pick<OwnGamePuzzle, 'kind' | 'tags'>[]): ReviewPuzzleCounts {
  const counts: ReviewPuzzleCounts = { onlyMove: 0, missed: 0, missedTags: {} };
  for (const puzzle of puzzles) {
    if (puzzle.kind === 'only-move') {
      counts.onlyMove++;
      continue;
    }
    counts.missed++;
    for (const tag of puzzle.tags) counts.missedTags[tag] = (counts.missedTags[tag] ?? 0) + 1;
  }
  return counts;
}

/**
 * The summary of the review of the main line under `root`. `thresholds` is the
 * student-scaled ladder: it decides the Only move and Miss labels counted.
 */
export function computeReviewSummary(args: {
  root: GameNode;
  key: string;
  thresholds: readonly number[];
  libraryItemId: string | null;
  source: ReviewSummary['source'];
  studentSide: Player | null;
  puzzles: readonly Pick<OwnGamePuzzle, 'kind' | 'tags'>[];
  now: number;
}): ReviewSummary {
  const { root } = args;
  const report = (phaseFilter: 'all' | ReviewPhase) => computeGameReport({
    currentNode: root,
    thresholds: args.thresholds,
    labelThresholds: args.thresholds,
    phaseFilter,
  });
  const reports = { all: report('all'), opening: report('opening'), middleGame: report('middleGame'), endgame: report('endgame') };
  const props = root.properties ?? {};
  let moveCount = 0;
  for (let node: GameNode | undefined = root; node; node = node.children[0]) if (node.move) moveCount++;
  const date = readRootInfoValue(props, 'DT') || null;
  return {
    key: args.key,
    version: 1,
    libraryItemId: args.libraryItemId,
    title: formatGameInfoTitle(props),
    black: readRootInfoValue(props, 'PB') || 'Black',
    white: readRootInfoValue(props, 'PW') || 'White',
    date,
    playedAt: parseSgfDate(date),
    result: readRootInfoValue(props, 'RE') || null,
    boardSize: root.gameState.board.length,
    moveCount,
    reviewedAt: args.now,
    source: args.source,
    studentSide: args.studentSide,
    stats: { black: playerStats(reports, 'black'), white: playerStats(reports, 'white') },
    puzzles: countPuzzles(args.puzzles),
  };
}

// ---------------------------------------------------------------------------
// Reading a stored summary back
// ---------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const finiteOrNull = (value: unknown): number | null => (finite(value) ? value : null);
const stringOrNull = (value: unknown, max = 300): string | null =>
  typeof value === 'string' && value.length <= max ? value : null;

function readPhase(value: unknown): ReviewPhaseStats {
  const raw = isRecord(value) ? value : {};
  return {
    moves: finite(raw.moves) ? Math.max(0, Math.floor(raw.moves)) : 0,
    accuracy: finiteOrNull(raw.accuracy),
    totalPtLoss: finite(raw.totalPtLoss) ? Math.max(0, raw.totalPtLoss) : 0,
  };
}

function readPlayer(value: unknown): ReviewPlayerStats | null {
  if (!isRecord(value)) return null;
  const phases = isRecord(value.phases) ? value.phases : {};
  const losses = Array.isArray(value.losses) ? value.losses.filter(finite).map((loss) => Math.max(0, loss)) : [];
  return {
    moves: finite(value.moves) ? Math.max(0, Math.floor(value.moves)) : losses.length,
    accuracy: finiteOrNull(value.accuracy),
    totalPtLoss: finite(value.totalPtLoss) ? Math.max(0, value.totalPtLoss) : 0,
    phases: { opening: readPhase(phases.opening), middleGame: readPhase(phases.middleGame), endgame: readPhase(phases.endgame) },
    losses,
    onlyMoves: finite(value.onlyMoves) ? Math.max(0, Math.floor(value.onlyMoves)) : 0,
    misses: finite(value.misses) ? Math.max(0, Math.floor(value.misses)) : 0,
  };
}

/** A summary from storage, checked field by field; null for anything that does not hold together. */
export function normalizeReviewSummary(raw: unknown): ReviewSummary | null {
  if (!isRecord(raw) || raw.version !== 1) return null;
  const key = stringOrNull(raw.key, 128);
  if (!key || !isRecord(raw.stats) || !finite(raw.reviewedAt) || !finite(raw.boardSize)) return null;
  const black = readPlayer(raw.stats.black);
  const white = readPlayer(raw.stats.white);
  if (!black || !white) return null;
  const puzzles = isRecord(raw.puzzles) ? raw.puzzles : {};
  const missedTags: Partial<Record<PuzzleTag, number>> = {};
  if (isRecord(puzzles.missedTags)) {
    for (const [tag, count] of Object.entries(puzzles.missedTags)) {
      if (isPuzzleTag(tag) && finite(count) && count > 0) missedTags[tag] = Math.floor(count);
    }
  }
  const date = stringOrNull(raw.date, 100);
  return {
    key,
    version: 1,
    libraryItemId: stringOrNull(raw.libraryItemId, 128),
    title: stringOrNull(raw.title) ?? 'Untitled game',
    black: stringOrNull(raw.black) ?? 'Black',
    white: stringOrNull(raw.white) ?? 'White',
    date,
    playedAt: finite(raw.playedAt) ? raw.playedAt : parseSgfDate(date),
    result: stringOrNull(raw.result, 100),
    boardSize: raw.boardSize,
    moveCount: finite(raw.moveCount) ? Math.max(0, Math.floor(raw.moveCount)) : black.losses.length + white.losses.length,
    reviewedAt: raw.reviewedAt,
    source: raw.source === 'batch' ? 'batch' : 'review',
    studentSide: raw.studentSide === 'black' || raw.studentSide === 'white' ? raw.studentSide : null,
    stats: { black, white },
    puzzles: {
      onlyMove: finite(puzzles.onlyMove) ? Math.max(0, Math.floor(puzzles.onlyMove)) : 0,
      missed: finite(puzzles.missed) ? Math.max(0, Math.floor(puzzles.missed)) : 0,
      missedTags,
    },
  };
}
