import type { Player } from '../types';
import type { MoveReportEntry } from './gameReport';
import { classifyMoveQuality, moveQualityBandFloor, type MoveQualityBand } from './moveQuality';
import { formatBoardMoveLabel } from '../lib/gtp';
import type { MoveLabel } from './moveLabels';
import { levelWeight, type LevelChance } from './levelMistakes';

/**
 * The handful of moments in a game worth a student's attention.
 *
 * A full mistake list is what an engine produces and what nobody finishes: a
 * kyu game has dozens of moves over any threshold, and the ones that decided
 * it are buried among endgame slips in a game already lost. Every review
 * product that people actually use -- AI Sensei's "top 3 mistakes",
 * Chess.com's key moments, Lichess's "learn from your mistakes" -- picks a
 * few instead. This does the picking:
 *
 * - Importance is points lost plus the win-rate swing, so a modest loss that
 *   threw away a close game outranks a larger one that changed nothing.
 * - A move made when the game was already decided counts for less: losing ten
 *   points while thirty ahead is not what lost (or won) the game.
 * - Consecutive moves in one local fight are one moment. A fight that went
 *   wrong over three moves is one thing to learn, and listing it three times
 *   both wastes two of the slots and makes the student replay the same
 *   position three times.
 * - With KataGo's human network, a mistake that a somewhat stronger player
 *   would make less often counts for more (utils/levelMistakes).
 */

export type KeyMomentPlayerFilter = 'all' | Player;

export interface KeyMoment {
  /** The node holding the move that was played. */
  nodeId: string;
  /** The position the student is put back into: the move's parent. */
  parentNodeId: string;
  moveNumber: number;
  player: Player;
  /** Board label of the move played, e.g. `R4`. */
  moveLabel: string;
  played: { x: number; y: number };
  pointsLost: number;
  /** Win rate the mover gave up, 0..1, from their own side. */
  winRateLost: number;
  /** The mover's win rate before the move, 0..1. */
  winRateBefore: number;
  band: MoveQualityBand;
  /** Ranking weight; see `keyMomentImportance`. */
  importance: number;
  /** 1 for the most important moment of the selection. */
  rank: number;
  /** The engine's preferred move in the position. */
  best: { x: number; y: number };
  bestLabel: string;
  /** The engine's line from the position, starting with its preferred move. */
  pv: string[];
  /** Other moves of the same fight that were folded into this moment. */
  mergedMoveNumbers: number[];
  /** Miss, when the move let the opponent's mistake go (utils/moveLabels). */
  label?: MoveLabel;
  /** How often players at the student's level and a stronger one play the move, when asked. */
  levelChance?: LevelChance;
}

export const DEFAULT_KEY_MOMENT_COUNT = 3;
const MAX_KEY_MOMENT_COUNT = 5;
export const KEY_MOMENT_COUNT_OPTIONS = [3, 4, 5] as const;

/**
 * Win rate converted into points for the importance sum: a 50% swing weighs
 * as much as ten points lost. Big enough that throwing away a close game
 * ranks with a real blunder, small enough that points still decide between
 * two moves that both left the game balanced.
 */
const WIN_RATE_POINTS = 20;
/**
 * Inside this distance from a certain result (5% or 95% for the mover) the
 * game counts as decided, and the points term is scaled down towards
 * `DECIDED_POINTS_WEIGHT`.
 */
const DECIDED_MARGIN = 0.1;
const DECIDED_POINTS_WEIGHT = 0.25;
/**
 * A move qualifies on win rate alone at this swing, so a small loss that
 * turned a close game around is still offered even at a level whose ladder
 * calls it merely Good.
 */
const QUALIFYING_WIN_RATE_LOSS = 0.15;
/** Moves this close in move number may be the same fight... */
const FIGHT_MAX_MOVE_GAP = 4;
/** ...when they were also played this close together on the board. */
const FIGHT_MAX_DISTANCE = 4;

/**
 * How much a move mattered, before fights are merged.
 *
 * `winRateBefore` is the mover's. The points term is scaled down only by how
 * decided the game was *before* the move: a move that threw away a won game
 * started from a decided position, but the win-rate term -- which is large
 * exactly when the move changed the result -- keeps it at the top.
 */
export function keyMomentImportance(args: { pointsLost: number; winRateLost: number; winRateBefore: number }): number {
  const points = Math.max(0, args.pointsLost);
  const winRateLost = Math.max(0, Math.min(1, args.winRateLost));
  const margin = Math.max(0, Math.min(args.winRateBefore, 1 - args.winRateBefore));
  const decidedWeight = margin >= DECIDED_MARGIN
    ? 1
    : DECIDED_POINTS_WEIGHT + (1 - DECIDED_POINTS_WEIGHT) * (margin / DECIDED_MARGIN);
  return points * decidedWeight + winRateLost * WIN_RATE_POINTS;
}

function moverWinRate(player: Player, blackWinRate: number): number {
  return player === 'black' ? blackWinRate : 1 - blackWinRate;
}

type Candidate = Omit<KeyMoment, 'rank' | 'mergedMoveNumbers'>;

