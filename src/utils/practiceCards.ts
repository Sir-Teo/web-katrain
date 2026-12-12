import { stoneBalance } from './territoryBalance';
import { persistedEvaluationKey } from './analysisPersistence';
import { lessonFields, type LessonEvidence, type LessonHistory } from './lessonRecord';
import type { AppLocaleId, BoardState, GameNode, GameRules, Move, Player } from '../types';
import { translate } from '../i18n/translate';
import { formatBoardMoveLabel } from '../lib/gtp';
import { createEmptyBoard, isBoardSize } from './boardSize';
import { applyCapturesInPlace, applySelfCaptureInPlace, boardsEqual, getLiberties, getOpponent } from './gameLogic';
import { formatGameInfoTitle, readRootInfoValue } from './gameInfoDisplay';
import { isGameRules, isSuicideLegal, rulesOf } from './goRules';
import type { EnginePosition } from './guessPosition';
import { komiWithHandicapBonus } from './handicap';
import { moveHistoryToArray } from './moveHistory';
import {
  classifyDrillGuess,
  drillGuessNeedsEvaluation,
  drillReferenceScoreLead,
  drillVerdictText,
  type DrillGradeCandidate,
  type DrillGuessEvaluation,
  type DrillVerdictKind,
  type DrillVerdictSource,
} from './mistakeDrill';
import { createPracticeSchedule, LEITNER_TOP_BOX, type PracticeOutcome, type PracticeSchedule } from './practiceScheduler';
import { positionalKey, situationalKey } from './superko';

/**
 * A practice card: one position to find the move in, kept after the game it
 * came from is closed, edited or deleted.
 *
 * Self-contained on purpose. A card that pointed into the library would die
 * with the game, change when the game was re-analysed, and could not be
 * exported on its own. So it carries the position (enough to rebuild the board,
 * the ko state and the move history the engine reads), the analysis it is
 * graded against, the engine's line for the reveal, the move that was actually
 * played, where it came from, and its schedule.
 */

const PRACTICE_CARDS_FORMAT = 'web-katrain-practice-cards';
const PRACTICE_CARDS_VERSION = 1;

/** Candidates kept per card: more than a guess is ever usefully compared with. */
const MAX_CARD_CANDIDATES = 10;
/** Moves of the engine's line kept for the reveal. */
const MAX_CARD_LINE = 12;

/**
 * Where a card came from: a position missed in a drill, one kept with
 * "Remember this position", or a puzzle found in a reviewed game of the
 * player's own (utils/ownGamePuzzles).
 */
export type PracticeCardOrigin = 'drill' | 'remembered' | 'own-game';

interface PracticeCardCandidate {
  x: number;
  y: number;
  /** Relative to the best move, or the root evaluation for older cards. */
  pointsLost: number;
}

interface PracticeCardPosition {
  boardSize: number;
  /**
   * Stones on the board before `moves` are replayed, as SGF points ("pd"). The
   * game's own setup -- handicap, a problem's stones -- when the line from the
   * root replays to this position; otherwise (a setup edit partway through the
   * game) the position itself, with no moves.
   */
  setup: { black: string[]; white: string[] };
  /** The moves from `setup` to the position, SGF style: "B[pd]", "W[]" for a pass. */
  moves: string[];
  toPlay: Player;
  rules: GameRules;
  /** The game's komi, as its record states it. */
  komi: number;
  /** What the engine is handed: `komi` plus any handicap bonus the rules award. */
  engineKomi: number;
}

export interface PracticeCard {
  evidence?: LessonEvidence;
  history?: LessonHistory;
  suspended?: 'side' | 'disputed';
  id: string;
  /** Includes setup and move history so identical stones with different ko rights stay separate. */
  positionKey: string;
  position: PracticeCardPosition;
  /** Moves that solve it: the engine's own first, then any candidate within the close-enough margin. */
  answers: PracticeCardCandidate[];
  /** The analysis's candidates, best first, for grading answers that are not accepted. */
  candidates: PracticeCardCandidate[];
  /** The best candidate's lead, Black's perspective: what a searched guess is measured against. */
  bestScoreLead: number;
  /** The engine's line from its best move, GTP coordinates. */
  line: string[];
  /** The move actually played and what it cost, when the card came from a mistake. */
  played: PracticeCardCandidate | null;
  /** `gameId` is the review key of the game an own-game puzzle came from (utils/reviewGameTree). */
  source: { title: string; date: string | null; moveNumber: number; gameId?: string };
  origin: PracticeCardOrigin;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  schedule: PracticeSchedule;
}

