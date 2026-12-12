import { normalizeTuning } from './tuning';
import type { BoardSize, BoardState, GameRules, Move, Player, RegionOfInterest } from '../../types';
import type { KataGoAnalysisPayload } from './types';
import { formatGtpMove, parseGtpMove } from '../../lib/gtp';
import { applyCapturesInPlace, applySelfCaptureInPlace, boardsEqual, getLiberties } from '../../utils/gameLogic';
import { isGameRules, isAreaScoring } from '../../utils/goRules';
import { ENGINE_MAX_TIME_MS, ENGINE_MAX_VISITS } from './limits';
import { moveHistoryToArray, type MoveHistory } from '../../utils/moveHistory';

/**
 * Translation between the app's analysis requests and KataGo's JSON analysis
 * engine (docs/Analysis_Engine.md in the KataGo repository), for running the
 * native binary through scripts/katago-bridge.mjs.
 *
 * Everything here is pure so the two directions can be pinned by tests against
 * responses recorded from a real KataGo.
 */

/** KataGo's reportAnalysisWinratesAs: whose point of view its numbers are in. */
export type KataGoPerspective = 'BLACK' | 'WHITE' | 'SIDETOMOVE';
type KataGoColor = 'B' | 'W';
type KataGoPlacement = [KataGoColor, string];
type KataGoMoveRestriction = { player: KataGoColor; moves: string[]; untilDepth: number };

export interface KataGoAnalysisQuery {
  id: string;
  initialStones: KataGoPlacement[];
  moves: KataGoPlacement[];
  initialPlayer: KataGoColor;
  rules: GameRules;
  whiteHandicapBonus: '0';
  komi: number;
  boardXSize: number;
  boardYSize: number;
  maxVisits: number;
  analysisPVLen?: number;
  includeOwnership?: boolean;
  includeOwnershipStdev?: boolean;
  includeMovesOwnership?: boolean;
  includeNoResultValue?: boolean;
  includeMovesOwnershipStdev?: boolean;
  firstReportDuringSearchAfter?: number;
  rootFpuReductionMax?: number;
  analyzeTurns?: number[];
  priorities?: number[];
  focusMoves?: string[];
  focusWeights?: number[];
  focusProb?: number;
  includePolicy?: boolean;
  includePVVisits?: boolean;
  reportDuringSearchEvery?: number;
  priority?: number;
  rootPolicyTemperature?: number;
  avoidMoves?: KataGoMoveRestriction[];
  allowMoves?: KataGoMoveRestriction[];
  overrideSettings: Record<string, string | number | boolean>;
}

interface KataGoMoveInfo {
  move: string;
  visits?: number;
  edgeVisits?: number;
  winrate?: number;
  scoreLead?: number;
  scoreMean?: number;
  scoreSelfplay?: number;
  scoreStdev?: number;
  prior?: number;
  humanPrior?: number;
  utility?: number;
  lcb?: number;
  utilityLcb?: number;
  weight?: number;
  edgeWeight?: number;
  order?: number;
  playSelectionValue?: number;
  isSymmetryOf?: string;
  noResultValue?: number;
  pv?: string[];
  pvVisits?: number[];
  pvEdgeVisits?: number[];
  ownershipStdev?: number[];
  ownership?: number[];
}

interface KataGoRootInfo {
  thisHash?: string;
  symHash?: string;
  weight?: number;
  humanWinrate?: number;
  humanScoreMean?: number;
  humanScoreStdev?: number;
  humanStWrError?: number;
  humanStScoreError?: number;
  currentPlayer?: string;
  winrate?: number;
  scoreLead?: number;
  scoreSelfplay?: number;
  scoreStdev?: number;
  utility?: number;
  visits?: number;
  rawWinrate?: number;
  rawLead?: number;
  rawScoreSelfplay?: number;
  rawScoreSelfplayStdev?: number;
  rawNoResultProb?: number;
  rawStWrError?: number;
  rawStScoreError?: number;
  rawVarTimeLeft?: number;
}

export interface KataGoAnalysisResponse {
  id: string;
  isDuringSearch?: boolean;
  turnNumber?: number;
  noResults?: boolean;
  moveInfos?: KataGoMoveInfo[];
  rootInfo?: KataGoRootInfo;
  ownership?: number[];
  ownershipStdev?: number[];
  policy?: number[];
  humanPolicy?: number[];
}

