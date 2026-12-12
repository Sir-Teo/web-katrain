import type { CandidateMove, GameNode, GameRules, Player } from '../types';
import { moveLabelGap } from './moveLabels';
import { moveQualityBandFloor } from './moveQuality';
import { tagPuzzlePosition, type PuzzleTag } from './puzzleTags';
import { buildPracticeCard, type PracticeCard } from './practiceCards';

/**
 * Puzzles from your own games: positions in a reviewed game where the side
 * to move had one move that held, kept as practice cards.
 *
 * - **only-move**: the student found it. The engine's first choice was
 *   played, and every other move the search tried -- at least two -- gave up
 *   at least the level's Mistake floor, the same gap the "Only move" label
 *   uses (utils/moveLabels).
 * - **missed**: the student did not. The move played lost at least the
 *   Mistake floor, and the engine's move was clearly best: the next-best move
 *   it tried trailed it by at least the Inaccuracy floor, so there is one
 *   answer to grade rather than a field of equal ones.
 *
 * Only positions the review searched deep are used: the first pass's few
 * visits rank the alternatives too loosely to call any of them the only move.
 * At most a handful per game are kept, the costliest misses and the widest
 * only-moves, so one long game does not bury every other.
 */
export type OwnGamePuzzleKind = 'only-move' | 'missed';

export interface OwnGamePuzzle {
  kind: OwnGamePuzzleKind;
  /** The position to find the move in: the parent of the move played. */
  position: GameNode;
  /** The node of the move played. */
  playedNode: GameNode;
  player: Player;
  /** 1-based number of the move to find. */
  moveNumber: number;
  best: { x: number; y: number };
  /** How far the next-best move the search tried trails the best, in points. */
  gap: number;
  /** What the move played cost, in points. */
  pointsLost: number;
  tags: PuzzleTag[];
}

export const MAX_MISSED_PUZZLES_PER_GAME = 6;
export const MAX_ONLY_MOVE_PUZZLES_PER_GAME = 4;