const SGF_LETTERS = 'abcdefghijklmnopqrs';

const toSgfPoint = (x: number, y: number): string => `${SGF_LETTERS[x]}${SGF_LETTERS[y]}`;

const fromSgfPoint = (value: string, size: number): { x: number; y: number } | null => {
  if (value.length !== 2) return null;
  const x = SGF_LETTERS.indexOf(value[0]!);
  const y = SGF_LETTERS.indexOf(value[1]!);
  if (x < 0 || y < 0 || x >= size || y >= size) return null;
  return { x, y };
};

function encodePracticeMove(move: Move): string {
  const color = move.player === 'black' ? 'B' : 'W';
  return move.x < 0 || move.y < 0 ? `${color}[]` : `${color}[${toSgfPoint(move.x, move.y)}]`;
}

function decodePracticeMove(token: string, size: number): Move | null {
  const match = /^([BW])\[([a-s]{2})?\]$/.exec(token);
  if (!match) return null;
  const player: Player = match[1] === 'B' ? 'black' : 'white';
  if (!match[2]) return { x: -1, y: -1, player };
  const point = fromSgfPoint(match[2], size);
  return point ? { ...point, player } : null;
}

const stonesOf = (board: BoardState): { black: string[]; white: string[] } => {
  const black: string[] = [];
  const white: string[] = [];
  board.forEach((row, y) => row.forEach((stone, x) => {
    if (stone === 'black') black.push(toSgfPoint(x, y));
    else if (stone === 'white') white.push(toSgfPoint(x, y));
  }));
  return { black, white };
};

function makePracticePositionKey(args: {
  board: BoardState;
  toPlay: Player;
  rules: GameRules;
  komi: number;
  position: PracticeCardPosition;
}): string {
  const { setup, moves, engineKomi } = args.position;
  const history = persistedEvaluationKey('practice-history', JSON.stringify([
    [...setup.black].sort(), [...setup.white].sort(), engineKomi, moves,
  ]));
  return `${args.board.length}|${args.toPlay}|${args.rules}|${args.komi}|${positionalKey(args.board)}|${history}`;
}

export interface ReplayedPracticePosition extends EnginePosition {
  lastMove: { x: number; y: number } | null;
}

/**
 * Rebuilds the position a card describes: the board, the two before it that
 * the ko rule and the engine read, the move history and -- for the superko
 * rulesets -- every position on the way. Null when the record does not replay
 * (a stone on an occupied point, a point off the board), which is how an
 * import tells a damaged card from a good one.
 */
export function replayPracticePosition(position: PracticeCardPosition): ReplayedPracticePosition | null {
  const size = position.boardSize;
  if (!isBoardSize(size)) return null;
  let board = createEmptyBoard(size);
  for (const [color, points] of [['black', position.setup.black], ['white', position.setup.white]] as const) {
    for (const value of points) {
      const point = fromSgfPoint(value, size);
      if (!point || board[point.y]![point.x]) return null;
      board[point.y]![point.x] = color;
    }
  }

  const moves: Move[] = [];
  for (const token of position.moves) {
    const move = decodePracticeMove(token, size);
    if (!move) return null;
    moves.push(move);
  }

  const boards: BoardState[] = [board];
  const keyed = rulesOf(position.rules).ko !== 'simple';
  const keys = new Set<string>();
  const firstToMove = moves[0]?.player ?? position.toPlay;
  if (keyed) keys.add(situationalKey(board, firstToMove));
  const suicideLegal = isSuicideLegal(position.rules);
  for (const move of moves) {
    if (move.x >= 0) {
      if (board[move.y]![move.x]) return null;
      const next = board.map((row) => [...row]);
      next[move.y]![move.x] = move.player;
      const captured = applyCapturesInPlace(next, move.x, move.y, move.player);
      if (captured.length === 0 && getLiberties(next, move.x, move.y).liberties === 0) {
        if (!suicideLegal) return null;
        applySelfCaptureInPlace(next, move.x, move.y);
      }
      board = next;
    }
    boards.push(board);
    if (keyed) keys.add(situationalKey(board, getOpponent(move.player)));
  }

  const last = moves[moves.length - 1];
  return {
    board,
    previousBoard: moves.length >= 1 ? boards[boards.length - 2] : undefined,
    previousPreviousBoard: moves.length >= 2 ? boards[boards.length - 3] : undefined,
    currentPlayer: position.toPlay,
    moveHistory: moves,
    setup: { board: boards[0]!, turn: 0 },
    territoryBalance: rulesOf(position.rules).scoring === 'area' ? 0 :
      stoneBalance(boards[0]!) + moves.reduce((sum, m) => sum + (m.x < 0 ? 0 : m.player === 'black' ? 1 : -1), 0),
    repetitionHistory: keyed ? [...keys].sort() : undefined,
    komi: position.engineKomi,
    rules: position.rules,
    lastMove: last && last.x >= 0 ? { x: last.x, y: last.y } : null,
  };
}