function toCandidate(
  entry: MoveReportEntry,
  thresholds: readonly number[],
  boardSize: number,
  levelChance?: LevelChance,
): Candidate | null {
  const node = entry.node;
  const move = node.move;
  const parent = node.parent;
  // A pass has no point to find instead, and a move the engine itself chose
  // has nothing to teach; neither can be put to the student as a question.
  if (!move || !parent || move.x < 0 || move.y < 0) return null;
  if (entry.isTopMove) return null;
  const best = entry.topCandidate;
  if (!best || best.x < 0 || best.y < 0) return null;

  const band = classifyMoveQuality(entry.pointsLost, thresholds, { isTopMove: entry.isTopMove });
  if (!band) return null;
  const winRateBefore = moverWinRate(entry.player, entry.winRateBefore);
  const winRateLost = Math.max(0, -entry.winRateSwing);
  const inaccuracyFloor = moveQualityBandFloor('inaccuracy', thresholds);
  const qualifiesOnPoints = inaccuracyFloor !== null && entry.pointsLost >= inaccuracyFloor;
  // A move the ladder calls Best is never a key moment, whatever the win rate
  // did: putting it to the student as a mistake would contradict the icon the
  // board shows on the same stone.
  if (band === 'best') return null;
  if (!qualifiesOnPoints && winRateLost < QUALIFYING_WIN_RATE_LOSS) return null;

  return {
    nodeId: node.id,
    parentNodeId: parent.id,
    moveNumber: entry.moveNumber,
    player: entry.player,
    moveLabel: formatBoardMoveLabel(move, boardSize),
    played: { x: move.x, y: move.y },
    pointsLost: entry.pointsLost,
    winRateLost,
    winRateBefore,
    band,
    importance: keyMomentImportance({ pointsLost: entry.pointsLost, winRateLost, winRateBefore })
      * (levelChance ? levelWeight(levelChance) : 1),
    best: { x: best.x, y: best.y },
    bestLabel: formatBoardMoveLabel(best, boardSize),
    pv: entry.pv?.length ? [...entry.pv] : [formatBoardMoveLabel(best, boardSize)],
    ...(entry.label ? { label: entry.label } : {}),
    ...(levelChance ? { levelChance } : {}),
  };
}

function chebyshev(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/**
 * Groups candidates, already in move order, into fights: each one joins the
 * fight before it when it came within a few moves of that fight's last move
 * and within a few points of any stone the fight has touched so far.
 */
function groupIntoFights(candidates: readonly Candidate[]): Candidate[][] {
  const fights: Candidate[][] = [];
  for (const candidate of candidates) {
    const current = fights[fights.length - 1];
    const last = current?.[current.length - 1];
    const sameFight = !!current && !!last
      && candidate.moveNumber - last.moveNumber <= FIGHT_MAX_MOVE_GAP
      && current.some((member) => chebyshev(member.played, candidate.played) <= FIGHT_MAX_DISTANCE);
    if (sameFight) current!.push(candidate);
    else fights.push([candidate]);
  }
  return fights;
}

/**
 * How many mistakes are worth asking the human network about. The level at
 * most doubles or halves an importance, so a mistake far down the list cannot
 * reach the few moments shown.
 */
const MAX_LEVEL_CANDIDATES = 16;

/** The mistakes the student's level could move into or out of the selection, most important first. */
export function levelCandidateNodeIds(args: {
  entries: readonly MoveReportEntry[];
  thresholds: readonly number[];
  boardSize: number;
  player?: KeyMomentPlayerFilter;
}): string[] {
  const player = args.player ?? 'all';
  return args.entries
    .filter((entry) => player === 'all' || entry.player === player)
    .map((entry) => toCandidate(entry, args.thresholds, args.boardSize))
    .filter((candidate): candidate is Candidate => candidate !== null)
    .sort((a, b) => b.importance - a.importance || a.moveNumber - b.moveNumber)
    .slice(0, MAX_LEVEL_CANDIDATES)
    .map((candidate) => candidate.nodeId);
}

/**
 * The most important moments of the analysed line, in the order they were
 * played (the order a student steps through them), each with its `rank`.
 *
 * `entries` are `computeGameReport`'s move entries for the whole line, and
 * `thresholds` the ladder to grade with -- the student-scaled one, so the
 * selection and the bands it prints agree. A fight is represented by its most
 * important move. Returns fewer than `count` when fewer moves qualify, and
 * none for a clean game: inventing moments out of good moves would only
 * teach that the review always finds fault.
 */
export function selectKeyMoments(args: {
  entries: readonly MoveReportEntry[];
  thresholds: readonly number[];
  boardSize: number;
  player?: KeyMomentPlayerFilter;
  count?: number;
  /** By node id; a mistake without one keeps its plain importance. */
  levelChances?: Readonly<Record<string, LevelChance>>;
}): KeyMoment[] {
  const { entries, thresholds, boardSize } = args;
  const player = args.player ?? 'all';
  const requested = Number.isFinite(args.count) ? Math.trunc(args.count as number) : DEFAULT_KEY_MOMENT_COUNT;
  const count = Math.max(1, Math.min(MAX_KEY_MOMENT_COUNT, requested));

  const candidates = entries
    .filter((entry) => player === 'all' || entry.player === player)
    .map((entry) => toCandidate(entry, thresholds, boardSize, args.levelChances?.[entry.node.id]))
    .filter((candidate): candidate is Candidate => candidate !== null)
    .sort((a, b) => a.moveNumber - b.moveNumber);

  const moments = groupIntoFights(candidates).map((fight) => {
    const lead = fight.reduce((best, member) => (member.importance > best.importance ? member : best), fight[0]!);
    return {
      ...lead,
      rank: 0,
      mergedMoveNumbers: fight.filter((member) => member !== lead).map((member) => member.moveNumber),
    } satisfies KeyMoment;
  });

  const chosen = [...moments]
    .sort((a, b) => b.importance - a.importance || a.moveNumber - b.moveNumber)
    .slice(0, count)
    .map((moment, index) => ({ ...moment, rank: index + 1 }));

  return chosen.sort((a, b) => a.moveNumber - b.moveNumber);
}