/** A position as the app hands it to an engine. */
export interface KataGoPositionInput {
  board: BoardState;
  previousBoard?: BoardState;
  previousPreviousBoard?: BoardState;
  currentPlayer: Player;
  /** Every move from the root of the game to this position. */
  moveHistory: MoveHistory;
  setup?: import('../../utils/positionHistory').EngineSetup;
  territoryBalance?: number;
  komi: number;
}

/** The subset of the app's analyze request that KataGo's analysis engine can honor. */
export interface KataGoAnalyzeInput extends KataGoPositionInput {
  analysisGroup?: 'interactive' | 'background';
  rules?: GameRules;
  regionOfInterest?: RegionOfInterest | null;
  topK?: number;
  analysisPvLen?: number;
  includeMovesOwnership?: boolean;
  tuning?: import('./tuning').SearchTuning;
  antiMirror?: boolean;
  focus?: import('./tuning').SearchFocus;
  wideRootNoise?: number;
  playoutDoublingAdvantage?: number;
  playoutDoublingAdvantagePla?: Player;
  conservativePass?: boolean;
  visits?: number;
  maxTimeMs?: number;
  reportDuringSearchEveryMs?: number;
  firstReportDuringSearchAfterMs?: number;
  rootFpuReductionMax?: number;
  ownershipMode?: 'none' | 'root' | 'tree';
  humanModelUrl?: string;
  humanSlProfile?: string;
  humanSlRootExploreProb?: number;
  rootPolicyTemperature?: number;
  fillDameBeforePass?: boolean;
  avoidMoves?: Array<{ x: number; y: number; player?: Player; untilDepth?: number }>;
  allowMoves?: Array<{ moves: Array<{ x: number; y: number }>; player?: Player; untilDepth?: number }>;
  ignorePreRootHistory?: boolean;
}

export type KataGoEvalResult = {
  rootWinRate: number;
  rootScoreLead: number;
  rootScoreSelfplay: number;
  rootScoreStdev: number;
};

const colorOf = (player: Player): KataGoColor => (player === 'black' ? 'B' : 'W');
const playerOf = (color: KataGoColor): Player => (color === 'B' ? 'black' : 'white');
const opponentOf = (player: Player): Player => (player === 'black' ? 'white' : 'black');
const isPass = (move: { x: number; y: number }): boolean => move.x < 0 || move.y < 0;
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const finite = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const cloneBoard = (board: BoardState): BoardState => board.map((row) => [...row]);

const stonesOf = (board: BoardState): KataGoPlacement[] => {
  const size = board.length;
  const stones: KataGoPlacement[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < board[y]!.length; x++) {
      const stone = board[y]?.[x];
      if (stone) stones.push([colorOf(stone), formatGtpMove(x, y, size)]);
    }
  }
  return stones;
};

const placementOf = (move: Move, size: number): KataGoPlacement => [colorOf(move.player), formatGtpMove(move.x, move.y, size)];

/** Play `move` on `board`; false where it could not have been played. */
const playInPlace = (board: BoardState, move: Move): boolean => {
  if (isPass(move)) return true;
  const size = board.length;
  if (move.x >= board[0]!.length || move.y >= size || board[move.y]![move.x] !== null) return false;
  board[move.y]![move.x] = move.player;
  applyCapturesInPlace(board, move.x, move.y, move.player);
  // Only rulesets that allow suicide let the app record one, so lifting the
  // group here can only reproduce what the app already did.
  if (getLiberties(board, move.x, move.y).liberties === 0) applySelfCaptureInPlace(board, move.x, move.y);
  return true;
};

const playOn = (board: BoardState, move: Move): BoardState | null => {
  const next = cloneBoard(board);
  return playInPlace(next, move) ? next : null;
};

/**
 * The stones that must have been on the board before the first move: the ones
 * standing on points no move was ever played at. That is the handicap or the
 * set-up position whenever those stones survived, which the replay then checks.
 */
const inferredSetup = (board: BoardState, moves: Move[]): BoardState => {
  const setup = cloneBoard(board);
  for (const move of moves) {
    if (!isPass(move) && setup[move.y]?.[move.x] !== undefined) setup[move.y]![move.x] = null;
  }
  return setup;
};