function encodeNodePosition(node: GameNode, rootNode: GameNode, rules: GameRules): PracticeCardPosition {
  const state = node.gameState;
  const rootBoard = rootNode.gameState.board;
  const base = {
    boardSize: state.board.length,
    toPlay: state.currentPlayer,
    rules,
    komi: state.komi,
    engineKomi: komiWithHandicapBonus(rootBoard, rules, state.komi),
  };
  const fromRoot: PracticeCardPosition = {
    ...base,
    setup: stonesOf(rootBoard),
    moves: moveHistoryToArray(state.moveHistory).map(encodePracticeMove),
  };
  // The move list is the better record -- it keeps the ko state and the recent
  // moves the engine reads -- but only when it really leads here. A setup edit
  // partway through the game changes stones the moves know nothing about.
  const replayed = replayPracticePosition(fromRoot);
  if (replayed && boardsEqual(replayed.board, state.board)) return fromRoot;
  return { ...base, setup: stonesOf(state.board), moves: [] };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const withOrder = (candidates: readonly PracticeCardCandidate[]): DrillGradeCandidate[] =>
  candidates.map((candidate, order) => ({ ...candidate, order }));

const createCardId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `card_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};

/**
 * A card for the position at `node`, graded against its analysis. Null when
 * there is nothing to grade with: no analysis, or an engine whose move is a
 * pass, which no board answer can match.
 */
export function buildPracticeCard(args: {
  node: GameNode;
  rootNode: GameNode;
  rules: GameRules;
  origin: PracticeCardOrigin;
  /** The move that was played instead, and what it cost; drills always have one. */
  played?: PracticeCardCandidate | null;
  now: number;
  id?: string;
}): PracticeCard | null {
  const { node, rootNode, rules, origin, now } = args;
  const analysis = node.analysis;
  if (!analysis?.moves?.length) return null;
  const sorted = [...analysis.moves].sort((a, b) => a.order - b.order);
  const best = sorted[0];
  if (!best || best.x < 0 || best.y < 0) return null;
  const bestScoreLead = drillReferenceScoreLead(analysis);
  if (bestScoreLead === null) return null;

  const candidates: PracticeCardCandidate[] = sorted
    .filter((move) => move.x >= 0 && move.y >= 0 && finite(move.relativePointsLost ?? move.pointsLost))
    .slice(0, MAX_CARD_CANDIDATES)
    .map((move) => ({ x: move.x, y: move.y, pointsLost: move.relativePointsLost ?? move.pointsLost }));
  if (candidates[0]?.x !== best.x || candidates[0]?.y !== best.y) {
    candidates.unshift({ x: best.x, y: best.y, pointsLost: finite(best.pointsLost) ? best.pointsLost : 0 });
  }
  const played = args.played && args.played.x >= 0 && args.played.y >= 0 && finite(args.played.pointsLost)
    ? { x: args.played.x, y: args.played.y, pointsLost: args.played.pointsLost }
    : null;
  // The same grader the drill and the practice session use decides what is
  // accepted, so an answer stored here is one either would call solved.
  const moves = withOrder(candidates);
  const answers = candidates.filter((candidate) => {
    const graded = classifyDrillGuess({ moves, guess: candidate, playedPointsLost: played?.pointsLost ?? null, played });
    return graded?.kind === 'best' || graded?.kind === 'good';
  });

  const position = encodeNodePosition(node, rootNode, rules);
  const props = rootNode.properties ?? {};
  const size = position.boardSize;
  return {
    id: args.id ?? createCardId(),
    positionKey: makePracticePositionKey({ position, board: node.gameState.board, toPlay: position.toPlay, rules, komi: position.komi }),
    position,
    answers,
    candidates,
    bestScoreLead,
    line: (best.pv ?? []).slice(0, MAX_CARD_LINE),
    played,
    source: {
      title: formatGameInfoTitle(props),
      date: readRootInfoValue(props, 'DT') || null,
      moveNumber: node.gameState.moveHistory.length + 1,
    },
    origin,
    tags: [origin, `${size}x${size}`, position.toPlay],
    createdAt: now,
    updatedAt: now,
    schedule: createPracticeSchedule(now),
  };
}

export interface PracticeVerdict {
  kind: DrillVerdictKind;
  guessLabel: string;
  bestLabel: string;
  guessPointsLost: number | null;
  /** Null for a remembered position, which has no move played to compare with. */
  playedPointsLost: number | null;
  source: DrillVerdictSource;
}

function practiceCardGradeMoves(card: PracticeCard): DrillGradeCandidate[] {
  return withOrder(card.candidates.length ? card.candidates : card.answers);
}

/**
 * Grades a guess on a card, the way the drill grades one on a game: accepted
 * answers are solved, listed candidates are graded by what they lost, and
 * anything else needs a search (`evaluation`, injected) or is reported as not
 * considered.
 */
export function gradePracticeGuess(
  card: PracticeCard,
  guess: { x: number; y: number },
  evaluation?: DrillGuessEvaluation | null
): PracticeVerdict | null {
  const moves = practiceCardGradeMoves(card);
  const best = card.answers[0] ?? card.candidates[0];
  if (!best) return null;
  const size = card.position.boardSize;
  const labels = { guessLabel: formatBoardMoveLabel(guess, size), bestLabel: formatBoardMoveLabel(best, size) };
  const playedPointsLost = card.played?.pointsLost ?? null;
  const isPlayed = !!card.played && card.played.x === guess.x && card.played.y === guess.y;
  const acceptedIndex = isPlayed ? -1 : card.answers.findIndex((answer) => answer.x === guess.x && answer.y === guess.y);
  if (acceptedIndex === 0) {
    return { kind: 'best', ...labels, guessPointsLost: 0, playedPointsLost, source: 'analysis' };
  }
  if (acceptedIndex > 0) {
    return { kind: 'good', ...labels, guessPointsLost: card.answers[acceptedIndex]!.pointsLost, playedPointsLost, source: 'analysis' };
  }
  const graded = classifyDrillGuess({ moves, guess, playedPointsLost, played: card.played, evaluation });
  if (!graded) return null;
  return { kind: graded.kind, ...labels, guessPointsLost: graded.guessPointsLost, playedPointsLost, source: graded.source };
}

/** True when a guess on this card needs a search to be graded at all. */
export function practiceGuessNeedsEvaluation(card: PracticeCard, guess: { x: number; y: number }): boolean {
  if (card.answers.some((answer) => answer.x === guess.x && answer.y === guess.y)) return false;
  return drillGuessNeedsEvaluation(practiceCardGradeMoves(card), guess, card.played);
}

export function practiceVerdictText(verdict: PracticeVerdict, locale: AppLocaleId = 'en'): string {
  // `drillVerdictText` reads the played figure only for "better", which needs
  // a played move to exist.
  return drillVerdictText({ ...verdict, playedPointsLost: verdict.playedPointsLost ?? 0 }, locale);
}

export function isPracticeSolved(kind: DrillVerdictKind): boolean {
  return kind === 'best' || kind === 'good';
}

/** The outcome a verdict suggests; the player may still choose the other. */
export function suggestedPracticeOutcome(verdict: PracticeVerdict | null): PracticeOutcome {
  return verdict && isPracticeSolved(verdict.kind) ? 'good' : 'again';
}

// ---------------------------------------------------------------------------
// Import and export
// ---------------------------------------------------------------------------

interface PracticeCardsFile {
  format: typeof PRACTICE_CARDS_FORMAT;
  version: typeof PRACTICE_CARDS_VERSION;
  exportedAt: string;
  cards: PracticeCard[];
}

export function serializePracticeCards(cards: readonly PracticeCard[], now: number = Date.now()): string {
  const file: PracticeCardsFile = {
    format: PRACTICE_CARDS_FORMAT,
    version: PRACTICE_CARDS_VERSION,
    exportedAt: new Date(now).toISOString(),
    cards: [...cards],
  };
  return JSON.stringify(file, null, 2);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const boundedString = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value : null;

const nonNegativeInt = (value: unknown): number | null =>
  finite(value) && Number.isInteger(value) && value >= 0 ? value : null;

const readPoint = (value: unknown, size: number): PracticeCardCandidate | null => {
  if (!isRecord(value)) return null;
  const { x, y, pointsLost } = value;
  if (!finite(x) || !finite(y) || !finite(pointsLost)) return null;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= size || y >= size) return null;
  return { x, y, pointsLost };
};

const readPoints = (value: unknown, size: number, max: number): PracticeCardCandidate[] | null => {
  if (!Array.isArray(value) || value.length > max) return null;
  const points: PracticeCardCandidate[] = [];
  for (const item of value) {
    const point = readPoint(item, size);
    if (!point) return null;
    points.push(point);
  }
  return points;
};

const readStringList = (value: unknown, maxItems: number, maxLength: number): string[] | null => {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  return value.every((item) => typeof item === 'string' && item.length <= maxLength) ? [...value] as string[] : null;
};

function readSchedule(value: unknown, fallbackNow: number): PracticeSchedule | null {
  if (value === undefined) return createPracticeSchedule(fallbackNow);
  if (!isRecord(value)) return null;
  const box = nonNegativeInt(value.box);
  const reviews = nonNegativeInt(value.reviews);
  const lapses = nonNegativeInt(value.lapses);
  if (box === null || box > LEITNER_TOP_BOX || reviews === null || lapses === null || !finite(value.dueAt)) return null;
  const lastReviewedAt = value.lastReviewedAt === null || value.lastReviewedAt === undefined
    ? null
    : finite(value.lastReviewedAt) ? value.lastReviewedAt : undefined;
  if (lastReviewedAt === undefined) return null;
  const lastOutcome = value.lastOutcome === 'again' || value.lastOutcome === 'good' ? value.lastOutcome : null;
  return { box, dueAt: value.dueAt, reviews, lapses, lastReviewedAt, lastOutcome };
}

/**
 * A card from storage or from a file, checked field by field. A card file is
 * something anyone may have edited, and a card that cannot replay or grade
 * would fail in the middle of a session rather than here; so anything that
 * does not hold together is refused whole, and the position key is recomputed
 * rather than trusted.
 */
export function normalizePracticeCard(raw: unknown, now: number = Date.now()): PracticeCard | null {
  if (!isRecord(raw)) return null;
  const id = boundedString(raw.id, 128);
  if (!id) return null;

  const rawPosition = raw.position;
  if (!isRecord(rawPosition) || !isRecord(rawPosition.setup)) return null;
  const boardSize = rawPosition.boardSize;
  if (!finite(boardSize) || !isBoardSize(boardSize)) return null;
  const black = readStringList(rawPosition.setup.black, boardSize * boardSize, 2);
  const white = readStringList(rawPosition.setup.white, boardSize * boardSize, 2);
  const moves = readStringList(rawPosition.moves, 2000, 6);
  const toPlay = rawPosition.toPlay === 'black' || rawPosition.toPlay === 'white' ? rawPosition.toPlay : null;
  const rules = isGameRules(rawPosition.rules) ? rawPosition.rules : null;
  if (!black || !white || !moves || !toPlay || !rules || !finite(rawPosition.komi)) return null;
  const position: PracticeCardPosition = {
    boardSize,
    setup: { black, white },
    moves,
    toPlay,
    rules,
    komi: rawPosition.komi,
    engineKomi: finite(rawPosition.engineKomi) ? rawPosition.engineKomi : rawPosition.komi,
  };
  const replayed = replayPracticePosition(position);
  if (!replayed) return null;

  const answers = readPoints(raw.answers, boardSize, MAX_CARD_CANDIDATES);
  if (!answers || answers.length === 0) return null;
  const candidates = raw.candidates === undefined ? answers : readPoints(raw.candidates, boardSize, MAX_CARD_CANDIDATES + 1);
  if (!candidates) return null;
  // Every answer has to be an empty point, or the card asks for the impossible.
  if (answers.some((answer) => replayed.board[answer.y]![answer.x])) return null;
  if (!finite(raw.bestScoreLead)) return null;
  const line = readStringList(raw.line ?? [], MAX_CARD_LINE * 4, 8);
  if (!line) return null;
  const played = raw.played === null || raw.played === undefined ? null : readPoint(raw.played, boardSize);
  if (raw.played && !played) return null;

  const rawSource = isRecord(raw.source) ? raw.source : {};
  const title = boundedString(rawSource.title, 300) ?? 'Untitled game';
  const date = boundedString(rawSource.date, 100);
  const moveNumber = nonNegativeInt(rawSource.moveNumber) ?? position.moves.length + 1;
  const gameId = boundedString(rawSource.gameId, 128);
  const origin: PracticeCardOrigin = raw.origin === 'drill' || raw.origin === 'own-game' ? raw.origin : 'remembered';
  const tags = readStringList(raw.tags ?? [], 32, 48) ?? [];
  const createdAt = finite(raw.createdAt) ? raw.createdAt : now;
  const updatedAt = finite(raw.updatedAt) ? raw.updatedAt : createdAt;
  const schedule = readSchedule(raw.schedule, createdAt);
  if (!schedule) return null;

  return {
    id,
    ...lessonFields(raw),
    positionKey: makePracticePositionKey({ position, board: replayed.board, toPlay, rules, komi: position.komi }),
    position,
    answers,
    candidates,
    bestScoreLead: raw.bestScoreLead,
    line,
    played,
    source: { title, date: date || null, moveNumber, ...(gameId ? { gameId } : {}) },
    origin,
    tags,
    createdAt,
    updatedAt,
    schedule,
  };
}

/** Reads a card file: this app's export, or a bare array of cards. */
export function parsePracticeCardsFile(
  text: string,
  now: number = Date.now(),
  locale: AppLocaleId = 'en'
): { cards: PracticeCard[]; skipped: number } {
  const parsed = JSON.parse(text) as unknown;
  let rawCards: unknown[];
  if (Array.isArray(parsed)) rawCards = parsed;
  else if (isRecord(parsed) && parsed.format === PRACTICE_CARDS_FORMAT && Array.isArray(parsed.cards)) rawCards = parsed.cards;
  else throw new Error(translate(locale, 'practice.file.notCards'));
  if (isRecord(parsed) && finite(parsed.version) && parsed.version > PRACTICE_CARDS_VERSION) {
    throw new Error(translate(locale, 'practice.file.newerVersion'));
  }
  const cards: PracticeCard[] = [];
  let skipped = 0;
  for (const raw of rawCards) {
    const card = normalizePracticeCard(raw, now);
    if (card) cards.push(card);
    else skipped++;
  }
  return { cards, skipped };
}

/**
 * Brings cards from a file into a collection without losing either side's
 * progress: a card both hold keeps the more recently changed copy, and a card
 * for a position already practised under another id is left out rather than
 * asked twice.
 */
export function mergePracticeCards(
  existing: readonly PracticeCard[],
  incoming: readonly PracticeCard[]
): { cards: PracticeCard[]; added: number; updated: number; unchanged: number } {
  const byId = new Map(existing.map((card) => [card.id, card]));
  const idByPosition = new Map(existing.map((card) => [card.positionKey, card.id]));
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  for (const card of incoming) {
    const current = byId.get(card.id);
    if (current) {
      if (card.updatedAt > current.updatedAt) {
        byId.set(card.id, card);
        updated++;
      } else {
        unchanged++;
      }
      continue;
    }
    if (idByPosition.has(card.positionKey)) {
      unchanged++;
      continue;
    }
    byId.set(card.id, card);
    idByPosition.set(card.positionKey, card.id);
    added++;
  }
  return { cards: [...byId.values()], added, updated, unchanged };
}