/** What extraction reads of a report entry (utils/gameReport `MoveReportEntry`). */
interface PuzzleEntry {
  node: GameNode;
  player: Player;
  moveNumber: number;
  pointsLost: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Fall back to the requested budget only for legacy records without measured visits. */
export function searchedVisits(node: GameNode): number {
  const visits = node.analysis?.rootVisits;
  return Math.max(0, finite(visits) ? Math.floor(visits) : Math.floor(node.analysisVisitsRequested ?? 0) || 0);
}

/** How far `candidate` trails `top`, in points, or null when the search did not say. */
function lossBehindTop(candidate: CandidateMove, top: CandidateMove): number | null {
  if (finite(candidate.relativePointsLost)) return candidate.relativePointsLost;
  if (!finite(candidate.pointsLost) || !finite(top.pointsLost)) return null;
  return candidate.pointsLost - top.pointsLost;
}

/** The engine's move and how far the closest alternative it searched trails it. */
export function bestMoveMargin(moves: readonly CandidateMove[]): { top: CandidateMove; alternatives: number; gap: number | null } | null {
  if (moves.length === 0) return null;
  const top = moves.find((move) => move.order === 0) ?? moves[0]!;
  let alternatives = 0;
  let gap: number | null = null;
  for (const move of moves) {
    if (move === top || move.visits <= 0) continue;
    const loss = lossBehindTop(move, top);
    if (loss === null) continue;
    alternatives++;
    gap = gap === null ? loss : Math.min(gap, loss);
  }
  return { top, alternatives, gap };
}

/**
 * The puzzles in a reviewed line. `entries` are the line's report entries in
 * move order; `sides` the players whose moves count (the student's, or both
 * when nobody said which was theirs); `thresholds` the student-scaled ladder.
 */
export function findOwnGamePuzzles(args: {
  entries: readonly PuzzleEntry[];
  thresholds: readonly number[];
  sides: readonly Player[];
  /** Positions searched with fewer visits are skipped. */
  minVisits: number;
  /** Wider shortlist when a second search will check the loss and all solutions. */
  forVerification?: boolean;
}): OwnGamePuzzle[] {
  const gap = moveLabelGap(args.thresholds);
  const clear = moveQualityBandFloor('inaccuracy', args.thresholds) ?? gap / 2;
  const missed: OwnGamePuzzle[] = [];
  const onlyMoves: OwnGamePuzzle[] = [];
  for (const entry of args.entries) {
    if (!args.sides.includes(entry.player)) continue;
    const move = entry.node.move;
    const position = entry.node.parent;
    if (!move || move.x < 0 || move.y < 0 || !position?.analysis?.moves?.length) continue;
    const actual = position.analysis.rootVisits;
    if (args.minVisits > 0 && (!finite(actual) || actual < args.minVisits)) continue;
    const margin = bestMoveMargin(position.analysis.moves);
    if (!margin || margin.gap === null) continue;
    const { top } = margin;
    if (top.x < 0 || top.y < 0) continue;
    const playedTop = top.x === move.x && top.y === move.y;
    let kind: OwnGamePuzzleKind | null = null;
    if (!playedTop && entry.pointsLost >= gap && (args.forVerification || margin.gap >= clear)) kind = 'missed';
    else if (playedTop && margin.alternatives >= 2 && margin.gap >= gap) kind = 'only-move';
    if (!kind) continue;
    const ownership = (node: GameNode) =>
      node.analysis && node.analysis.ownershipMode && node.analysis.ownershipMode !== 'none' ? node.analysis.territory : undefined;
    const puzzle: OwnGamePuzzle = {
      kind,
      position,
      playedNode: entry.node,
      player: entry.player,
      moveNumber: entry.moveNumber,
      best: { x: top.x, y: top.y },
      gap: margin.gap,
      pointsLost: Math.max(0, entry.pointsLost),
      tags: tagPuzzlePosition({
        board: position.gameState.board,
        toPlay: position.gameState.currentPlayer,
        best: top,
        pv: top.pv,
        moveNumber: entry.moveNumber,
        ownershipBefore: ownership(position),
        ownershipAfter: ownership(entry.node),
        played: kind === 'missed' ? { x: move.x, y: move.y } : null,
      }),
    };
    (kind === 'missed' ? missed : onlyMoves).push(puzzle);
  }
  const kept = [
    ...missed.sort((a, b) => b.pointsLost - a.pointsLost || a.moveNumber - b.moveNumber).slice(0, MAX_MISSED_PUZZLES_PER_GAME),
    ...onlyMoves.sort((a, b) => b.gap - a.gap || a.moveNumber - b.moveNumber).slice(0, MAX_ONLY_MOVE_PUZZLES_PER_GAME),
  ];
  return kept.sort((a, b) => a.moveNumber - b.moveNumber);
}

/** The tags an own-game card carries besides its puzzle tags. */
export const OWN_GAME_CARD_TAG = 'own-game';

/**
 * Practice cards for `puzzles`, in the cards' own format: the same position
 * record, answers and grading as a drill's card, marked `origin: 'own-game'`
 * with the game they came from, the kind and the puzzle tags.
 */
export function buildOwnGamePuzzleCards(args: {
  puzzles: readonly OwnGamePuzzle[];
  root: GameNode;
  rules: GameRules;
  /** The game's review key (utils/reviewGameTree), for "this game only". */
  gameId: string;
  now: number;
}): PracticeCard[] {
  const cards: PracticeCard[] = [];
  for (const puzzle of args.puzzles) {
    const playedMove = puzzle.playedNode.move;
    const card = buildPracticeCard({
      node: puzzle.position,
      rootNode: args.root,
      rules: args.rules,
      origin: 'own-game',
      played: puzzle.kind === 'missed' && playedMove
        ? { x: playedMove.x, y: playedMove.y, pointsLost: puzzle.pointsLost }
        : null,
      now: args.now,
    });
    if (!card) continue;
    cards.push({
      ...card,
      source: { ...card.source, gameId: args.gameId },
      tags: [...new Set([...card.tags, puzzle.kind, ...puzzle.tags])],
    });
  }
  return cards;
}