interface KataGoGameSetup {
  initialStones: KataGoPlacement[];
  moves: KataGoPlacement[];
  initialPlayer: KataGoColor;
}

/**
 * Describe the position as KataGo's `initialStones` plus `moves`.
 *
 * KataGo wants the real move history where it is known: the simple-ko ban comes
 * from the last move, and superko from every earlier position. The app sends the
 * setup, the two preceding boards and the moves since the root. Older inputs
 * can omit setup, and a node edited mid-game may have a history that no longer
 * replays to it. So each candidate history is replayed here, and the first one
 * that reproduces both the board before the last move and the board itself wins:
 *
 * 1. from the most recent setup, inferring surviving stones on legacy inputs;
 * 2. the last two moves, from the board before them;
 * 3. the last move, from the board before it;
 * 4. the bare position with nobody's move to remember, which is also right for
 *    the root and for a node whose stones were edited (the app keeps no ko there).
 *
 * The analysis engine ignores pre-root history for the network by default, so
 * the shorter histories only cost superko cycles longer than two moves.
 */
export function reconstructKataGoGame(position: KataGoPositionInput): KataGoGameSetup {
  const { board, previousBoard, previousPreviousBoard, currentPlayer } = position;
  const moveHistory = moveHistoryToArray(position.moveHistory).slice(position.setup?.turn ?? 0);
  const size = board.length;
  const bare: KataGoGameSetup = { initialStones: stonesOf(board), moves: [], initialPlayer: colorOf(currentPlayer) };
  const last = moveHistory[moveHistory.length - 1];
  // KataGo always puts the opponent of the last mover on move; when the app has
  // someone else to play, the position has to stand on its own.
  if (!last || !previousBoard || opponentOf(last.player) !== currentPlayer) return bare;

  const fromStart = (() => {
    const current = position.setup ? cloneBoard(position.setup.board) : inferredSetup(board, moveHistory);
    const initialStones = stonesOf(current);
    for (let i = 0; i < moveHistory.length - 1; i++) {
      if (!playInPlace(current, moveHistory[i]!)) return null;
    }
    if (!boardsEqual(current, previousBoard)) return null;
    if (!playInPlace(current, last) || !boardsEqual(current, board)) return null;
    return {
      initialStones,
      moves: moveHistory.map((move) => placementOf(move, size)),
      initialPlayer: colorOf(moveHistory[0]!.player),
    };
  })();
  if (fromStart) return fromStart;

  const secondLast = moveHistory[moveHistory.length - 2];
  if (secondLast && previousPreviousBoard) {
    const middle = playOn(previousPreviousBoard, secondLast);
    const end = middle ? playOn(middle, last) : null;
    if (middle && end && boardsEqual(middle, previousBoard) && boardsEqual(end, board)) {
      return {
        initialStones: stonesOf(previousPreviousBoard),
        moves: [placementOf(secondLast, size), placementOf(last, size)],
        initialPlayer: colorOf(secondLast.player),
      };
    }
  }

  const end = playOn(previousBoard, last);
  if (end && boardsEqual(end, board)) {
    return { initialStones: stonesOf(previousBoard), moves: [placementOf(last, size)], initialPlayer: colorOf(last.player) };
  }
  return bare;
}

/** KataGo only takes integer or half-integer komi. */
function kataGoKomi(komi: number): number {
  if (!Number.isInteger(komi * 2) || Math.abs(komi) > 400) {
    throw new Error('Local KataGo needs whole or half-point komi between −400 and 400.');
  }
  return komi;
}

const normalizedRegion = (roi: RegionOfInterest | null | undefined, size: number): RegionOfInterest | null => {
  if (!roi) return null;
  const xMin = clamp(Math.min(roi.xMin, roi.xMax), 0, size - 1);
  const xMax = clamp(Math.max(roi.xMin, roi.xMax), 0, size - 1);
  const yMin = clamp(Math.min(roi.yMin, roi.yMax), 0, size - 1);
  const yMax = clamp(Math.max(roi.yMin, roi.yMax), 0, size - 1);
  // The browser engine ignores a single point and the whole board, so this does too.
  if (xMin === xMax && yMin === yMax) return null;
  if (xMin === 0 && yMin === 0 && xMax === size - 1 && yMax === size - 1) return null;
  return { xMin, xMax, yMin, yMax };
};

const depthOf = (untilDepth: number | undefined): number => clamp(Math.floor(finite(untilDepth, 1)), 1, 1000);

/**
 * avoidMoves, allowMoves and the region of interest in KataGo's shape.
 *
 * KataGo has no region of interest of its own; KaTrain sends it as an allowMoves
 * entry for the player to move at the root, which is what the browser engine's
 * root mask does too. KataGo takes at most one allowMoves entry per player, so
 * entries for the same player are intersected.
 */
export function kataGoMoveRestrictions(input: Pick<KataGoAnalyzeInput, 'avoidMoves' | 'allowMoves' | 'regionOfInterest' | 'currentPlayer'> & { boardSize: number }): {
  avoidMoves?: KataGoMoveRestriction[];
  allowMoves?: KataGoMoveRestriction[];
} {
  const size = input.boardSize;
  const onBoard = (move: { x: number; y: number }) => isPass(move) || (move.x < size && move.y < size);
  // KataGo rejects a query containing both kinds of restriction. Expand
  // overlapping masks into per-vertex exclusions with independent depths.
  const allowed: KataGoMoveRestriction[] = [];
  for (const allow of input.allowMoves ?? []) {
    const moves = allow.moves.filter(onBoard).map((move) => formatGtpMove(move.x, move.y, size));
    if (moves.length) allowed.push({ player: colorOf(allow.player ?? input.currentPlayer), moves, untilDepth: depthOf(allow.untilDepth) });
  }
  const roi = normalizedRegion(input.regionOfInterest, size);
  if (roi) {
    const moves = ['pass'];
    for (let y = roi.yMin; y <= roi.yMax; y++) {
      for (let x = roi.xMin; x <= roi.xMax; x++) moves.push(formatGtpMove(x, y, size));
    }
    allowed.push({ player: colorOf(input.currentPlayer), moves, untilDepth: 1 });
  }
  if (!input.avoidMoves?.length && allowed.length && new Set(allowed.map((a) => a.player)).size === allowed.length) {
    return { allowMoves: allowed };
  }

  const avoidMoves: KataGoMoveRestriction[] = [];
  for (const player of ['B', 'W'] as const) {
    const depths = new Map<string, number>();
    const ban = (vertex: string, depth: number) => depths.set(vertex, Math.max(depths.get(vertex) ?? 0, depth));
    for (const move of input.avoidMoves ?? []) {
      if (onBoard(move) && colorOf(move.player ?? input.currentPlayer) === player) {
        ban(formatGtpMove(move.x, move.y, size), depthOf(move.untilDepth));
      }
    }
    for (const entry of allowed) {
      if (entry.player !== player) continue;
      const mask = new Set(entry.moves);
      for (let i = 0; i <= size * size; i++) {
        const vertex = i === size * size ? 'pass' : formatGtpMove(i % size, Math.floor(i / size), size);
        if (!mask.has(vertex)) ban(vertex, entry.untilDepth);
      }
    }
    if (depths.size === size * size + 1) throw new Error('Move restrictions exclude every point and pass.');
    const groups = new Map<number, string[]>();
    for (const [vertex, depth] of depths) {
      if (!groups.has(depth)) groups.set(depth, []);
      groups.get(depth)!.push(vertex);
    }
    for (const [untilDepth, moves] of groups) avoidMoves.push({ player, moves, untilDepth });
  }
  return avoidMoves.length ? { avoidMoves } : {};
}

const KATAGO_QUERY_PRIORITY = { interactive: 10, evaluate: 5, background: 0 } as const;

/** The fields every query shares: the position, the rules and the perspective. */
function baseQuery(id: string, position: KataGoPositionInput, rules: GameRules | undefined, conservativePass: boolean | undefined) {
  const size = position.board.length;
  const game = reconstructKataGoGame(position);
  const rule = isGameRules(rules) ? rules : 'japanese';
  // When an edit or a shortened replay drops old captures, compensate only
  // for the portion KataGo cannot reconstruct from initialStones + moves.
  let komi = position.komi;
  if (!isAreaScoring(rule) && position.territoryBalance !== undefined) {
    let represented = 0;
    for (const [color, vertex] of [...game.initialStones, ...game.moves]) {
      if (vertex !== 'pass') represented += color === 'B' ? 1 : -1;
    }
    komi += position.territoryBalance - represented;
  }
  return {
    id,
    ...game,
    rules: rule,
    // The app already folds the handicap compensation into the komi it sends
    // (komiWithHandicapBonus), so KataGo must not add its own on top.
    whiteHandicapBonus: '0' as const,
    komi: kataGoKomi(komi),
    boardXSize: position.board[0]!.length,
    boardYSize: size,
    overrideSettings: {
      // The bridge already starts KataGo this way; saying it per query keeps the
      // numbers right even behind a bridge that does not.
      reportAnalysisWinratesAs: 'BLACK',
      conservativePass: conservativePass !== false,
    } as Record<string, string | number | boolean>,
  };
}

export function buildKataGoAnalyzeQuery(
  input: KataGoAnalyzeInput,
  options: { id: string; humanModelAvailable: boolean; reportProgress: boolean },
): KataGoAnalysisQuery {
  const size = input.board.length;
  if (input.board[0]?.length !== size && (input.allowMoves || input.avoidMoves || input.regionOfInterest)) {
    throw new Error('Rectangular records support unrestricted analysis only.');
  }
  const query: KataGoAnalysisQuery = {
    ...baseQuery(options.id, input, input.rules, input.conservativePass),
    maxVisits: clamp(Math.floor(finite(input.visits, 256)), 1, ENGINE_MAX_VISITS),
    // KataGo wants at least one move after the first; the converter trims back.
    analysisPVLen: clamp(Math.floor(finite(input.analysisPvLen, 15)), 1, 60),
    includeNoResultValue: true,
    includePolicy: true,
    includePVVisits: true,
    priority: input.analysisGroup === 'interactive' ? KATAGO_QUERY_PRIORITY.interactive : KATAGO_QUERY_PRIORITY.background,
    ...kataGoMoveRestrictions({ ...input, boardSize: size }),
  };
  const ownershipMode = input.includeMovesOwnership ? 'tree' : input.ownershipMode ?? 'root';
  if (ownershipMode !== 'none') query.includeOwnership = true;
  if (ownershipMode === 'tree') query.includeOwnershipStdev = true;
  if (input.includeMovesOwnership) {
    query.includeMovesOwnership = true;
    query.includeMovesOwnershipStdev = true;
  }
  if (input.rootFpuReductionMax !== undefined) query.rootFpuReductionMax = clamp(finite(input.rootFpuReductionMax, 0.2), 0, 2);
  if (input.focus?.moves.length) {
    query.focusMoves = input.focus.moves.map((m) => formatGtpMove(m.x, m.y, size));
    query.focusWeights = input.focus.moves.map((m) => clamp(finite(m.weight, 1), 0.001, 1000));
    query.focusProb = clamp(finite(input.focus.probability, 0.5), 0, 0.99);
  }
  if (options.reportProgress && finite(input.reportDuringSearchEveryMs, 0) > 0) {
    query.firstReportDuringSearchAfter = clamp(finite(input.firstReportDuringSearchAfterMs, Math.min(100, input.reportDuringSearchEveryMs!)) / 1000, 0.001, 1_000_000);
    query.reportDuringSearchEvery = clamp(input.reportDuringSearchEveryMs! / 1000, 0.001, 1_000_000);
  }
  if (typeof input.rootPolicyTemperature === 'number' && Number.isFinite(input.rootPolicyTemperature)) {
    query.rootPolicyTemperature = clamp(input.rootPolicyTemperature, 0.01, 100);
  }

  const settings = query.overrideSettings;
  const tuning = normalizeTuning(input.tuning);
  if (tuning.rootFpuReductionMax !== undefined) query.rootFpuReductionMax = tuning.rootFpuReductionMax;
  for (const key of ['cpuctExploration', 'rootNumSymmetriesToSample', 'visitCapContempt', 'avoidRepeatedPatternUtility'] as const) {
    if (tuning[key] !== undefined) settings[key] = tuning[key];
  }
  if (input.antiMirror) settings.antiMirror = true;
  if (typeof input.maxTimeMs === 'number' && Number.isFinite(input.maxTimeMs)) {
    settings.maxTime = clamp(input.maxTimeMs, 25, ENGINE_MAX_TIME_MS) / 1000;
  }
  if (typeof input.wideRootNoise === 'number' && Number.isFinite(input.wideRootNoise)) {
    settings.wideRootNoise = clamp(input.wideRootNoise, 0, 5);
  }
  if (input.fillDameBeforePass !== undefined) settings.fillDameBeforePass = input.fillDameBeforePass !== false;
  // AI moves: KataGo's genmove reads the moves played; its analysis default does not.
  if (input.ignorePreRootHistory === false) settings.ignorePreRootHistory = false;
  const pda = clamp(finite(input.playoutDoublingAdvantage, 0), -3, 3);
  if (pda !== 0) {
    settings.playoutDoublingAdvantage = pda;
    settings.playoutDoublingAdvantagePla = input.playoutDoublingAdvantagePla === 'white' ? 'WHITE' : 'BLACK';
  }
  // KataGo refuses the whole query when a human profile is set without a human
  // net loaded, so the profile is only sent to a bridge that has one.
  if (options.humanModelAvailable && input.humanModelUrl && input.humanSlProfile) {
    settings.humanSLProfile = input.humanSlProfile;
    // Its human-play recipe: people react to the last few moves.
    settings.ignorePreRootHistory = false;
    const explore = clamp(finite(input.humanSlRootExploreProb, 0), 0, 1);
    if (explore > 0) settings.humanSLRootExploreProbWeightless = Math.min(explore, 1 - (tuning.humanSLRootExploreProbWeightful ?? 0));
    for (const [key, value] of Object.entries(tuning)) {
      // The app applies the final move blend once, after conversion.
      if (key.startsWith('humanSL') && key.includes('ExploreProb')) settings[key] = value;
    }
  }
  return query;
}

/**
 * One network evaluation without search, as a one-visit query. KataGo reports
 * the network's own numbers as rootInfo.raw*, which the converter prefers.
 */
export function buildKataGoEvalQuery(
  position: KataGoPositionInput,
  options: { id: string; rules?: GameRules; conservativePass?: boolean },
): KataGoAnalysisQuery {
  return {
    ...baseQuery(options.id, position, options.rules, options.conservativePass),
    maxVisits: 1,
    priority: KATAGO_QUERY_PRIORITY.evaluate,
  };
}

/** Whether KataGo's numbers are already Black's, given who it says is to move. */
function reportsForBlack(perspective: KataGoPerspective, sideToMove: Player): boolean {
  if (perspective === 'BLACK') return true;
  if (perspective === 'WHITE') return false;
  return sideToMove === 'black';
}

const sideToMoveOf = (response: KataGoAnalysisResponse, fallback: Player): Player => {
  const reported = response.rootInfo?.currentPlayer;
  return reported === 'B' || reported === 'W' ? playerOf(reported) : fallback;
};

const signedGrid = (values: unknown, length: number, sign: number): Float32Array => {
  const out = new Float32Array(length);
  if (!Array.isArray(values) || values.length !== length) return out;
  for (let i = 0; i < length; i++) out[i] = sign * finite(values[i], 0);
  return out;
};

const parseVertex = (vertex: string, size: number, width: number): { x: number; y: number } | null => {
  const parsed = parseGtpMove(vertex, size as BoardSize, width);
  if (!parsed) return null;
  return parsed.kind === 'pass' ? { x: -1, y: -1 } : { x: parsed.x, y: parsed.y };
};

/**
 * KataGo's analysis response as the app's analysis payload.
 *
 * The app keeps every number from Black's point of view: win rates are Black's,
 * score leads are positive when Black is ahead, ownership is +1 for Black. That
 * includes `lcb`, `utility` and `utilityLcb` -- with White to move, `lcb` is
 * White's lower bound written as a Black win rate, so it sits above `winRate`,
 * exactly as KataGo writes it under reportAnalysisWinratesAs = BLACK. KataGo's
 * own perspective is a config setting, so this flips whatever it is to Black's.
 *
 * pointsLost, relativePointsLost and winRateLost are the side to move's losses
 * and are computed here the way the browser engine computes them.
 */
export function convertKataGoAnalysis(
  response: KataGoAnalysisResponse,
  context: { boardSize: number; boardWidth?: number; currentPlayer: Player; perspective: KataGoPerspective; topK?: number; analysisPvLen?: number },
): KataGoAnalysisPayload {
  const size = context.boardSize;
  const width = context.boardWidth ?? size;
  const area = width * size;
  const sideToMove = sideToMoveOf(response, context.currentPlayer);
  const forBlack = reportsForBlack(context.perspective, sideToMove);
  const sign = forBlack ? 1 : -1;
  const winRate = (value: unknown, fallback = 0.5) => {
    const v = finite(value, forBlack ? fallback : 1 - fallback);
    return forBlack ? v : 1 - v;
  };
  const points = (value: unknown) => sign * finite(value, 0);

  const root = response.rootInfo ?? {};
  const rootWinRate = winRate(root.winrate);
  const rootScoreLead = points(root.scoreLead);
  const topK = clamp(Math.floor(finite(context.topK, 10)), 1, 50);
  const pvLength = 1 + clamp(Math.floor(finite(context.analysisPvLen, 15)), 0, 60);

  const sorted = [...(response.moveInfos ?? [])].sort((a, b) => finite(a.order, 0) - finite(b.order, 0));
  const parsedMoves: Array<{ info: KataGoMoveInfo; x: number; y: number }> = [];
  for (const info of sorted) {
    if (parsedMoves.length >= topK) break;
    const vertex = typeof info.move === 'string' ? parseVertex(info.move, size, width) : null;
    if (vertex) parsedMoves.push({ info, ...vertex });
  }

  const moverSign = context.currentPlayer === 'black' ? 1 : -1;
  const converted = parsedMoves.map(({ info, x, y }) => {
    const pv = Array.isArray(info.pv) ? info.pv.filter((m): m is string => typeof m === 'string').slice(0, pvLength) : [];
    const move: KataGoAnalysisPayload['moves'][number] = {
      x,
      y,
      winRate: winRate(info.winrate),
      winRateLost: 0,
      scoreLead: points(info.scoreLead ?? info.scoreMean),
      scoreSelfplay: points(info.scoreSelfplay),
      scoreStdev: finite(info.scoreStdev, 0),
      visits: finite(info.visits, 0),
      pointsLost: 0,
      relativePointsLost: 0,
      order: 0,
      prior: finite(info.prior, 0),
      pv,
    };
    if (typeof info.edgeVisits === 'number') move.edgeVisits = info.edgeVisits;
    if (typeof info.noResultValue === 'number') move.noResultValue = info.noResultValue;
    if (typeof info.weight === 'number') move.weight = info.weight;
    if (typeof info.edgeWeight === 'number') move.edgeWeight = info.edgeWeight;
    if (Array.isArray(info.pvVisits)) move.pvVisits = info.pvVisits.slice(0, pv.length);
    if (Array.isArray(info.pvEdgeVisits)) move.pvEdgeVisits = info.pvEdgeVisits.slice(0, pv.length);
    if (typeof info.lcb === 'number') move.lcb = winRate(info.lcb);
    if (typeof info.utilityLcb === 'number') move.utilityLcb = points(info.utilityLcb);
    if (typeof info.playSelectionValue === 'number') move.playSelectionValue = info.playSelectionValue;
    if (typeof info.utility === 'number') move.utility = points(info.utility);
    if (typeof info.humanPrior === 'number') move.humanPrior = info.humanPrior;
    if (info.isSymmetryOf) move.isSymmetryOf = parseVertex(info.isSymmetryOf, size, width) ?? undefined;
    if (Array.isArray(info.ownershipStdev)) move.ownershipStdev = signedGrid(info.ownershipStdev, area, 1);
    if (Array.isArray(info.ownership)) move.ownership = signedGrid(info.ownership, area, sign);
    return move;
  });

  const bestScoreLead = converted[0]?.scoreLead ?? rootScoreLead;
  converted.forEach((move, order) => {
    move.order = order;
    move.pointsLost = moverSign * (rootScoreLead - move.scoreLead);
    move.relativePointsLost = moverSign * (bestScoreLead - move.scoreLead);
    move.winRateLost = moverSign * (rootWinRate - move.winRate);
  });

  const policy = new Float32Array(area + 1);
  if (Array.isArray(response.policy) && response.policy.length === area + 1) {
    for (let i = 0; i <= area; i++) policy[i] = finite(response.policy[i], -1);
  }
  const payload: KataGoAnalysisPayload = {
    rootWinRate,
    rootScoreLead,
    rootScoreSelfplay: points(root.scoreSelfplay),
    rootScoreStdev: finite(root.scoreStdev, 0),
    rootVisits: finite(root.visits, 0),
    ownership: signedGrid(response.ownership, area, sign),
    // Spread, not direction: the same whoever's point of view it is.
    ownershipStdev: response.ownershipStdev?.length === area ? signedGrid(response.ownershipStdev, area, 1) : new Float32Array(0),
    policy,
    moves: converted,
  };
  payload.ownershipMode = response.ownership?.length === area ? 'tree' : 'none';
  if (root.thisHash) payload.thisHash = root.thisHash;
  if (root.symHash) payload.symHash = root.symHash;
  if (typeof root.weight === 'number') payload.rootWeight = root.weight;
  if (typeof root.utility === 'number') payload.rootUtility = points(root.utility);
  if (typeof root.humanWinrate === 'number') payload.humanWinRate = winRate(root.humanWinrate);
  if (typeof root.humanScoreMean === 'number') payload.humanScoreMean = points(root.humanScoreMean);
  if (typeof root.humanScoreStdev === 'number') payload.humanScoreStdev = root.humanScoreStdev;
  if (typeof root.humanStWrError === 'number') payload.humanStWrError = root.humanStWrError < 0 ? -1 : 2 * root.humanStWrError;
  if (typeof root.humanStScoreError === 'number') payload.humanStScoreError = root.humanStScoreError;
  if (typeof root.rawWinrate === 'number') payload.rawWinRate = winRate(root.rawWinrate);
  if (typeof root.rawLead === 'number') payload.rawScoreLead = points(root.rawLead);
  if (typeof root.rawScoreSelfplay === 'number') payload.rawScoreSelfplay = points(root.rawScoreSelfplay);
  if (typeof root.rawScoreSelfplayStdev === 'number') payload.rawScoreSelfplayStdev = root.rawScoreSelfplayStdev;
  if (typeof root.rawNoResultProb === 'number') payload.rawNoResultProb = root.rawNoResultProb;
  // KataGo halves the short-term winloss error to put it on the win-rate scale,
  // and writes -0.5 for a net that does not predict it. The browser engine keeps
  // the network's own scale and -1 for "not predicted", so match that.
  if (typeof root.rawStWrError === 'number') payload.rawStWrError = root.rawStWrError < 0 ? -1 : root.rawStWrError * 2;
  if (typeof root.rawStScoreError === 'number') payload.rawStScoreError = root.rawStScoreError;
  if (typeof root.rawVarTimeLeft === 'number') payload.rawVarTimeLeft = root.rawVarTimeLeft;
  if (Array.isArray(response.humanPolicy) && response.humanPolicy.length === area + 1) {
    payload.humanPolicy = Float32Array.from(response.humanPolicy, (value) => finite(value, -1));
  }
  return payload;
}

/** A one-visit query's answer as the app's evaluation: the network's raw numbers. */
export function convertKataGoEval(
  response: KataGoAnalysisResponse,
  context: { currentPlayer: Player; perspective: KataGoPerspective },
): KataGoEvalResult {
  const forBlack = reportsForBlack(context.perspective, sideToMoveOf(response, context.currentPlayer));
  const root = response.rootInfo ?? {};
  const winRate = finite(root.rawWinrate, finite(root.winrate, 0.5));
  const sign = forBlack ? 1 : -1;
  return {
    rootWinRate: forBlack ? winRate : 1 - winRate,
    rootScoreLead: sign * finite(root.rawLead, finite(root.scoreLead, 0)),
    rootScoreSelfplay: sign * finite(root.rawScoreSelfplay, finite(root.scoreSelfplay, 0)),
    rootScoreStdev: finite(root.rawScoreSelfplayStdev, finite(root.scoreStdev, 0)),
  };
}
