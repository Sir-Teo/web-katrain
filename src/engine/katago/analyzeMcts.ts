import { batchLatencyTrackerFor, treeBatchCap } from './adaptiveBatch';
import type { BoardState, FloatArray, GameRules, Move, Player, RegionOfInterest } from '../../types';
import { getAnimationNow } from '../../utils/animationFrame';
import { formatGtpMove } from '../../lib/gtp';
import type { KataGoModelV8Tf } from './modelV8';
import {
  expectedWhiteScoreValue,
  getScoreStdev,
  getSqrtBoardArea,
  whiteDScoreValueDScoreSmoothNoDrawAdjust,
} from './scoreValue';
import { ENGINE_MAX_TIME_MS, ENGINE_MAX_VISITS } from './limits';
import { interpolateEarly } from './chosenMove';
import {
  BLACK,
  WHITE,
  EMPTY,
  BOARD_AREA,
  BOARD_SIZE,
  PASS_MOVE,
  NEIGHBOR_COUNTS,
  NEIGHBOR_LIST,
  NEIGHBOR_STARTS,
  opponentOf,
  playMove,
  undoMove,
  computeAreaMapV7KataGoInto,
  computePassAliveAreaInto,
  isAdjacentToColor,
  isNonPassAliveSelfConnection,
  wouldBeCapture,
  computeIndependentLifeAreaInto,
  computeLibertyMap,
  computeLibertyMapInto,
  updateLibertyMapForSeeds,
  type SimPosition,
  type StoneColor,
  type UndoSnapshot,
} from './fastBoard';
import {
  GRAPH_SEARCH_REP_BOUND,
  computeStateHash,
  mixGraphHash,
  packHashKey,
  simpleRepetitionBoundGt,
} from './graphHash';
import type { RecentMove } from './featuresV7Fast';
import { inputBalance } from '../../utils/territoryBalance';
import { groupTaxPerRegion, isAreaScoring, isSuicideLegal, rulesOf } from '../../utils/goRules';
import { POLICY_OPTIMISM, ROOT_POLICY_OPTIMISM } from './searchParams';
import { activatedOwnership, clampRootSymmetrySamples, evaluateBatch, evaluateRootEval, type EvaluateBatchFn } from './evaluator';
import type { NnCache } from './nnCache';
import { NUM_SYMMETRIES, getSymPosMap } from './symmetry';

import { createSuperkoHistory, type SuperkoHistory } from './superkoHistory';

export type OwnershipMode = 'none' | 'root' | 'tree';

export { ROOT_EVAL_BUDGET_MS, rootSymmetrySamplesForBackend } from './evaluator';

/** A PV as reported for one root candidate, with the child visits it was built at. */
type PvCache = { visits: number; depth: number; moves: number[]; pvVisits: number[]; pvEdgeVisits: number[] };

/**
 * KataGo NodeStats::childWeight (cpp/search/searchnode.h): the share of a child's
 * weight that its parent's edge visits paid for.
 */
function edgeChildWeight(child: Node | null, edgeVisits: number): number {
  if (!child) return 0;
  const childVisits = child.visits;
  if (childVisits <= 0 || edgeVisits <= 0) return 0;
  if (edgeVisits >= childVisits) return child.weightSum;
  return (child.weightSum * edgeVisits) / childVisits;
}

/** KataGo NodeStats::childWeightSq. */
function edgeChildWeightSq(child: Node | null, edgeVisits: number): number {
  if (!child) return 0;
  const childVisits = child.visits;
  if (childVisits <= 0 || edgeVisits <= 0) return 0;
  if (edgeVisits >= childVisits) return child.weightSqSum;
  return (child.weightSqSum * edgeVisits) / childVisits;
}

type ExpandScratch = {
  moves: Int16Array;
  logits: Float32Array;
  priors: Float64Array;
  topMoves: Int16Array;
  topPriors: Float64Array;
  order: number[];
};

let expandScratch: ExpandScratch | null = null;
let expandScratchBoardArea = 0;
const getExpandScratch = (): ExpandScratch => {
  if (!expandScratch || expandScratchBoardArea !== BOARD_AREA) {
    expandScratch = {
      moves: new Int16Array(BOARD_AREA),
      logits: new Float32Array(BOARD_AREA),
      priors: new Float64Array(BOARD_AREA),
      topMoves: new Int16Array(BOARD_AREA),
      topPriors: new Float64Array(BOARD_AREA),
      order: [],
    };
    expandScratchBoardArea = BOARD_AREA;
  }
  return expandScratch;
};

/**
 * A search node, holding KataGo's NodeStats: weighted averages over this node's own
 * network evaluation and its children's stats, recomputed after every playout
 * (cpp/search/searchupdatehelpers.cpp recomputeNodeStats) rather than accumulated,
 * because the children are reweighted every time.
 */
class Node {
  rootFpuReductionMax?: number;
  readonly playerToMove: StoneColor;
  visits = 0;
  weightSum = 0;
  weightSqSum = 0;
  valueAvg = 0; // [-1,1] where +1 is black win
  noResultAvg = 0; // probability this subtree ends with no result at all
  scoreLeadAvg = 0; // black lead
  scoreMeanAvg = 0; // black score mean
  scoreMeanSqAvg = 0; // E[score^2], for the mixture stdev
  utilityAvg = 0; // from black perspective
  utilitySqAvg = 0; // from black perspective

  // This node's own network evaluation, which is one weighted term of the above.
  nnValue = 0;
  nnNoResult = 0;
  nnScoreLead = 0;
  nnScoreMean = 0;
  nnScoreMeanSq = 0;
  nnWeight = 1;
  nnUtility: number | null = null; // direct NN eval utility, from black perspective

  /** Set when the game is over here: the score is known, so no network eval is needed. */
  isTerminal = false;

  // Subtree value bias: the shared record of how much the search has historically
  // disagreed with the network about positions that look locally like this one.
  biasEntry: SubtreeBiasEntry | null = null;
  biasEpoch = -1;
  lastBiasDeltaSum = 0;
  lastBiasWeight = 0;
  ownership: Float32Array | null = null; // len 361, +1 black owns, -1 white owns
  inFlight = 0;
  pendingEval = false;

  /*
   * The candidate moves ("edges"), set when the node is expanded. They are typed
   * arrays rather than an object per move: a 19x19 node with every legal move as
   * a candidate used to hold some 360 edge objects, 28 KB, nearly all of them for
   * moves the search never tried.
   *
   * Order: by prior, best first (ties by move), then any forced moves, then the
   * pass.
   */
  /** Candidate moves, or null until the node is expanded. */
  moves: Int16Array | null = null;
  /** Each candidate's prior, parallel to `moves`. */
  priors: Float64Array | null = null;
  /**
   * Children by candidate index, created as playouts first reach them. Only as
   * long as the last candidate ever tried, so every candidate past its end is
   * known to have no child. Null until the first child.
   */
  children: Array<Node | null> | null = null;
  /**
   * KataGo's edge visits, parallel to `children`. They lag the child's own visit
   * count whenever a weightless playout evaluated the child without the parent
   * paying for it, and the parent only owns the share of the child's weight its
   * edge visits bought.
   */
  edgeVisits: number[] | null = null;

  constructor(playerToMove: StoneColor) {
    this.playerToMove = playerToMove;
  }
}

/** How many candidate moves an expanded node has; 0 before expansion. */
function candidateCount(node: Node): number {
  return node.moves ? node.moves.length : 0;
}

/** How many candidates, from the first, may have a child. Every later one has none. */
function triedCount(node: Node): number {
  return node.children ? node.children.length : 0;
}

function childAt(node: Node, index: number): Node | null {
  const children = node.children;
  return children !== null && index < children.length ? children[index]! : null;
}

function edgeVisitsAt(node: Node, index: number): number {
  const visits = node.edgeVisits;
  return visits !== null && index < visits.length ? visits[index]! : 0;
}

/** Attaches a child at a candidate index, growing the child arrays as needed. */
function setChild(node: Node, index: number, child: Node, edgeVisits = 0): void {
  let children = node.children;
  let visits = node.edgeVisits;
  if (children === null || visits === null) {
    children = [];
    visits = [];
    node.children = children;
    node.edgeVisits = visits;
  }
  while (children.length <= index) {
    children.push(null);
    visits.push(0);
  }
  children[index] = child;
  visits[index] = edgeVisits;
}

/** One more edge visit for the candidate at `index`, which has a child. */
function addEdgeVisit(node: Node, index: number): void {
  const visits = node.edgeVisits!;
  visits[index] = visits[index]! + 1;
}

function playerToColor(p: Player): StoneColor {
  return p === 'black' ? BLACK : WHITE;
}

function colorToPlayer(c: StoneColor): Player {
  return c === BLACK ? 'black' : 'white';
}

function boardStateToStones(board: BoardState): Uint8Array<ArrayBuffer> {
  const stones = new Uint8Array(BOARD_AREA);
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      const v = board[y]?.[x] ?? null;
      if (!v) continue;
      stones[y * BOARD_SIZE + x] = v === 'black' ? BLACK : WHITE;
    }
  }
  return stones;
}

function computeKoPointFromPrevious(args: { board: BoardState; previousBoard?: BoardState; moveHistory: Move[]; rules: GameRules }): number {
  const { previousBoard, moveHistory } = args;
  if (!previousBoard) return -1;
  const last = moveHistory.length > 0 ? moveHistory[moveHistory.length - 1] : null;
  if (!last || last.x < 0 || last.y < 0) return -1;

  const prevStones = boardStateToStones(previousBoard);
  const pos: SimPosition = { stones: prevStones, koPoint: -1 };
  const captureStack: number[] = [];
  playMove(pos, last.y * BOARD_SIZE + last.x, playerToColor(last.player), captureStack, isSuicideLegal(args.rules));
  return pos.koPoint;
}

function computeKoPointAfterMove(previousBoard: BoardState | undefined, move: Move | null, rules: GameRules): number {
  if (!previousBoard || !move || move.x < 0 || move.y < 0) return -1;
  const prevStones = boardStateToStones(previousBoard);
  const pos: SimPosition = { stones: prevStones, koPoint: -1 };
  const captureStack: number[] = [];
  playMove(pos, move.y * BOARD_SIZE + move.x, playerToColor(move.player), captureStack, isSuicideLegal(rules));
  return pos.koPoint;
}

function takeRecentMoves(
  rootMoves: RecentMove[],
  pathMoves: RecentMove[],
  max: number,
  out: RecentMove[] = []
): RecentMove[] {
  out.length = 0;
  const pushCopy = (src: RecentMove) => {
    const idx = out.length;
    let dst = out[idx];
    if (!dst) {
      dst = { move: src.move, player: src.player };
      out[idx] = dst;
    } else {
      dst.move = src.move;
      dst.player = src.player;
    }
    out.length = idx + 1;
  };
  for (let i = pathMoves.length - 1; i >= 0 && out.length < max; i--) pushCopy(pathMoves[i]!);
  for (let i = rootMoves.length - 1; i >= 0 && out.length < max; i--) pushCopy(rootMoves[i]!);
  out.reverse();
  return out;
}

function normalizeRegionOfInterest(roi?: RegionOfInterest | null): RegionOfInterest | null {
  if (!roi) return null;
  const xMin = Math.max(0, Math.min(BOARD_SIZE - 1, Math.min(roi.xMin, roi.xMax)));
  const xMax = Math.max(0, Math.min(BOARD_SIZE - 1, Math.max(roi.xMin, roi.xMax)));
  const yMin = Math.max(0, Math.min(BOARD_SIZE - 1, Math.min(roi.yMin, roi.yMax)));
  const yMax = Math.max(0, Math.min(BOARD_SIZE - 1, Math.max(roi.yMin, roi.yMax)));
  const isSinglePoint = xMin === xMax && yMin === yMax;
  const isWholeBoard = xMin === 0 && yMin === 0 && xMax === BOARD_SIZE - 1 && yMax === BOARD_SIZE - 1;
  if (isSinglePoint || isWholeBoard) return null;
  return { xMin, xMax, yMin, yMax };
}

function buildAllowedMovesMask(roi?: RegionOfInterest | null): Uint8Array | null {
  const normalized = normalizeRegionOfInterest(roi);
  if (!normalized) return null;
  const allowed = new Uint8Array(BOARD_AREA);
  for (let y = normalized.yMin; y <= normalized.yMax; y++) {
    const rowOff = y * BOARD_SIZE;
    for (let x = normalized.xMin; x <= normalized.xMax; x++) {
      allowed[rowOff + x] = 1;
    }
  }
  return allowed;
}

/** Last n entries of a move list, oldest first. */
/** How many passes the game currently ends with, KataGo's consecutiveEndingPasses. */
function countConsecutiveEndingPasses(moves: RecentMove[]): number {
  let count = 0;
  for (let i = moves.length - 1; i >= 0; i--) {
    if (moves[i]!.move !== PASS_MOVE) break;
    count++;
  }
  return count;
}

function takeLastMoves(moves: RecentMove[], n: number): RecentMove[] {
  return moves.length <= n ? moves : moves.slice(moves.length - n);
}

/**
 * KataGo's four-passes test in isAllowedRootMove: the opponent's last four moves
 * (every other entry back from the end) were all passes.
 */
function opponentHasPassedFourTimes(moveHistory: RecentMove[], currentPlayer: Player): boolean {
  const lastIdx = moveHistory.length - 1;
  if (lastIdx < 6) return false;
  const opp: Player = currentPlayer === 'black' ? 'white' : 'black';
  for (const back of [0, 2, 4, 6]) {
    const m = moveHistory[lastIdx - back]!;
    if (m.move !== PASS_MOVE || m.player !== opp) return false;
  }
  return true;
}

/**
 * Symmetries under which the root position is unchanged, KataGo's
 * SymmetryHelpers::markDuplicateMoveLocs (cpp/neuralnet/nninputs.cpp).
 *
 * KataGo compares stones only, which is sound because its analysis engine zeroes
 * the pre-root history. When this port is asked to keep that history instead, a
 * symmetry that moves one of the last five moves changes the network input and is
 * not a real duplicate, so it has to fix those moves too.
 */
export function computeValidRootSymmetries(args: {
  stones: Uint8Array;
  koPoint: number;
  recentMoves: RecentMove[];
  ignorePreRootHistory?: boolean;
}): number[] {
  const valid = [0];
  // A ko ban is not symmetric, so nothing may be treated as a duplicate.
  if (args.koPoint >= 0) return valid;

  const map = getSymPosMap();
  for (let sym = 1; sym < NUM_SYMMETRIES; sym++) {
    const off = sym * BOARD_AREA;
    let ok = true;
    for (let p = 0; p < BOARD_AREA; p++) {
      if (args.stones[p] !== args.stones[map[off + p]!]) {
        ok = false;
        break;
      }
    }
    if (ok && args.ignorePreRootHistory !== true) {
      for (const m of args.recentMoves) {
        if (m.move === PASS_MOVE) continue;
        if (map[off + m.move] !== m.move) {
          ok = false;
          break;
        }
      }
    }
    if (ok) valid.push(sym);
  }
  return valid;
}

/**
 * Marks every root move that is a symmetric copy of another, keeping one
 * representative. The iteration order is KataGo's, which keeps the representative
 * in the upper right for black:
 * https://senseis.xmp.net/?PlayingTheFirstMoveInTheUpperRightCorner
 */
export function markSymmetryDuplicateMoves(
  validSymmetries: number[],
  nextPlayerIsBlack: boolean,
  roiMask: Uint8Array | null
): Uint8Array | null {
  if (validSymmetries.length <= 1) return null;
  const map = getSymPosMap();
  const dup = new Uint8Array(BOARD_AREA);
  const n = BOARD_SIZE;

  const markFrom = (loc: number) => {
    // A move the search may not play never becomes the representative, so a copy
    // inside the region survives instead (KataGo passes avoidMoveUntilByLoc here).
    if (roiMask && roiMask[loc] === 0) return;
    if (dup[loc] === 1) return;
    for (const sym of validSymmetries) {
      if (sym === 0) continue;
      const symLoc = map[sym * BOARD_AREA + loc]!;
      if (symLoc !== loc) dup[symLoc] = 1;
    }
  };

  if (nextPlayerIsBlack) {
    for (let x = n - 1; x >= 0; x--) {
      for (let y = 0; y < n; y++) markFrom(y * n + x);
    }
  } else {
    for (let x = 0; x < n; x++) {
      for (let y = n - 1; y >= 0; y--) markFrom(y * n + x);
    }
  }
  return dup;
}

/**
 * The root move mask: the region of interest, minus symmetric duplicates when
 * root symmetry pruning applies. Also reports the symmetries that were folded
 * away so the analysis output can put the copies back.
 */
/**
 * The moves a human of the configured rank is most likely to play, as a mask.
 * They are added to the root's children so the report says what those moves are
 * actually worth, which is the point of loading the human net at all.
 */
export function topHumanMovesMask(humanPolicy: ArrayLike<number> | null | undefined, count: number): Uint8Array | null {
  if (!humanPolicy || count <= 0) return null;
  const best: Array<{ move: number; prob: number }> = [];
  for (let p = 0; p < BOARD_AREA; p++) {
    const prob = humanPolicy[p] ?? -1;
    if (prob <= 0) continue;
    if (best.length < count) {
      best.push({ move: p, prob });
      if (best.length === count) best.sort((a, b) => a.prob - b.prob);
    } else if (prob > best[0]!.prob) {
      best[0] = { move: p, prob };
      best.sort((a, b) => a.prob - b.prob);
    }
  }
  if (best.length === 0) return null;
  const mask = new Uint8Array(BOARD_AREA);
  for (const entry of best) mask[entry.move] = 1;
  return mask;
}

function buildRootMoveMask(args: {
  regionOfInterest?: RegionOfInterest | null;
  stones: Uint8Array;
  koPoint: number;
  moveHistory: RecentMove[];
  currentPlayer: Player;
  multiStoneSuicideLegal: boolean;
  symmetryPruning?: boolean;
  superkoHistory?: SuperkoHistory | null;
  /** KataGo ignorePreRootHistory: with it on, symmetry is a matter of stones alone. */
  ignorePreRootHistory?: boolean;
  /**
   * KataGo avoidMoveUntilByLoc for the player to move: the ply before which each
   * move is off limits. Index BOARD_AREA is the pass. Zero means no restriction.
   */
  avoidMoveUntil?: Int32Array | null;
}): { allowedMoves: Uint8Array | null; roiMask: Uint8Array | null; rootSymmetries: number[] } {
  const roiMask = buildAllowedMovesMask(args.regionOfInterest);
  let allowedMoves = roiMask;

  if (args.avoidMoveUntil) {
    // The root is ply zero, so anything with a positive untilDepth is banned here.
    const avoided = allowedMoves ? new Uint8Array(allowedMoves) : new Uint8Array(BOARD_AREA).fill(1);
    for (let p = 0; p < BOARD_AREA; p++) {
      if (args.avoidMoveUntil[p]! > 0) avoided[p] = 0;
    }
    allowedMoves = avoided;
  }

  // KataGo rootPruneUselessMoves: once the opponent has passed four times running,
  // stop considering moves inside either side's pass-alive area. Those only prolong
  // a finished game (cpp/search/searchhelpers.cpp isAllowedRootMove).
  if (opponentHasPassedFourTimes(args.moveHistory, args.currentPlayer)) {
    const safeArea = computePassAliveAreaInto(args.stones, new Uint8Array(BOARD_AREA), args.multiStoneSuicideLegal);
    const pruned = allowedMoves ? new Uint8Array(allowedMoves) : new Uint8Array(BOARD_AREA).fill(1);
    for (let p = 0; p < BOARD_AREA; p++) {
      if ((safeArea[p] as StoneColor) !== EMPTY) pruned[p] = 0;
    }
    // Passing is never masked, so pruning every point on the board is still fine.
    allowedMoves = pruned;
  }

  if (args.symmetryPruning === false) return { allowedMoves, roiMask, rootSymmetries: [0] };

  const rootSymmetries = computeValidRootSymmetries({
    stones: args.stones,
    koPoint: args.koPoint,
    recentMoves: takeLastMoves(args.moveHistory, 5),
    ignorePreRootHistory: args.ignorePreRootHistory,
  });
  const historySymmetries = args.superkoHistory
    ? rootSymmetries.filter(sym => args.superkoHistory!.isSymmetryInvariant(getSymPosMap().subarray(sym * BOARD_AREA, (sym + 1) * BOARD_AREA)))
    : rootSymmetries;
  rootSymmetries.splice(0, rootSymmetries.length, ...historySymmetries);
  const symDupMoves = markSymmetryDuplicateMoves(rootSymmetries, args.currentPlayer === 'black', allowedMoves);
  if (!symDupMoves) return { allowedMoves, roiMask, rootSymmetries };

  // Searching one copy of each symmetric move spends every visit on a distinct
  // position; the copies go back into the analysis output afterwards.
  const allowed = allowedMoves ? new Uint8Array(allowedMoves) : new Uint8Array(BOARD_AREA).fill(1);
  for (let p = 0; p < BOARD_AREA; p++) {
    if (symDupMoves[p] === 1) allowed[p] = 0;
  }
  return { allowedMoves: allowed, roiMask, rootSymmetries };
}

function expandNode(args: {
  node: Node;
  stones: Uint8Array;
  koPoint: number;
  multiStoneSuicideLegal: boolean;
  superkoBanned?: Uint8Array;
  policyLogits: ArrayLike<number>; // len 361 (in symmetry space if policyLogitsSymmetry != 0)
  policyLogitsSymmetry?: number; // 0..7, where 0 is identity
  passLogit: number;
  enablePassingHacks: boolean;
  maxChildren: number;
  libertyMap?: Uint8Array;
  allowedMoves?: Uint8Array;
  /** Moves to keep as children even if the policy would rank them out of the top set. */
  forcedMoves?: Uint8Array;
  policyOut?: Float32Array; // len 362, illegal = -1, pass at index 361
  policyOutputScaling?: number;
  /**
   * KataGo rootPolicyTemperature, already interpolated for the turn number. Above 1
   * it flattens the root policy so the search spreads over more moves. It reshapes
   * the priors the search explores by, never the policy that gets reported.
   */
  rootPolicyTemperature?: number;
}): void {
  const { node, stones, koPoint, policyLogits, passLogit, maxChildren } = args;
  const policyScale = args.policyOutputScaling ?? 1.0;
  const pla = node.playerToMove;
  const opp = opponentOf(pla);
  const sym = args.policyLogitsSymmetry ?? 0;
  const symOff = sym * BOARD_AREA;
  const symPosMap = sym === 0 ? null : getSymPosMap();

  const libs = args.libertyMap ?? computeLibertyMap(stones);

  const scratch = getExpandScratch();
  const movesScratch = scratch.moves;
  const logitsScratch = scratch.logits;
  const priorsScratch = scratch.priors;
  let moveCount = 0;
  const passLogitScaled = passLogit * policyScale;
  let maxLogit = passLogitScaled;
  const allowedMoves = args.allowedMoves;
  for (let p = 0; p < BOARD_AREA; p++) {
    if (stones[p] !== EMPTY) continue;
    if (p === koPoint || args.superkoBanned?.[p]) continue;

    let hasEmptyNeighbor = false;
    let captures = false;
    let connectsLegally = false;

    const nStart = NEIGHBOR_STARTS[p]!;
    const nCount = NEIGHBOR_COUNTS[p]!;

    for (let i = 0; i < nCount; i++) {
      const n = NEIGHBOR_LIST[nStart + i]!;
      const c = stones[n] as StoneColor;
      if (c === EMPTY) {
        hasEmptyNeighbor = true;
        break;
      }
      if (c === opp) {
        if (libs[n] === 1) {
          captures = true;
          break;
        }
        continue;
      }
      if (c === pla && (libs[n] > 1 || args.multiStoneSuicideLegal)) {
        connectsLegally = true;
        break;
      }
    }

    if (!hasEmptyNeighbor && !captures && !connectsLegally) continue;
    const symPos = sym === 0 ? p : symPosMap![symOff + p]!;
    const logit = policyLogits[symPos]! * policyScale;
    movesScratch[moveCount] = p;
    logitsScratch[moveCount] = logit;
    if (logit > maxLogit) maxLogit = logit;
    moveCount++;
  }

  let sum = 0;
  for (let i = 0; i < moveCount; i++) {
    const v = Math.exp(logitsScratch[i]! - maxLogit);
    priorsScratch[i] = v;
    sum += v;
  }
  // Match nneval.cpp: pass may have at most 19 times the combined
  // mass of the alternatives. A forced pass must retain nonzero mass.
  const passMass = Math.exp(passLogitScaled - maxLogit);
  const passPriorRaw = args.enablePassingHacks ? Math.max(1e-20, Math.min(passMass, 19 * sum)) : passMass;
  sum += passPriorRaw;
  const invSum = 1.0 / sum;
  for (let i = 0; i < moveCount; i++) priorsScratch[i] *= invSum;
  let passPrior = passPriorRaw * invSum;

  if (args.policyOut) {
    const out = args.policyOut;
    out.fill(-1);
    for (let i = 0; i < moveCount; i++) out[movesScratch[i]!] = priorsScratch[i]! as number;
    out[PASS_MOVE] = passPrior as number;
  }

  // KataGo Search::maybeAddPolicyNoiseAndTemp. The reported policy above is the raw
  // one; only what the search explores by is reshaped.
  const rootPolicyTemperature = args.rootPolicyTemperature ?? 1.0;
  if (rootPolicyTemperature !== 1.0 && rootPolicyTemperature > 0) {
    let maxValue = passPrior;
    for (let i = 0; i < moveCount; i++) {
      if (priorsScratch[i]! > maxValue) maxValue = priorsScratch[i]!;
    }
    if (maxValue > 0) {
      const logMaxValue = Math.log(maxValue);
      const invTemp = 1.0 / rootPolicyTemperature;
      let tempSum = 0;
      for (let i = 0; i < moveCount; i++) {
        const prob = priorsScratch[i]!;
        if (prob > 0) {
          // Numerically stable way to raise to a power and normalize.
          const p = Math.exp((Math.log(prob) - logMaxValue) * invTemp);
          priorsScratch[i] = p;
          tempSum += p;
        }
      }
      if (passPrior > 0) {
        passPrior = Math.exp((Math.log(passPrior) - logMaxValue) * invTemp);
        tempSum += passPrior;
      }
      if (tempSum > 0) {
        const invTempSum = 1.0 / tempSum;
        for (let i = 0; i < moveCount; i++) priorsScratch[i] *= invTempSum;
        passPrior *= invTempSum;
      }
    }
  }

  const topMoves = scratch.topMoves;
  const topPriors = scratch.topPriors;
  const forcedMoves = args.forcedMoves;
  const maxKids = Math.max(0, maxChildren);
  let topCount = 0;
  let minIdx = 0;
  for (let i = 0; i < moveCount; i++) {
    // The mask restricts which moves the search may pick, like KataGo's
    // isAllowedRootMove. Policy itself is normalized over every legal move, so
    // masking does not inflate the priors of the moves that survive.
    if (allowedMoves && allowedMoves[movesScratch[i]!] === 0) continue;
    // Forced moves are added afterwards so they cannot be crowded out.
    if (forcedMoves && forcedMoves[movesScratch[i]!] === 1) continue;
    const prior = priorsScratch[i]!;
    if (topCount < maxKids) {
      topMoves[topCount] = movesScratch[i]!;
      topPriors[topCount] = prior;
      topCount++;
      if (topCount === maxKids) {
        minIdx = 0;
        for (let j = 1; j < topCount; j++) {
          if (topPriors[j]! < topPriors[minIdx]!) minIdx = j;
        }
      }
    } else if (maxKids > 0 && prior > topPriors[minIdx]!) {
      topMoves[minIdx] = movesScratch[i]!;
      topPriors[minIdx] = prior;
      minIdx = 0;
      for (let j = 1; j < topCount; j++) {
        if (topPriors[j]! < topPriors[minIdx]!) minIdx = j;
      }
    }
  }

  const order = scratch.order;
  order.length = topCount;
  for (let i = 0; i < topCount; i++) order[i] = i;
  order.sort((a, b) => {
    const diff = topPriors[b]! - topPriors[a]!;
    if (diff !== 0) return diff;
    return topMoves[a]! - topMoves[b]!;
  });

  let forcedCount = 0;
  if (forcedMoves) {
    for (let i = 0; i < moveCount; i++) {
      const move = movesScratch[i]!;
      if (forcedMoves[move] === 1 && !(allowedMoves && allowedMoves[move] === 0)) forcedCount++;
    }
  }
  const count = order.length + forcedCount + 1;
  // One buffer for both: a typed array and its buffer cost some 180 bytes of
  // their own, which is more than a small node's candidates.
  const buffer = new ArrayBuffer(count * (Float64Array.BYTES_PER_ELEMENT + Int16Array.BYTES_PER_ELEMENT));
  const priors = new Float64Array(buffer, 0, count);
  const moves = new Int16Array(buffer, count * Float64Array.BYTES_PER_ELEMENT, count);
  let k = 0;
  for (let i = 0; i < order.length; i++) {
    const idx = order[i]!;
    moves[k] = topMoves[idx]!;
    priors[k] = topPriors[idx]!;
    k++;
  }
  if (forcedMoves) {
    // Their real policy prior, so the search still treats them on their merits;
    // forcing only guarantees they are looked at at all.
    for (let i = 0; i < moveCount; i++) {
      const move = movesScratch[i]!;
      if (forcedMoves[move] !== 1) continue;
      if (allowedMoves && allowedMoves[move] === 0) continue;
      moves[k] = move;
      priors[k] = priorsScratch[i]!;
      k++;
    }
  }
  moves[k] = PASS_MOVE;
  priors[k] = passPrior;

  node.moves = moves;
  node.priors = priors;
  node.children = null;
  node.edgeVisits = null;
}

async function buildRootEval(args: {
  model: KataGoModelV8Tf;
  ownershipMode: OwnershipMode;
  rules: GameRules;
  rootSymmetrySamples?: number;
  /** Fit the root symmetry count to this many milliseconds (see evaluateRootEval). */
  rootEvalBudgetMs?: number;
  nnCache: NnCache | null;
  komi: number;
  currentPlayer: Player;
  conservativePass: boolean;
  rootStones: Uint8Array;
  rootKoPoint: number;
  rootPrevStones: Uint8Array;
  rootPrevKoPoint: number;
  rootPrevPrevStones: Uint8Array;
  rootPrevPrevKoPoint: number;
  rootMoves: RecentMove[];
  rootHistory: SuperkoHistory | null;
  maxChildren: number;
  regionOfInterest?: RegionOfInterest | null;
  rootSymmetryPruning?: boolean;
  forcedRootMoves?: Uint8Array | null;
  avoidRootMoves?: Int32Array | null;
  playoutDoublingAdvantage?: number;
  playoutDoublingAdvantagePla?: Player;
  outputScaleMultiplier: number;
  /** KataGo ignorePreRootHistory: the root's history planes stay empty. */
  ignorePreRootHistory: boolean;
  /** KataGo enablePassingHacks. */
  enablePassingHacks: boolean;
  /** KataGo's defaultSymmetry for the root evaluation. Defaults to 0. */
  rootSymmetry?: number;
  /** KataGo rootPolicyTemperature, already interpolated for the turn number. */
  rootPolicyTemperature: number;
  node?: Node;
  preserveExistingChildren?: boolean;
  /** Where the root's views go (evaluateRootEval). */
  evaluate?: EvaluateBatchFn;
}): Promise<{
  rootSymmetries: number[];
  roiMask: Uint8Array | null;
  rootNnWeight: number;
  rootLibertyMap: Uint8Array;
  rootOwnership: Float32Array;
  rootPolicy: Float32Array;
  rootValue: number;
  rootScoreLead: number;
  rootScoreMean: number;
  rootScoreMeanSq: number;
  rootUtility: number;
  recentScoreCenter: number;
  /** KataGo rootInfo's raw* fields: what the network said before any search. */
  rawWinRate: number;
  rawScoreLead: number;
  rawScoreSelfplay: number;
  rawScoreSelfplayStdev: number;
  rawNoResultProb: number;
  rawStWrError: number;
  rawStScoreError: number;
  rawVarTimeLeft: number;
}> {
  const rootSuperkoBanned = args.rootHistory?.bannedMoves(
    { stones: args.rootStones, koPoint: args.rootKoPoint }, playerToColor(args.currentPlayer), isSuicideLegal(args.rules)
  );
  const includeOwnership = args.ownershipMode !== 'none';
  const rootEval = await evaluateRootEval({
    model: args.model,
    includeOwnership,
    rules: args.rules,
    rootSymmetrySamples: args.rootSymmetrySamples,
    rootEvalBudgetMs: args.rootEvalBudgetMs,
    latencyTracker: args.rootEvalBudgetMs === undefined ? null : batchLatencyTrackerFor(args.model, BOARD_AREA),
    cache: args.nnCache,
    evaluate: args.evaluate,
    policyOptimism: ROOT_POLICY_OPTIMISM,
    komi: args.komi,
    playoutDoublingAdvantage: args.playoutDoublingAdvantage,
    playoutDoublingAdvantagePla: args.playoutDoublingAdvantagePla,
    outputScaleMultiplier: args.outputScaleMultiplier,
    state: {
      stones: args.rootStones,
      koPoint: args.rootKoPoint,
      superkoBanned: rootSuperkoBanned,
      prevStones: args.rootPrevStones,
      prevKoPoint: args.rootPrevKoPoint,
      prevPrevStones: args.rootPrevPrevStones,
      prevPrevKoPoint: args.rootPrevPrevKoPoint,
      currentPlayer: args.currentPlayer,
      recentMoves: takeRecentMoves(args.rootMoves, [], args.rules === 'aga-button' ? args.rootMoves.length : 5),
      conservativePassAndIsRoot: args.conservativePass,
      maxHistory: args.ignorePreRootHistory ? 0 : 5,
      enablePassingHacks: args.enablePassingHacks,
      symmetry: args.rootSymmetry,
    },
  });

  const rootLibertyMap = new Uint8Array(rootEval.libertyMap);
  const rootOwnership = new Float32Array(BOARD_AREA);
  if (includeOwnership) {
    if (!rootEval.ownership) throw new Error('Missing ownership output');
    const rootOwnershipSign = args.currentPlayer === 'black' ? 1 : -1;
    const rootSym = rootEval.symmetry;
    const rootSymOff = rootSym * BOARD_AREA;
    const symPosMap = rootSym === 0 ? null : getSymPosMap();
    for (let i = 0; i < BOARD_AREA; i++) {
      const symPos = rootSym === 0 ? i : symPosMap![rootSymOff + i]!;
      rootOwnership[i] = rootOwnershipSign * activatedOwnership(rootEval, symPos, args.outputScaleMultiplier);
    }
  }

  const { allowedMoves: rootAllowedMoves, roiMask, rootSymmetries } = buildRootMoveMask({
    regionOfInterest: args.regionOfInterest,
    stones: args.rootStones,
    koPoint: args.rootKoPoint,
    moveHistory: args.rootMoves,
    currentPlayer: args.currentPlayer,
    multiStoneSuicideLegal: isSuicideLegal(args.rules),
    symmetryPruning: args.rootSymmetryPruning,
    superkoHistory: args.rootHistory,
    ignorePreRootHistory: args.ignorePreRootHistory,
    avoidMoveUntil: args.avoidRootMoves,
  });
  const rootPolicy = new Float32Array(BOARD_AREA + 1);
  const policyNode = args.node ?? new Node(playerToColor(args.currentPlayer));
  const preserve = args.preserveExistingChildren === true;
  const previousMoves = preserve ? policyNode.moves : null;
  const previousChildren = preserve ? policyNode.children : null;
  const previousEdgeVisits = preserve ? policyNode.edgeVisits : null;
  expandNode({
    node: policyNode,
    stones: args.rootStones,
    koPoint: args.rootKoPoint,
    multiStoneSuicideLegal: isSuicideLegal(args.rules),
    superkoBanned: rootSuperkoBanned,
    policyLogits: rootEval.policy,
    policyLogitsSymmetry: rootEval.symmetry,
    passLogit: rootEval.passLogit,
    enablePassingHacks: args.enablePassingHacks,
    maxChildren: args.maxChildren,
    libertyMap: rootEval.libertyMap,
    allowedMoves: rootAllowedMoves ?? undefined,
    forcedMoves: args.forcedRootMoves ?? undefined,
    policyOut: rootPolicy,
    policyOutputScaling: args.outputScaleMultiplier,
    rootPolicyTemperature: args.rootPolicyTemperature,
  });
  if (previousMoves && previousChildren && previousEdgeVisits && policyNode.moves) {
    // The children the node already has keep their place under their move, so
    // re-expanding a root that was searched as a child keeps its subtree.
    const previousByMove = new Map<number, number>();
    for (let i = 0; i < previousChildren.length; i++) {
      if (previousChildren[i]) previousByMove.set(previousMoves[i]!, i);
    }
    const moves = policyNode.moves;
    for (let j = 0; j < moves.length; j++) {
      const i = previousByMove.get(moves[j]!);
      if (i === undefined) continue;
      setChild(policyNode, j, previousChildren[i]!, previousEdgeVisits[i]!);
    }
  }

  const recentScoreCenter = computeRecentScoreCenter(-rootEval.blackScoreMean);
  // KataGo's winLossValue is winProb - lossProb, which is not the same as twice the
  // win probability minus one once the net gives a game any chance of ending with no
  // result: it counts a no-result as half a win to each side. Its reported winrate,
  // and KaTrain's, is 0.5 + 0.5 * that.
  const rootValue = blackWinLossValue(rootEval);
  const rootUtility = computeBlackUtilityFromEval({
    blackWinProb: rootEval.blackWinProb,
    blackNoResultProb: rootEval.blackNoResultProb,
    blackScoreMean: rootEval.blackScoreMean,
    blackScoreStdev: rootEval.blackScoreStdev,
    recentScoreCenter,
  });
  const rootScoreMeanSq = rootEval.blackScoreStdev * rootEval.blackScoreStdev + rootEval.blackScoreMean * rootEval.blackScoreMean;

  return {
    rootSymmetries,
    roiMask,
    rootNnWeight: computeWeightFromEval({
      blackScoreMean: rootEval.blackScoreMean,
      shorttermWinlossError: rootEval.shorttermWinlossError ?? -1,
      shorttermScoreError: rootEval.shorttermScoreError ?? -1,
      recentScoreCenter,
    }),
    rootLibertyMap,
    rootOwnership,
    rootPolicy,
    rootValue,
    rootScoreLead: rootEval.blackScoreLead,
    rootScoreMean: rootEval.blackScoreMean,
    rootScoreMeanSq,
    rootUtility,
    recentScoreCenter,
    rawWinRate: 0.5 + 0.5 * rootValue,
    rawScoreLead: rootEval.blackScoreLead,
    rawScoreSelfplay: rootEval.blackScoreMean,
    rawScoreSelfplayStdev: rootEval.blackScoreStdev,
    rawNoResultProb: rootEval.blackNoResultProb,
    rawStWrError: rootEval.shorttermWinlossError,
    rawStScoreError: rootEval.shorttermScoreError,
    rawVarTimeLeft: rootEval.varTimeLeft,
  };
}

// Mirrors KataGo config "Internal params" defaults (see cpp/configs/*_example.cfg).
const WIN_LOSS_UTILITY_FACTOR: number = 1.0;
const STATIC_SCORE_UTILITY_FACTOR: number = 0.1;
const DYNAMIC_SCORE_UTILITY_FACTOR: number = 0.3;
const DYNAMIC_SCORE_CENTER_ZERO_WEIGHT: number = 0.2;
const DYNAMIC_SCORE_CENTER_SCALE: number = 0.75;
const NO_RESULT_UTILITY_FOR_WHITE: number = 0.0;

function computeRecentScoreCenter(expectedWhiteScore: number): number {
  let recentScoreCenter = expectedWhiteScore * (1.0 - DYNAMIC_SCORE_CENTER_ZERO_WEIGHT);
  const cap = getSqrtBoardArea() * DYNAMIC_SCORE_CENTER_SCALE;
  if (recentScoreCenter > expectedWhiteScore + cap) recentScoreCenter = expectedWhiteScore + cap;
  if (recentScoreCenter < expectedWhiteScore - cap) recentScoreCenter = expectedWhiteScore - cap;
  return recentScoreCenter;
}

/**
 * KataGo's winLossValue from black's point of view: the win probability less the
 * loss probability, so a no-result counts half to each side. Reported winrates are
 * `0.5 + 0.5 *` this, which is not the same as the win probability alone.
 */
export function blackWinLossValue(ev: { blackWinProb: number; blackNoResultProb: number }): number {
  const blackLossProb = 1.0 - ev.blackWinProb - ev.blackNoResultProb;
  return ev.blackWinProb - blackLossProb;
}

function computeBlackUtilityFromEval(args: {
  blackWinProb: number;
  blackNoResultProb: number;
  blackScoreMean: number;
  blackScoreStdev: number;
  recentScoreCenter: number; // white score center
}): number {
  const sqrtBoardArea = getSqrtBoardArea();
  const blackLossProb = 1.0 - args.blackWinProb - args.blackNoResultProb;
  const whiteWinLossValue = blackLossProb - args.blackWinProb;
  const whiteScoreMean = -args.blackScoreMean;
  const whiteScoreStdev = args.blackScoreStdev;

  const staticScoreValue = expectedWhiteScoreValue({
    whiteScoreMean,
    whiteScoreStdev,
    center: 0.0,
    scale: 2.0,
    sqrtBoardArea,
  });

  const dynamicScoreValue =
    DYNAMIC_SCORE_UTILITY_FACTOR === 0.0
      ? 0.0
      : expectedWhiteScoreValue({
          whiteScoreMean,
          whiteScoreStdev,
          center: args.recentScoreCenter,
          scale: DYNAMIC_SCORE_CENTER_SCALE,
          sqrtBoardArea,
        });

  const whiteUtility =
    whiteWinLossValue * WIN_LOSS_UTILITY_FACTOR +
    args.blackNoResultProb * NO_RESULT_UTILITY_FOR_WHITE +
    staticScoreValue * STATIC_SCORE_UTILITY_FACTOR +
    dynamicScoreValue * DYNAMIC_SCORE_UTILITY_FACTOR;

  return -whiteUtility;
}

let VALUE_WEIGHT_EXPONENT: number = 0.25;
let USE_NOISE_PRUNING = true;
const NOISE_PRUNE_UTILITY_SCALE = 0.15;
const NOISE_PRUNING_CAP = 1e50;

type ChildWeightStats = {
  weightAdjusted: number;
  selfUtility: number;
  policy: number;
  value: number;
  noResult: number;
  scoreLead: number;
  scoreMean: number;
  scoreMeanSq: number;
  rawWeight?: number; // the child's own weightSum, before reweighting
  weightSqSum?: number;
  utility?: number;
  utilitySq?: number;
};

const SQRT_3 = Math.sqrt(3);

function tDistCdf3(z: number): number {
  const u = z / SQRT_3;
  const term = u / (1 + u * u);
  return 0.5 + (Math.atan(u) + term) / Math.PI;
}

function pruneNoiseWeight(stats: ChildWeightStats[]): number {
  if (stats.length <= 1) return stats.reduce((acc, s) => acc + s.weightAdjusted, 0);
  stats.sort((a, b) => b.policy - a.policy);

  let utilitySumSoFar = 0;
  let weightSumSoFar = 0;
  let rawPolicySumSoFar = 0;

  for (const s of stats) {
    const utility = s.selfUtility;
    const oldWeight = s.weightAdjusted;
    const rawPolicy = Math.max(1e-30, s.policy);
    let newWeight = oldWeight;

    if (weightSumSoFar > 0 && rawPolicySumSoFar > 0) {
      const avgUtilitySoFar = utilitySumSoFar / weightSumSoFar;
      const utilityGap = avgUtilitySoFar - utility;
      if (utilityGap > 0) {
        const weightShareFromRawPolicy = (weightSumSoFar * rawPolicy) / rawPolicySumSoFar;
        const lenientWeightShareFromRawPolicy = 2.0 * weightShareFromRawPolicy;
        if (oldWeight > lenientWeightShareFromRawPolicy) {
          const excessWeight = oldWeight - lenientWeightShareFromRawPolicy;
          let weightToSubtract = excessWeight * (1.0 - Math.exp(-utilityGap / NOISE_PRUNE_UTILITY_SCALE));
          if (weightToSubtract > NOISE_PRUNING_CAP) weightToSubtract = NOISE_PRUNING_CAP;
          newWeight = oldWeight - weightToSubtract;
          s.weightAdjusted = newWeight;
        }
      }
    }

    utilitySumSoFar += utility * newWeight;
    weightSumSoFar += newWeight;
    rawPolicySumSoFar += rawPolicy;
  }

  return weightSumSoFar;
}

function downweightBadChildrenAndNormalizeWeight(args: {
  stats: ChildWeightStats[];
  currentTotalWeight: number;
  desiredTotalWeight: number;
  amountToSubtract: number;
  amountToPrune: number;
}): void {
  const stats = args.stats;
  const desiredTotalWeight = args.desiredTotalWeight;
  if (stats.length === 0 || args.currentTotalWeight <= 0) return;

  if (VALUE_WEIGHT_EXPONENT === 0) {
    let currentTotalWeight = args.currentTotalWeight;
    for (const s of stats) {
      if (s.weightAdjusted < args.amountToPrune) {
        currentTotalWeight -= s.weightAdjusted;
        s.weightAdjusted = 0;
        continue;
      }
      const newWeight = s.weightAdjusted - args.amountToSubtract;
      if (newWeight <= 0) {
        currentTotalWeight -= s.weightAdjusted;
        s.weightAdjusted = 0;
      } else {
        currentTotalWeight -= args.amountToSubtract;
        s.weightAdjusted = newWeight;
      }
    }

    if (currentTotalWeight > 0 && currentTotalWeight !== desiredTotalWeight) {
      const factor = desiredTotalWeight / currentTotalWeight;
      for (const s of stats) s.weightAdjusted *= factor;
    }
    return;
  }

  const stdevs: number[] = new Array(stats.length);
  let simpleValueSum = 0;
  for (let i = 0; i < stats.length; i++) {
    const s = stats[i]!;
    const weight = s.weightAdjusted;
    if (weight <= 0) continue;
    const precision = 1.5 * Math.sqrt(weight);
    stdevs[i] = Math.sqrt(1e-8 + 1.0 / precision);
    simpleValueSum += s.selfUtility * weight;
  }

  const simpleValue = simpleValueSum / args.currentTotalWeight;
  let totalNewUnnormWeight = 0;

  for (let i = 0; i < stats.length; i++) {
    const s = stats[i]!;
    if (s.weightAdjusted < args.amountToPrune) {
      s.weightAdjusted = 0;
      continue;
    }
    const newWeight = s.weightAdjusted - args.amountToSubtract;
    if (newWeight <= 0) {
      s.weightAdjusted = 0;
      continue;
    }
    s.weightAdjusted = newWeight;

    const stdev = stdevs[i];
    if (!stdev || stdev <= 0) continue;
    const z = (s.selfUtility - simpleValue) / stdev;
    const p = tDistCdf3(z) + 0.0001;
    s.weightAdjusted *= Math.pow(p, VALUE_WEIGHT_EXPONENT);
    totalNewUnnormWeight += s.weightAdjusted;
  }

  if (totalNewUnnormWeight <= 0) return;
  const factor = desiredTotalWeight / totalNewUnnormWeight;
  for (const s of stats) s.weightAdjusted *= factor;
}

// KataGo subtreeValueBias defaults (cpp/program/setup.cpp): factor 0.45, weight
// exponent 0.85. The idea is that if the search keeps finding a node's own network
// evaluation too optimistic, positions that look locally the same are probably
// getting the same error, so correct them all by the average of what was found.
let SUBTREE_VALUE_BIAS_FACTOR: number = 0.45;
const SUBTREE_VALUE_BIAS_WEIGHT_EXPONENT = 0.85;
const SUBTREE_BIAS_PATTERN_RADIUS = 2; // KataGo hashes a 5x5 window

/** How many of the human net's favourite moves to guarantee a place in the report. */
const DEFAULT_HUMAN_MOVE_COUNT = 5;
/**
 * Visits every such move gets before normal selection takes over. Being a child is
 * not enough: a move a strong net dislikes would otherwise sit at zero visits and
 * the report could not say what it costs, which is the whole point of showing it.
 */
const HUMAN_MOVE_MIN_VISITS = 2;

type SubtreeBiasEntry = { deltaUtilitySum: number; weightSum: number };

/**
 * KataGo's SubtreeValueBiasTable, keyed the same way: the move that led here, the
 * move before that, the local 5x5 pattern (with atari marked) on the board before
 * the move, whose turn it is, and any ko ban.
 */
class SubtreeBiasTable {
  private entries = new Map<string, SubtreeBiasEntry>();
  epoch = 0;

  get(key: string): SubtreeBiasEntry {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { deltaUtilitySum: 0, weightSum: 0 };
      this.entries.set(key, entry);
    }
    return entry;
  }

  /** Drops everything, e.g. when the search re-roots and old nodes fall away. */
  reset(): void {
    this.entries.clear();
    this.epoch++;
  }
}

function buildSubtreeBiasKey(args: {
  stones: Uint8Array; // board BEFORE the move
  libertyMap: Uint8Array;
  move: number;
  parentMove: number;
  koPoint: number;
  pla: StoneColor;
}): string {
  const { stones, libertyMap, move, parentMove, koPoint, pla } = args;
  // Built as character codes and turned into one flat string at the end. Built
  // with `+=`, every key was a chain of some thirty cons strings, and the table
  // kept the whole chain alive: about 0.9 KB per node.
  const codes = biasKeyCodes;
  codes.length = 0;
  pushDecimal(codes, pla);
  codes.push(CHAR_PIPE);
  pushDecimal(codes, parentMove);
  codes.push(CHAR_PIPE);
  pushDecimal(codes, move);
  codes.push(CHAR_PIPE);
  pushDecimal(codes, koPoint);
  if (move !== PASS_MOVE) {
    const x = move % BOARD_SIZE;
    const y = (move / BOARD_SIZE) | 0;
    const r = SUBTREE_BIAS_PATTERN_RADIUS;
    const dxMin = Math.max(-r, -x);
    const dxMax = Math.min(r, BOARD_SIZE - 1 - x);
    const dyMin = Math.max(-r, -y);
    const dyMax = Math.min(r, BOARD_SIZE - 1 - y);
    codes.push(CHAR_PIPE);
    for (let dy = dyMin; dy <= dyMax; dy++) {
      for (let dx = dxMin; dx <= dxMax; dx++) {
        const pos = (y + dy) * BOARD_SIZE + (x + dx);
        const color = stones[pos] as StoneColor;
        codes.push(
          color === EMPTY
            ? CHAR_EMPTY
            : color === BLACK
              ? libertyMap[pos] === 1 ? CHAR_BLACK_ATARI : CHAR_BLACK
              : libertyMap[pos] === 1 ? CHAR_WHITE_ATARI : CHAR_WHITE
        );
      }
      codes.push(CHAR_SLASH);
    }
  }
  return String.fromCharCode.apply(null, codes);
}

const biasKeyCodes: number[] = [];
const CHAR_PIPE = 0x7c; // |
const CHAR_SLASH = 0x2f; // /
const CHAR_EMPTY = 0x2e; // .
const CHAR_BLACK = 0x42; // B
const CHAR_BLACK_ATARI = 0x62; // b
const CHAR_WHITE = 0x57; // W
const CHAR_WHITE_ATARI = 0x77; // w

function pushDecimal(codes: number[], value: number): void {
  const text = String(value);
  for (let i = 0; i < text.length; i++) codes.push(text.charCodeAt(i));
}

// KataGo useUncertainty defaults (cpp/program/setup.cpp): on, coeff 0.25, exponent 1,
// max weight 8. Only nets from model version 10 on predict the shortterm errors this
// needs; with older nets every visit keeps weight 1, exactly as in KataGo.
let USE_UNCERTAINTY = true;
const UNCERTAINTY_COEFF = 0.25;
const UNCERTAINTY_EXPONENT = 1.0;
const UNCERTAINTY_MAX_WEIGHT = 8.0;
/** KataGo NNEvaluator::supportsShorttermError. */
const SHORTTERM_ERROR_MODEL_VERSION = 9;

/** KataGo Search::getApproxScoreUtilityDerivative. */
function approxScoreUtilityDerivative(whiteScoreMean: number, recentScoreCenter: number): number {
  const sqrtBoardArea = getSqrtBoardArea();
  const staticDerivative = whiteDScoreValueDScoreSmoothNoDrawAdjust({
    finalWhiteMinusBlackScore: whiteScoreMean,
    center: 0.0,
    scale: 2.0,
    sqrtBoardArea,
  });
  const dynamicDerivative = whiteDScoreValueDScoreSmoothNoDrawAdjust({
    finalWhiteMinusBlackScore: whiteScoreMean,
    center: recentScoreCenter,
    scale: DYNAMIC_SCORE_CENTER_SCALE,
    sqrtBoardArea,
  });
  return staticDerivative * STATIC_SCORE_UTILITY_FACTOR + dynamicDerivative * DYNAMIC_SCORE_UTILITY_FACTOR;
}

/**
 * KataGo Search::computeWeightFromNNOutput: a visit counts for less when the network
 * says its own judgement of this position is still moving around a lot.
 */
export function computeWeightFromEval(args: {
  blackScoreMean: number;
  shorttermWinlossError: number;
  shorttermScoreError: number;
  recentScoreCenter: number;
}): number {
  if (!USE_UNCERTAINTY) return 1.0;
  // Nets before model version 10 do not predict these and report -1.
  if (!(args.shorttermWinlossError >= 0) || !(args.shorttermScoreError >= 0)) return 1.0;

  const whiteScoreMean = -args.blackScoreMean;
  const utilityUncertaintyWL = WIN_LOSS_UTILITY_FACTOR * args.shorttermWinlossError;
  const utilityUncertaintyScore =
    approxScoreUtilityDerivative(whiteScoreMean, args.recentScoreCenter) * args.shorttermScoreError;
  const utilityUncertainty = utilityUncertaintyWL + utilityUncertaintyScore;

  const poweredUncertainty =
    UNCERTAINTY_EXPONENT === 1.0
      ? utilityUncertainty
      : UNCERTAINTY_EXPONENT === 0.5
        ? Math.sqrt(utilityUncertainty)
        : Math.pow(utilityUncertainty, UNCERTAINTY_EXPONENT);

  const baselineUncertainty = UNCERTAINTY_COEFF / UNCERTAINTY_MAX_WEIGHT;
  return UNCERTAINTY_COEFF / (poweredUncertainty + baselineUncertainty);
}

/**
 * KataGo Search::recomputeNodeStats: rebuild a node's stats from its children plus
 * its own evaluation, reweighting the children by noise pruning and by how bad they
 * look relative to their siblings. Visits are counted separately by the caller.
 */
// Recomputing runs once per node per playout, so the child stats are pooled rather
// than allocated each time (KataGo keeps the same buffer per search thread).
const recomputeStatsPool: ChildWeightStats[] = [];
const recomputeStatsWork: ChildWeightStats[] = [];

function recomputeNodeStats(node: Node): void {
  const children = node.children;
  const edgeVisits = node.edgeVisits;
  const priors = node.priors;
  const stats = recomputeStatsWork;
  stats.length = 0;
  let origTotalChildWeight = 0;

  if (children && edgeVisits && priors) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      const visits = edgeVisits[i]!;
      if (!child || child.visits <= 0 || child.weightSum <= 0 || visits <= 0) continue;
      const edgeWeight = edgeChildWeight(child, visits);
      const childUtility = child.utilityAvg;
      const idx = stats.length;
      let entry = recomputeStatsPool[idx];
      if (!entry) {
        entry = {
          weightAdjusted: 0,
          rawWeight: 0,
          weightSqSum: 0,
          selfUtility: 0,
          policy: 0,
          value: 0,
          noResult: 0,
          scoreLead: 0,
          scoreMean: 0,
          scoreMeanSq: 0,
          utility: 0,
          utilitySq: 0,
        };
        recomputeStatsPool[idx] = entry;
      }
      entry.weightAdjusted = edgeWeight;
      entry.rawWeight = child.weightSum;
      entry.weightSqSum = child.weightSqSum;
      entry.selfUtility = node.playerToMove === BLACK ? childUtility : -childUtility;
      entry.policy = priors[i]!;
      entry.value = child.valueAvg;
      entry.noResult = child.noResultAvg;
      entry.scoreLead = child.scoreLeadAvg;
      entry.scoreMean = child.scoreMeanAvg;
      entry.scoreMeanSq = child.scoreMeanSqAvg;
      entry.utility = childUtility;
      entry.utilitySq = child.utilitySqAvg;
      stats.push(entry);
      origTotalChildWeight += edgeWeight;
    }
  }

  let currentTotalChildWeight = origTotalChildWeight;
  if (USE_NOISE_PRUNING && stats.length > 0) currentTotalChildWeight = pruneNoiseWeight(stats);
  if (stats.length > 0) {
    downweightBadChildrenAndNormalizeWeight({
      stats,
      currentTotalWeight: currentTotalChildWeight,
      desiredTotalWeight: currentTotalChildWeight,
      amountToSubtract: 0,
      amountToPrune: 0,
    });
  }

  let valueSum = 0;
  let noResultSum = 0;
  let scoreLeadSum = 0;
  let scoreMeanSum = 0;
  let scoreMeanSqSum = 0;
  let utilitySum = 0;
  let utilitySqSum = 0;
  let weightSqSum = 0;
  let weightSum = currentTotalChildWeight;

  for (const child of stats) {
    const desiredWeight = child.weightAdjusted;
    if (desiredWeight <= 0) continue;
    const rawWeight = child.rawWeight ?? desiredWeight;
    const weightScaling = rawWeight > 0 ? desiredWeight / rawWeight : 0;
    valueSum += desiredWeight * child.value;
    noResultSum += desiredWeight * child.noResult;
    scoreLeadSum += desiredWeight * child.scoreLead;
    scoreMeanSum += desiredWeight * child.scoreMean;
    scoreMeanSqSum += desiredWeight * child.scoreMeanSq;
    utilitySum += desiredWeight * (child.utility ?? 0);
    utilitySqSum += desiredWeight * (child.utilitySq ?? 0);
    weightSqSum += weightScaling * weightScaling * (child.weightSqSum ?? 0);
  }

  // The node's own evaluation is one more weighted term, corrected by whatever the
  // search has learned about positions that look locally like this one.
  // A finished game is counted again on every visit (KataGo Search::addLeafValue):
  // without that its visits grow while its weight stays put, and a line of passes
  // to the end soaks up the search without ever informing it.
  const ownEvaluations = node.isTerminal ? Math.max(1, node.visits) : 1;
  const ownWeight = node.nnWeight * ownEvaluations;
  let ownUtility = node.nnUtility ?? 0;
  const biasEntry = node.biasEntry;
  if (SUBTREE_VALUE_BIAS_FACTOR !== 0 && biasEntry) {
    if (currentTotalChildWeight > 1e-10) {
      const utilityChildren = utilitySum / currentTotalChildWeight;
      const biasWeight = Math.pow(origTotalChildWeight, SUBTREE_VALUE_BIAS_WEIGHT_EXPONENT);
      const biasDeltaSum = (utilityChildren - ownUtility) * biasWeight;
      // Replace this node's previous contribution rather than adding to it.
      biasEntry.deltaUtilitySum += biasDeltaSum - node.lastBiasDeltaSum;
      biasEntry.weightSum += biasWeight - node.lastBiasWeight;
      node.lastBiasDeltaSum = biasDeltaSum;
      node.lastBiasWeight = biasWeight;
    }
    if (biasEntry.weightSum > 0.001) {
      ownUtility += (SUBTREE_VALUE_BIAS_FACTOR * biasEntry.deltaUtilitySum) / biasEntry.weightSum;
    }
  }
  valueSum += ownWeight * node.nnValue;
  noResultSum += ownWeight * node.nnNoResult;
  scoreLeadSum += ownWeight * node.nnScoreLead;
  scoreMeanSum += ownWeight * node.nnScoreMean;
  scoreMeanSqSum += ownWeight * node.nnScoreMeanSq;
  utilitySum += ownWeight * ownUtility;
  utilitySqSum += ownWeight * ownUtility * ownUtility;
  weightSqSum += node.nnWeight * node.nnWeight * ownEvaluations;
  weightSum += ownWeight;

  if (weightSum <= 0) return;

  node.weightSum = weightSum;
  node.weightSqSum = weightSqSum;
  node.valueAvg = valueSum / weightSum;
  node.noResultAvg = noResultSum / weightSum;
  node.scoreLeadAvg = scoreLeadSum / weightSum;
  node.scoreMeanAvg = scoreMeanSum / weightSum;
  node.scoreMeanSqAvg = scoreMeanSqSum / weightSum;
  node.utilityAvg = utilitySum / weightSum;
  node.utilitySqAvg = utilitySqSum / weightSum;
}

/**
 * BoardHistory::countAreaScoreWhiteMinusBlack, from Black's perspective. Untaxed
 * area rules use pass-alive area including remaining stones and large territories;
 * taxed rules use independent life and apply their per-region group tax. Komi
 * already includes any handicap compensation supplied by the caller.
 */
export function terminalAreaScoreBlack(
  stones: Uint8Array,
  komi: number,
  rules: GameRules,
  outOwnership?: Float32Array,
  secondEncoreStart?: Uint8Array
): number {
  if (!isAreaScoring(rules) && !secondEncoreStart) throw new Error('Exact terminal area scoring requires area rules');
  const area = new Uint8Array(BOARD_AREA);
  const multiStoneSuicideLegal = isSuicideLegal(rules);
  let taxAdjustmentForBlack = 0;
  if (rulesOf(rules).tax === 'none') {
    computeAreaMapV7KataGoInto(stones, area, multiStoneSuicideLegal);
  } else {
    const life = computeIndependentLifeAreaInto(stones, area, {
      keepStones: !secondEncoreStart,
      isMultiStoneSuicideLegal: multiStoneSuicideLegal,
    });
    taxAdjustmentForBlack = groupTaxPerRegion(rules) * life.whiteMinusBlackIndependentLifeRegionCount;
  }
  let black = 0;
  let white = 0;
  for (let p = 0; p < BOARD_AREA; p++) {
    const owner = (area[p] === EMPTY && secondEncoreStart && secondEncoreStart[p] === stones[p]
      ? stones[p] : area[p]) as StoneColor;
    if (owner === BLACK) black++;
    else if (owner === WHITE) white++;
    if (outOwnership) outOwnership[p] = owner === BLACK ? 1 : owner === WHITE ? -1 : 0;
  }
  return black - white + taxAdjustmentForBlack - komi;
}

/**
 * Turns a finished game into a node evaluation: the result is known, so the win
 * value is 1, 0 or a half for a draw, and the score is the real score rather than
 * the network's guess (KataGo's Search::setTerminalValue).
 */
function setNodeTerminalEval(node: Node, args: { secondEncoreStart?: Uint8Array; stones: Uint8Array; komi: number; rules: GameRules; recentScoreCenter: number; modelVersion: number }): void {
  // The ownership map is exact here too, so the territory overlay can show the
  // finished game rather than the network's guess about it.
  const ownership = new Float32Array(BOARD_AREA);
  const score = terminalAreaScoreBlack(args.stones, args.komi, args.rules, ownership, args.secondEncoreStart);
  node.ownership = ownership;
  const blackWinProb = score > 0 ? 1 : score < 0 ? 0 : 0.5;
  node.isTerminal = true;
  node.nnValue = 2 * blackWinProb - 1;
  node.nnScoreLead = score;
  node.nnScoreMean = score;
  node.nnScoreMeanSq = score * score;
  // Nothing is uncertain about a finished game, so it gets the most a network
  // that predicts its own error could earn.
  node.nnWeight = USE_UNCERTAINTY && args.modelVersion >= SHORTTERM_ERROR_MODEL_VERSION ? UNCERTAINTY_MAX_WEIGHT : 1;
  node.nnUtility = computeBlackUtilityFromEval({
    blackWinProb,
    blackNoResultProb: 0,
    blackScoreMean: score,
    blackScoreStdev: 0,
    recentScoreCenter: args.recentScoreCenter,
  });
  recomputeNodeStats(node);
}

/** Records a node's own network evaluation and makes its stats reflect it. */
function setNodeOwnEval(
  node: Node,
  ev: {
    blackWinProb: number;
    blackNoResultProb: number;
    blackScoreLead: number;
    blackScoreMean: number;
    blackScoreStdev: number;
    shorttermWinlossError?: number;
    shorttermScoreError?: number;
  },
  recentScoreCenter: number
): void {
  const utility = computeBlackUtilityFromEval({
    blackWinProb: ev.blackWinProb,
    blackNoResultProb: ev.blackNoResultProb,
    blackScoreMean: ev.blackScoreMean,
    blackScoreStdev: ev.blackScoreStdev,
    recentScoreCenter,
  });
  node.nnValue = blackWinLossValue(ev);
  node.nnNoResult = ev.blackNoResultProb;
  node.nnScoreLead = ev.blackScoreLead;
  node.nnScoreMean = ev.blackScoreMean;
  node.nnScoreMeanSq = ev.blackScoreStdev * ev.blackScoreStdev + ev.blackScoreMean * ev.blackScoreMean;
  node.nnUtility = utility;
  node.nnWeight = computeWeightFromEval({
    blackScoreMean: ev.blackScoreMean,
    shorttermWinlossError: ev.shorttermWinlossError ?? -1,
    shorttermScoreError: ev.shorttermScoreError ?? -1,
    recentScoreCenter,
  });
  recomputeNodeStats(node);
}

/** Search::getPrunedRootValues. Reweight for display only, preserving the
 * search statistics used for selection, transpositions and later searches. */
function reportedRootStats(root: Node, bonus: Float64Array | null, center: number, suppressPass: boolean) {
  const selection = computePlaySelectionValues(root, true, bonus, center, suppressPass, true);
  if (!selection) return rootNodeStats(root);
  const max = Math.max(...selection.values);
  if (max <= 1e-50) return rootNodeStats(root);
  const prune = Math.min(1, max / 64);
  const scale = 1 / Math.min(max, 1);
  let total = root.nnWeight;
  let value = root.nnValue * total;
  let lead = root.nnScoreLead * total;
  let mean = root.nnScoreMean * total;
  let meanSq = root.nnScoreMeanSq * total;
  let utility = (root.nnUtility ?? root.utilityAvg) * total;
  for (let i = 0; i < triedCount(root); i++) {
    const child = childAt(root, i);
    const weight = selection.values[i]!;
    if (!child || child.visits <= 0 || child.weightSum <= 0 || edgeVisitsAt(root, i) <= 0 || weight < prune) continue;
    const w = weight * scale;
    total += w;
    value += child.valueAvg * w;
    lead += child.scoreLeadAvg * w;
    mean += child.scoreMeanAvg * w;
    meanSq += child.scoreMeanSqAvg * w;
    utility += child.utilityAvg * w;
  }
  if (total <= 0) return rootNodeStats(root);
  return {
    rootWinRate: (value / total + 1) / 2,
    rootScoreLead: lead / total,
    rootScoreSelfplay: mean / total,
    rootScoreStdev: Math.sqrt(Math.max(0, meanSq / total - (mean / total) ** 2)),
    rootUtility: utility / total,
  };
}

function rootNodeStats(rootNode: Node): {
  rootUtility: number;
  rootWinRate: number;
  rootScoreLead: number;
  rootScoreSelfplay: number;
  rootScoreStdev: number;
} {
  const scoreSelfplay = rootNode.scoreMeanAvg;
  return {
    rootUtility: rootNode.utilityAvg,
    rootWinRate: (rootNode.valueAvg + 1) * 0.5,
    rootScoreLead: rootNode.scoreLeadAvg,
    rootScoreSelfplay: scoreSelfplay,
    rootScoreStdev: Math.sqrt(Math.max(0, rootNode.scoreMeanSqAvg - scoreSelfplay * scoreSelfplay)),
  };
}

function buildLibertySeeds(args: {
  move: number;
  captureStack: number[];
  captureStart: number;
  out: Int16Array;
}): number {
  let count = 0;
  const push = (pos: number) => {
    if (count < args.out.length) args.out[count++] = pos;
  };
  const pushWithNeighbors = (pos: number) => {
    push(pos);
    const nStart = NEIGHBOR_STARTS[pos]!;
    const nCount = NEIGHBOR_COUNTS[pos]!;
    for (let i = 0; i < nCount; i++) push(NEIGHBOR_LIST[nStart + i]!);
  };

  if (args.move !== PASS_MOVE) pushWithNeighbors(args.move);
  for (let i = args.captureStart; i < args.captureStack.length; i++) {
    pushWithNeighbors(args.captureStack[i]!);
  }
  return count;
}

function averageTreeOwnership(node: Node): { ownership: Float32Array; ownershipStdev: Float32Array } {
  const out = new Float32Array(BOARD_AREA);
  const outSq = new Float32Array(BOARD_AREA);

  const visits = node.visits;
  const minProp = 0.5 / Math.pow(Math.max(1, visits), 0.75);
  const pruneProp = minProp * 0.01;

  const accumulate = (map: Float32Array, prop: number) => {
    for (let i = 0; i < BOARD_AREA; i++) {
      const v = map[i]!;
      out[i] += prop * v;
      outSq[i] += prop * v * v;
    }
  };

  // KataGo carries a set of the nodes on the current branch, because with graph
  // search the same node can be reached again and the walk has to stop there.
  const graphPath = new Set<Node>();

  const traverse = (n: Node, desiredProp: number): boolean => {
    if (!n.ownership) return false;

    if (desiredProp < minProp) {
      accumulate(n.ownership, desiredProp);
      return true;
    }

    if (candidateCount(n) === 0) {
      accumulate(n.ownership, desiredProp);
      return true;
    }

    if (graphPath.has(n)) {
      accumulate(n.ownership, desiredProp);
      return true;
    }
    graphPath.add(n);

    let childrenWeightSum = 0;
    let relativeChildrenWeightSum = 0;
    const childWeights: number[] = [];
    const childNodes: Node[] = [];

    const tried = triedCount(n);
    for (let i = 0; i < tried; i++) {
      const child = n.children![i]!;
      if (!child || child.visits <= 0) continue;
      const w = edgeChildWeight(child, n.edgeVisits![i]!);
      if (w <= 0) continue;
      childWeights.push(w);
      childNodes.push(child);
      childrenWeightSum += w;
      relativeChildrenWeightSum += w * w;
    }

    const parentNNWeight = Math.max(1e-10, n.nnWeight);
    const denom = childrenWeightSum + parentNNWeight;
    const desiredPropFromChildren = denom > 0 ? (desiredProp * childrenWeightSum) / denom : 0;
    let selfProp = denom > 0 ? (desiredProp * parentNNWeight) / denom : desiredProp;

    if (desiredPropFromChildren <= 0 || relativeChildrenWeightSum <= 0) {
      selfProp += desiredPropFromChildren;
    } else {
      for (let i = 0; i < childNodes.length; i++) {
        const w = childWeights[i]!;
        const childProp = (w * w * desiredPropFromChildren) / relativeChildrenWeightSum;
        if (childProp < pruneProp) {
          selfProp += childProp;
          continue;
        }
        const ok = traverse(childNodes[i]!, childProp);
        if (!ok) selfProp += childProp;
      }
    }

    graphPath.delete(n);
    accumulate(n.ownership, selfProp);
    return true;
  };

  traverse(node, 1.0);

  const stdev = new Float32Array(BOARD_AREA);
  for (let i = 0; i < BOARD_AREA; i++) {
    const mean = out[i]!;
    const variance = outSq[i]! - mean * mean;
    stdev[i] = Math.sqrt(Math.max(0, variance));
  }

  return { ownership: out, ownershipStdev: stdev };
}

let CPUCT_EXPLORATION = 1.0;
let CPUCT_EXPLORATION_LOG = 0.45;
const CPUCT_EXPLORATION_BASE = 500;
let CPUCT_UTILITY_STDEV_PRIOR = 0.4;
let CPUCT_UTILITY_STDEV_PRIOR_WEIGHT = 2.0;
let CPUCT_UTILITY_STDEV_SCALE = 0.85;
const FPU_REDUCTION_MAX = 0.2;
const ROOT_FPU_REDUCTION_MAX = 0.1;
const FPU_LOSS_PROP = 0.0;
const ROOT_FPU_LOSS_PROP = 0.0;
let FPU_PARENT_WEIGHT_BY_VISITED_POLICY = true;
const FPU_PARENT_WEIGHT_BY_VISITED_POLICY_POW = 2.0;

/**
 * The handful of KataGo search parameters this port fixes at its analysis defaults
 * rather than exposing. They are bindings rather than constants for one reason: the
 * recorded runs in KataGo's own test results use a different set
 * (`SearchParams::forTestsV1`), and reproducing one is the only way to check this
 * search against its. Nothing in the app changes them.
 */
type SearchTuning = {
  cpuctExploration: number;
  cpuctExplorationLog: number;
  cpuctUtilityStdevPrior: number;
  cpuctUtilityStdevPriorWeight: number;
  cpuctUtilityStdevScale: number;
  fpuParentWeightByVisitedPolicy: boolean;
  valueWeightExponent: number;
  useNoisePruning: boolean;
  useUncertainty: boolean;
  subtreeValueBiasFactor: number;
};

const ANALYSIS_TUNING: SearchTuning = {
  cpuctExploration: CPUCT_EXPLORATION,
  cpuctExplorationLog: CPUCT_EXPLORATION_LOG,
  cpuctUtilityStdevPrior: CPUCT_UTILITY_STDEV_PRIOR,
  cpuctUtilityStdevPriorWeight: CPUCT_UTILITY_STDEV_PRIOR_WEIGHT,
  cpuctUtilityStdevScale: CPUCT_UTILITY_STDEV_SCALE,
  fpuParentWeightByVisitedPolicy: FPU_PARENT_WEIGHT_BY_VISITED_POLICY,
  valueWeightExponent: VALUE_WEIGHT_EXPONENT,
  useNoisePruning: USE_NOISE_PRUNING,
  useUncertainty: USE_UNCERTAINTY,
  subtreeValueBiasFactor: SUBTREE_VALUE_BIAS_FACTOR,
};

/** Test seam. Call `resetSearchTuning` afterwards; the app never calls either. */
export function setSearchTuningForTest(tuning: Partial<SearchTuning>): void {
  const next = { ...ANALYSIS_TUNING, ...tuning };
  CPUCT_EXPLORATION = next.cpuctExploration;
  CPUCT_EXPLORATION_LOG = next.cpuctExplorationLog;
  CPUCT_UTILITY_STDEV_PRIOR = next.cpuctUtilityStdevPrior;
  CPUCT_UTILITY_STDEV_PRIOR_WEIGHT = next.cpuctUtilityStdevPriorWeight;
  CPUCT_UTILITY_STDEV_SCALE = next.cpuctUtilityStdevScale;
  FPU_PARENT_WEIGHT_BY_VISITED_POLICY = next.fpuParentWeightByVisitedPolicy;
  VALUE_WEIGHT_EXPONENT = next.valueWeightExponent;
  USE_NOISE_PRUNING = next.useNoisePruning;
  USE_UNCERTAINTY = next.useUncertainty;
  SUBTREE_VALUE_BIAS_FACTOR = next.subtreeValueBiasFactor;
}

export function resetSearchTuning(): void {
  setSearchTuningForTest({});
}
const FPU_PARENT_WEIGHT = 0.0;
const NUM_VIRTUAL_LOSSES_PER_THREAD = 1.0;

// KataGo Search::getPlaySelectionValues / getSelfUtilityLCBAndRadius.
// Defaults from cpp/program/setup.cpp for analysis and GTP setups.
const USE_LCB_FOR_SELECTION = true;
const LCB_STDEVS = 5.0;
const MIN_VISIT_PROP_FOR_LCB = 0.15;
const TOTALCHILDWEIGHT_PUCT_OFFSET = 0.01;

function cpuctExploration(totalChildWeight: number): number {
  return (
    CPUCT_EXPLORATION +
    CPUCT_EXPLORATION_LOG * Math.log((totalChildWeight + CPUCT_EXPLORATION_BASE) / CPUCT_EXPLORATION_BASE)
  );
}

function exploreScaling(totalChildWeight: number, parentUtilityStdevFactor: number): number {
  return (
    cpuctExploration(totalChildWeight) *
    Math.sqrt(totalChildWeight + TOTALCHILDWEIGHT_PUCT_OFFSET) *
    parentUtilityStdevFactor
  );
}

// KataGo humanSLCpuctExploration / humanSLCpuctPermanent. Zero by default in
// searchparams.cpp; these are the values its human-bot configs ship
// (cpp/configs/gtp_human9d_search_example.cfg), and they only matter on the
// playouts that actually explore from the human policy.
const HUMAN_SL_CPUCT_EXPLORATION: number = 0.5;
const HUMAN_SL_CPUCT_PERMANENT: number = 2.0;

/**
 * KataGo Search::getExploreScalingHuman. The human policy is not a value estimate,
 * so this drops the utility-stdev factor and grows with sqrt of the weight already
 * spent rather than its log.
 */
export function exploreScalingHuman(totalChildWeight: number): number {
  return (
    (HUMAN_SL_CPUCT_EXPLORATION + HUMAN_SL_CPUCT_PERMANENT * Math.sqrt(totalChildWeight)) *
    Math.sqrt(totalChildWeight + TOTALCHILDWEIGHT_PUCT_OFFSET)
  );
}

/** KataGo humanSLRootExploreProbWeightless / Weightful, as `create` was given them. */
type HumanExploreProbs = { weightless: number; weightful: number };

/** The root's human exploration for `policy`, or null when there is none to do. */
function humanExploreFor(
  policy: ArrayLike<number> | null | undefined,
  probs: HumanExploreProbs
): HumanExploreParams | null {
  if (!policy || probs.weightless + probs.weightful <= 0) return null;
  return { policy: Float32Array.from(policy), weightlessProb: probs.weightless, weightfulProb: probs.weightful };
}

/** How often a playout should explore from the human policy instead of the net's. */
type HumanExploreParams = {
  policy: ArrayLike<number>; // len BOARD_AREA + 1, illegal = -1, pass last
  /** humanSLRootExploreProbWeightless: explore, but do not charge the node for it. */
  weightlessProb: number;
  /** humanSLRootExploreProbWeightful: explore and pay for it like any other visit. */
  weightfulProb: number;
};

class Rand {
  private spare: number | null = null;

  nextBool(p: number): boolean {
    return Math.random() < p;
  }

  nextDouble(): number {
    return Math.random();
  }

  nextGaussian(): number {
    if (this.spare !== null) {
      const v = this.spare;
      this.spare = null;
      return v;
    }

    let u = 0;
    let v = 0;
    let s = 0;
    while (s === 0 || s >= 1) {
      u = Math.random() * 2 - 1;
      v = Math.random() * 2 - 1;
      s = u * u + v * v;
    }
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * mul;
    return u * mul;
  }
}

/**
 * Parent-side numbers that both edge selection during search and play-selection
 * values after search need: KataGo's getFpuValueForChildrenAssumeVisited plus
 * getExploreScaling (cpp/search/searchexplorehelpers.cpp).
 *
 * Filled into a scratch object so the hot search path allocates nothing.
 */
type ParentSelectionStats = {
  totalChildWeight: number;
  policyProbMassVisited: number;
  parentUtility: number;
  parentUtilityStdevFactor: number;
  parentWeightPerVisit: number;
  fpuValue: number;
  scaling: number;
};

const parentSelectionStatsScratch: ParentSelectionStats = {
  totalChildWeight: 0,
  policyProbMassVisited: 0,
  parentUtility: 0,
  parentUtilityStdevFactor: 1,
  parentWeightPerVisit: 1,
  fpuValue: 0,
  scaling: 0,
};

function computeParentSelectionStats(
  node: Node,
  isRoot: boolean,
  includeInFlight: boolean,
  policyProbMassVisitedOverride: number | null = null,
  out: ParentSelectionStats = parentSelectionStatsScratch,
  /** Set on a playout that explores from the human policy rather than the net's. */
  humanPolicy: ArrayLike<number> | null = null,
  /**
   * False on a weightless playout, where KataGo redoes PUCT against the child's own
   * weight rather than the share this node's edges have paid for.
   */
  countEdgeVisit = true
): ParentSelectionStats {
  const children = node.children;
  const pla = node.playerToMove;

  let totalChildWeight = 0;
  let policyProbMassVisited = 0;
  if (children) {
    // Only the candidates that have been tried can have a child.
    const moves = node.moves!;
    const priors = node.priors!;
    const edgeVisits = node.edgeVisits!;
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (!child) continue;
      const prior = humanPolicy ? (humanPolicy[moves[i]!] ?? -1) : priors[i]!;
      if (prior < 0) continue;
      const w =
        (countEdgeVisit ? edgeChildWeight(child, edgeVisits[i]!) : child.weightSum) +
        (includeInFlight ? child.inFlight * NUM_VIRTUAL_LOSSES_PER_THREAD : 0);
      if (w <= 0) continue;
      totalChildWeight += w;
      policyProbMassVisited += prior;
    }
  }
  if (policyProbMassVisitedOverride !== null) policyProbMassVisited = policyProbMassVisitedOverride;

  const visits = node.visits;
  const weightSum = node.weightSum;
  const parentUtility = node.utilityAvg;
  const parentUtilitySqAvg = node.utilitySqAvg;

  const variancePrior = CPUCT_UTILITY_STDEV_PRIOR * CPUCT_UTILITY_STDEV_PRIOR;
  const variancePriorWeight = CPUCT_UTILITY_STDEV_PRIOR_WEIGHT;
  let parentUtilityStdev: number;
  if (visits <= 0 || weightSum <= 1) {
    parentUtilityStdev = CPUCT_UTILITY_STDEV_PRIOR;
  } else {
    const utilitySq = parentUtility * parentUtility;
    let utilitySqAvg = parentUtilitySqAvg;
    if (utilitySqAvg < utilitySq) utilitySqAvg = utilitySq;
    parentUtilityStdev = Math.sqrt(
      Math.max(
        0,
        ((utilitySq + variancePrior) * variancePriorWeight + utilitySqAvg * weightSum) / (variancePriorWeight + weightSum - 1.0) -
          utilitySq
      )
    );
  }

  const parentUtilityStdevFactor =
    1.0 + CPUCT_UTILITY_STDEV_SCALE * (parentUtilityStdev / CPUCT_UTILITY_STDEV_PRIOR - 1.0);

  let parentUtilityForFPU = parentUtility;
  const parentNNUtility = node.nnUtility ?? parentUtility;
  if (FPU_PARENT_WEIGHT_BY_VISITED_POLICY) {
    const avgWeight = Math.min(1.0, Math.pow(policyProbMassVisited, FPU_PARENT_WEIGHT_BY_VISITED_POLICY_POW));
    parentUtilityForFPU = avgWeight * parentUtility + (1.0 - avgWeight) * parentNNUtility;
  } else if (FPU_PARENT_WEIGHT > 0.0) {
    parentUtilityForFPU = FPU_PARENT_WEIGHT * parentNNUtility + (1.0 - FPU_PARENT_WEIGHT) * parentUtility;
  }

  const fpuReductionMax = isRoot ? (node.rootFpuReductionMax ?? ROOT_FPU_REDUCTION_MAX) : FPU_REDUCTION_MAX;
  const fpuLossProp = isRoot ? ROOT_FPU_LOSS_PROP : FPU_LOSS_PROP;
  const reduction = fpuReductionMax * Math.sqrt(Math.max(0, policyProbMassVisited));
  let fpuValue = pla === BLACK ? parentUtilityForFPU - reduction : parentUtilityForFPU + reduction;

  const utilityRadius = WIN_LOSS_UTILITY_FACTOR + STATIC_SCORE_UTILITY_FACTOR + DYNAMIC_SCORE_UTILITY_FACTOR;
  const lossValue = pla === BLACK ? -utilityRadius : utilityRadius;
  fpuValue = fpuValue + (lossValue - fpuValue) * fpuLossProp;

  out.totalChildWeight = totalChildWeight;
  out.policyProbMassVisited = policyProbMassVisited;
  out.parentUtility = parentUtility;
  out.parentUtilityStdevFactor = parentUtilityStdevFactor;
  out.parentWeightPerVisit = visits > 0 ? weightSum / visits : 1.0;
  out.fpuValue = fpuValue;
  out.scaling = humanPolicy
    ? exploreScalingHuman(totalChildWeight)
    : exploreScaling(totalChildWeight, parentUtilityStdevFactor);
  return out;
}

/**
 * What a descent step chose -- a candidate index, or -1 for none -- and whether
 * the node is being charged for it.
 */
type EdgeSelection = { index: number; countEdgeVisit: boolean };

const edgeSelectionScratch: EdgeSelection = { index: -1, countEdgeVisit: true };

function selectEdge(
  node: Node,
  isRoot: boolean,
  wideRootNoise: number,
  rand: Rand,
  endingBonus: Float64Array | null = null,
  recentScoreCenter = 0,
  forcedRootMoves: Uint8Array | null = null,
  humanExplore: HumanExploreParams | null = null,
  /** Plies from the root, for KataGo's avoidMoveUntilByLoc. */
  depth = 0,
  avoidMoveUntil: Int32Array | null = null,
  out: EdgeSelection = edgeSelectionScratch,
  /** Score every candidate, for tests that check the shortcut below gives the same answer. */
  fullScan = false
): EdgeSelection {
  const moves = node.moves;
  if (!moves || moves.length === 0) throw new Error('selectEdge called on unexpanded node');
  const priors = node.priors!;
  const numCandidates = moves.length;
  const tried = triedCount(node);
  const children = node.children;

  const pla = node.playerToMove;
  const sign = pla === BLACK ? 1 : -1;

  // KataGo rolls once per playout for whether to descend by the human policy, and
  // a weightless roll additionally means the node is not charged for the visit.
  let humanPolicy: ArrayLike<number> | null = null;
  out.countEdgeVisit = true;
  if (humanExplore) {
    const totalHumanProb = humanExplore.weightlessProb + humanExplore.weightfulProb;
    if (totalHumanProb > 0) {
      const r = rand.nextDouble();
      if (r < humanExplore.weightlessProb) {
        humanPolicy = humanExplore.policy;
        out.countEdgeVisit = false;
      } else if (r < totalHumanProb) {
        humanPolicy = humanExplore.policy;
      }
    }
  }
  const countEdgeVisit = out.countEdgeVisit;

  const stats = computeParentSelectionStats(
    node,
    isRoot,
    true,
    null,
    parentSelectionStatsScratch,
    humanPolicy,
    countEdgeVisit
  );
  const fpuValue = stats.fpuValue;
  const scaling = stats.scaling;

  let bestIndex = -1;
  let bestScore = Number.NEGATIVE_INFINITY;

  const applyWideRootNoise = isRoot && wideRootNoise > 0 && countEdgeVisit;
  const wideRootNoisePolicyExponent = applyWideRootNoise ? 1.0 / (4.0 * wideRootNoise + 1.0) : 1.0;

  if (isRoot && forcedRootMoves) {
    // Give the moves we promised to report their first visits before anything else.
    for (let i = 0; i < numCandidates; i++) {
      const move = moves[i]!;
      if (move === PASS_MOVE || forcedRootMoves[move] !== 1) continue;
      const child = i < tried ? children![i]! : null;
      const visits = child ? child.visits + child.inFlight : 0;
      if (visits < HUMAN_MOVE_MIN_VISITS) {
        out.index = i;
        return out;
      }
    }
  }

  const rootEndingBonus = isRoot ? endingBonus : null;
  const utilityRadiusForVirtualLoss = WIN_LOSS_UTILITY_FACTOR + STATIC_SCORE_UTILITY_FACTOR + DYNAMIC_SCORE_UTILITY_FACTOR;

  // Below the root, the candidates before the pass are in prior order, and none
  // from `tried` on has a child: each of those scores scaling * prior plus the
  // FPU value, so none can beat the first of them that is allowed here (ties go
  // to the earlier candidate). Only that one and the pass need scoring, which
  // gives the same choice as scoring them all. The root keeps the full scan: its
  // forced moves break the order, and noise and the human policy reshape it.
  const passIndex = numCandidates - 1;
  const skipUntried =
    !fullScan && !isRoot && humanPolicy === null && tried < passIndex && moves[passIndex] === PASS_MOVE;
  const scanEnd = skipUntried ? tried : numCandidates;

  for (let i = 0; i < scanEnd; i++) {
    const move = moves[i]!;
    const child = i < tried ? children![i]! : null;
    // KataGo avoidMoveUntilByLoc: off limits until this many plies from the root.
    if (avoidMoveUntil && avoidMoveUntil[move]! > depth) continue;
    let prior = humanPolicy ? (humanPolicy[move] ?? -1) : priors[i]!;
    // KataGo treats a negative policy entry as an illegal move and skips it.
    if (prior < 0) continue;
    const edgeWeight = child ? (countEdgeVisit ? edgeChildWeight(child, node.edgeVisits![i]!) : child.weightSum) : 0;
    const hasStats = child !== null && child.visits > 0 && edgeWeight > 0;
    let childWeight = hasStats ? edgeWeight : 0;
    let childUtility = hasStats ? child!.utilityAvg : fpuValue;

    if (rootEndingBonus && hasStats) {
      // Tiny adjustment that keeps the endgame tidy: settled points and premature
      // passes are worth slightly fewer points than the network thinks.
      const bonus = rootEndingBonus[move]!;
      if (bonus !== 0) {
        childUtility += scoreUtilityDiffBlack(child!.scoreMeanAvg, child!.scoreMeanSqAvg, bonus, recentScoreCenter);
      }
    }

    // Virtual losses steer the other in-flight evaluations of this batch elsewhere.
    const virtualLosses = child ? child.inFlight : 0;
    if (virtualLosses > 0) {
      const virtualLossWeight = virtualLosses * NUM_VIRTUAL_LOSSES_PER_THREAD;
      const virtualLossUtility = pla === BLACK ? -utilityRadiusForVirtualLoss : utilityRadiusForVirtualLoss;
      const virtualLossWeightFrac = virtualLossWeight / (virtualLossWeight + Math.max(0.25, childWeight));
      childUtility = childUtility + (virtualLossUtility - childUtility) * virtualLossWeightFrac;
      childWeight += virtualLossWeight;
    }

    if (applyWideRootNoise) {
      // Mirrors KataGo's wideRootNoise: smooth policy and add random utility bonuses (root only).
      prior = Math.pow(prior, wideRootNoisePolicyExponent);
      if (rand.nextBool(0.5)) {
        const bonus = wideRootNoise * Math.abs(rand.nextGaussian());
        // Utility is stored from black's perspective in this port; adjust so that
        // the player's-perspective selection value (explore + sign*utility) gets +bonus.
        childUtility += pla === BLACK ? bonus : -bonus;
      }
    }

    const explore = (scaling * prior) / (1.0 + childWeight);
    const score = explore + sign * childUtility;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  if (skipUntried) {
    // Exactly what the loop above computes for a candidate with no child.
    const untriedScore = (prior: number): number => (scaling * prior) / (1.0 + 0) + sign * fpuValue;
    for (let i = tried; i < passIndex; i++) {
      if (avoidMoveUntil && avoidMoveUntil[moves[i]!]! > depth) continue;
      const prior = priors[i]!;
      if (prior < 0) continue;
      const score = untriedScore(prior);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
      break;
    }
    const passAvoided = avoidMoveUntil !== null && avoidMoveUntil[PASS_MOVE]! > depth;
    const passPrior = priors[passIndex]!;
    if (!passAvoided && passPrior >= 0 && untriedScore(passPrior) > bestScore) bestIndex = passIndex;
  }

  out.index = bestIndex;
  return out;
}

// KataGo rootEndingBonusPoints, default 0.5 for the analysis and GTP setups.
const ROOT_ENDING_BONUS_POINTS: number = 0.5;

// KataGo enableMorePassingHacks, default true for the analysis and GTP setups.
const ENABLE_MORE_PASSING_HACKS: boolean = true;

// KataGo enablePassingHacks, likewise default true for analysis and GTP.
const ENABLE_PASSING_HACKS: boolean = true;

// KataGo fillDameBeforePass. Its own example configs leave this off, but its
// basicDecentParams turns it on, and this app follows the same GUI-shaped choice it
// already makes for conservativePass: under territory scoring a bot that passes with
// dame still open leaves the human to tidy up after it.
const FILL_DAME_BEFORE_PASS: boolean = true;

// KataGo chosenMoveTemperatureHalflife, which also paces rootPolicyTemperature.
const CHOSEN_MOVE_TEMPERATURE_HALFLIFE = 19;

// KataGo useGraphSearch, on for every setup except distributed training: positions
// the search reaches more than one way share a node, so their visits pool instead
// of being split between copies.
const USE_GRAPH_SEARCH: boolean = true;

// A cycle cannot form while only positions whose last move had a large local region
// are shared, but a descent that never ended would hang the worker, so there is a
// hard floor under it as well.
const MAX_DESCENT_DEPTH = 512;

/**
 * KataGo Search::getEndingWhiteScoreBonus (cpp/search/searchhelpers.cpp),
 * precomputed for every root move. Values are extra points for white, so they
 * combine with the score the same way a real score difference would.
 *
 * The point is cosmetic-but-important endgame behaviour: don't play inside
 * territory that is already settled, don't pass while dame are left.
 */
export function computeEndingScoreBonuses(args: {
  stones: Uint8Array;
  libertyMap: Uint8Array;
  koPoint: number;
  ownership: Float32Array | null; // black perspective
  currentPlayer: Player;
  rules: GameRules;
  hasButton?: boolean;
}): Float64Array | null {
  if (ROOT_ENDING_BONUS_POINTS === 0) return null;
  const ownership = args.ownership;
  if (!ownership || ownership.length < BOARD_AREA) return null;

  const rootPla = playerToColor(args.currentPlayer);
  const opp = opponentOf(rootPla);
  const isArea = isAreaScoring(args.rules);
  const hasButton = args.hasButton === true;
  const extreme = 0.95;
  const tail = 0.05;

  const passAliveArea = computePassAliveAreaInto(
    args.stones,
    new Uint8Array(BOARD_AREA),
    isSuicideLegal(args.rules)
  );
  const bonuses = new Float64Array(BOARD_AREA + 1);
  let any = false;

  const setBonus = (move: number, extraRootPoints: number) => {
    if (extraRootPoints === 0) return;
    // Stored from white's perspective, like KataGo's return value.
    bonuses[move] = rootPla === WHITE ? extraRootPoints : -extraRootPoints;
    any = true;
  };

  if (isArea) {
    // Area scoring: discourage moves in settled territory, but never discourage
    // cleanup, dame filling, or connections of groups that are not pass-alive yet.
    if (args.koPoint < 0) {
      for (let p = 0; p < BOARD_AREA; p++) {
        if ((args.stones[p] as StoneColor) !== EMPTY) continue;
        const plaOwnership = rootPla === BLACK ? ownership[p]! : -ownership[p]!;
        if (plaOwnership <= -extreme) {
          if (!wouldBeCapture(args.stones, args.libertyMap, p, rootPla)) {
            setBonus(p, -ROOT_ENDING_BONUS_POINTS * ((-extreme - plaOwnership) / tail));
          }
        } else if (plaOwnership >= extreme) {
          if (
            !isAdjacentToColor(args.stones, p, opp) &&
            !isNonPassAliveSelfConnection(args.stones, p, rootPla, passAliveArea)
          ) {
            setBonus(p, -ROOT_ENDING_BONUS_POINTS * ((plaOwnership - extreme) / tail));
          }
        }
      }
    }
    if (hasButton) setBonus(PASS_MOVE, -ROOT_ENDING_BONUS_POINTS * 0.5);
  } else {
    // Territory scoring: discourage passing so that dame get filled first, and
    // discourage pointless threats inside settled territory just the same.
    setBonus(PASS_MOVE, -ROOT_ENDING_BONUS_POINTS * (2.0 / 3.0));
    if (args.koPoint < 0) {
      for (let p = 0; p < BOARD_AREA; p++) {
        if ((args.stones[p] as StoneColor) !== EMPTY) continue;
        const plaOwnership = rootPla === BLACK ? ownership[p]! : -ownership[p]!;
        if (plaOwnership <= -extreme) {
          setBonus(p, -ROOT_ENDING_BONUS_POINTS * ((-extreme - plaOwnership) / tail));
        } else if (plaOwnership >= extreme) {
          if (
            !isAdjacentToColor(args.stones, p, opp) &&
            !isNonPassAliveSelfConnection(args.stones, p, rootPla, passAliveArea)
          ) {
            setBonus(p, -ROOT_ENDING_BONUS_POINTS * ((plaOwnership - extreme) / tail));
          }
        }
      }
    }
  }

  return any ? bonuses : null;
}

/**
 * KataGo Search::getScoreUtilityDiff: what pretending white scored `whiteDelta`
 * more points does to the utility. Returned black-perspective, since that is the
 * frame utilities live in here.
 */
function scoreUtilityDiffBlack(
  blackScoreMean: number,
  blackScoreMeanSq: number,
  whiteDelta: number,
  recentScoreCenter: number
): number {
  if (whiteDelta === 0) return 0;
  const whiteScoreMean = -blackScoreMean;
  const whiteScoreStdev = getScoreStdev(whiteScoreMean, blackScoreMeanSq);
  const sqrtBoardArea = getSqrtBoardArea();

  const staticDiff =
    expectedWhiteScoreValue({
      whiteScoreMean: whiteScoreMean + whiteDelta,
      whiteScoreStdev,
      center: 0.0,
      scale: 2.0,
      sqrtBoardArea,
    }) -
    expectedWhiteScoreValue({ whiteScoreMean, whiteScoreStdev, center: 0.0, scale: 2.0, sqrtBoardArea });

  const dynamicDiff =
    DYNAMIC_SCORE_UTILITY_FACTOR === 0
      ? 0
      : expectedWhiteScoreValue({
          whiteScoreMean: whiteScoreMean + whiteDelta,
          whiteScoreStdev,
          center: recentScoreCenter,
          scale: DYNAMIC_SCORE_CENTER_SCALE,
          sqrtBoardArea,
        }) -
        expectedWhiteScoreValue({
          whiteScoreMean,
          whiteScoreStdev,
          center: recentScoreCenter,
          scale: DYNAMIC_SCORE_CENTER_SCALE,
          sqrtBoardArea,
        });

  const whiteDiff = staticDiff * STATIC_SCORE_UTILITY_FACTOR + dynamicDiff * DYNAMIC_SCORE_UTILITY_FACTOR;
  return -whiteDiff;
}

/**
 * KataGo Search::getExploreSelectionValue and getExploreSelectionValueInverse
 * (cpp/search/searchexplorehelpers.cpp). Utility is black-perspective in this
 * port where KataGo's is white-perspective, so the player sign is flipped.
 */
function exploreSelectionValue(
  scaling: number,
  prior: number,
  childWeight: number,
  childUtility: number,
  pla: StoneColor
): number {
  const explore = (scaling * prior) / (1.0 + childWeight);
  return explore + (pla === BLACK ? childUtility : -childUtility);
}

function exploreSelectionValueInverse(
  value: number,
  scaling: number,
  prior: number,
  childUtility: number,
  pla: StoneColor
): number {
  const valueComponent = pla === BLACK ? childUtility : -childUtility;
  const exploreComponent = value - valueComponent;
  if (exploreComponent <= 0) return 1e100;
  const childWeight = (scaling * prior) / exploreComponent - 1;
  return childWeight < 0 ? 0 : childWeight;
}

type PlaySelectionValues = {
  values: Float64Array; // per edge index, KataGo's playSelectionValue
  lcb: Float64Array; // per edge index, from the player-to-move's perspective
  radius: Float64Array; // per edge index
};

/**
 * KataGo Search::getPlaySelectionValues (cpp/search/searchresults.cpp).
 *
 * Every visit carries weight 1 in this port, so weightSum and weightSqSum are
 * both the visit count and the effective sample size is just the visits.
 */
function computePlaySelectionValues(
  node: Node,
  isRoot: boolean,
  endingBonus: Float64Array | null = null,
  recentScoreCenter = 0,
  /** KataGo's shouldSuppressPass: passing is off the table at this node. */
  suppressPass = false,
  forReporting = false
): PlaySelectionValues | null {
  const moves = node.moves;
  if (!moves || moves.length === 0) return null;
  const priors = node.priors!;
  const isSuppressedPass = (i: number): boolean => suppressPass && moves[i]! === PASS_MOVE;

  const pla = node.playerToMove;
  const n = moves.length;
  const values = new Float64Array(n);
  const lcb = new Float64Array(n);
  const radius = new Float64Array(n);

  const utilityRangeRadius = WIN_LOSS_UTILITY_FACTOR + STATIC_SCORE_UTILITY_FACTOR + DYNAMIC_SCORE_UTILITY_FACTOR;
  const zeroVisitRadius = 2.0 * utilityRangeRadius * LCB_STDEVS;
  const rootEndingBonus = isRoot ? endingBonus : null;

  /** Child utility including the root ending bonus, as KataGo applies it. */
  const utilityWithBonus = (child: Node, move: number): number => {
    const utility = child.utilityAvg;
    if (!rootEndingBonus) return utility;
    const bonus = rootEndingBonus[move]!;
    if (bonus === 0) return utility;
    return utility + scoreUtilityDiffBlack(child.scoreMeanAvg, child.scoreMeanSqAvg, bonus, recentScoreCenter);
  };

  let anyVisitedChild = false;
  for (let i = 0; i < n; i++) {
    const child = childAt(node, i);
    const visits = child ? child.visits : 0;
    values[i] = child && visits > 0 && !isSuppressedPass(i) ? edgeChildWeight(child, edgeVisitsAt(node, i)) : 0;
    if (visits > 0 && values[i]! > 0) anyVisitedChild = true;
    lcb[i] = -zeroVisitRadius;
    radius[i] = zeroVisitRadius;
  }
  if (!anyVisitedChild) return null;

  // The most stably explored child, before LCB. A little weight on raw policy, and
  // one visit's worth discounted because the most recent visit is overweighted.
  let nonLcbBestIdx = 0;
  let nonLcbBestChildWeight = -1e30;
  {
    let maxGoodness = -1e30;
    for (let i = 0; i < n; i++) {
      if (isSuppressedPass(i)) continue;
      const weight = values[i]!;
      const visits = childAt(node, i)?.visits ?? 0;
      const goodness = (weight * Math.max(0, visits - 1)) / Math.max(1, visits) + 2.0 * priors[i]!;
      if (goodness > maxGoodness) {
        maxGoodness = goodness;
        nonLcbBestChildWeight = weight;
        nonLcbBestIdx = i;
      }
    }
  }

  // Root only: take back weight from children that in retrospect got more visits
  // than the final explore selection values justify.
  if (isRoot) {
    const bestChild = childAt(node, nonLcbBestIdx);
    const bestEdgeVisits = edgeVisitsAt(node, nonLcbBestIdx);
    if (bestChild && bestChild.visits > 0 && bestEdgeVisits > 0) {
      // policyProbMassVisited is irrelevant here: it only feeds the FPU value,
      // which is unused because every child considered below has visits.
      const stats = computeParentSelectionStats(node, true, false, 1.0);
      const scaling = stats.scaling;
      const bestChildUtility = utilityWithBonus(bestChild, moves[nonLcbBestIdx]!);
      const bestChildExploreSelectionValue = exploreSelectionValue(
        scaling,
        priors[nonLcbBestIdx]!,
        edgeChildWeight(bestChild, bestEdgeVisits),
        bestChildUtility,
        pla
      );
      for (let i = 0; i < n; i++) {
        if (i === nonLcbBestIdx) continue;
        const child = childAt(node, i);
        const edgeVisits = edgeVisitsAt(node, i);
        if (!child || child.visits <= 0 || edgeVisits <= 0 || isSuppressedPass(i)) {
          values[i] = 0;
          continue;
        }
        const childUtility = utilityWithBonus(child, moves[i]!);
        const retrospectivelyWanted = exploreSelectionValueInverse(
          bestChildExploreSelectionValue,
          scaling,
          priors[i]!,
          childUtility,
          pla
        );
        const childWeight = edgeChildWeight(child, edgeVisits);
        values[i] = Math.ceil(childWeight > retrospectivelyWanted ? retrospectivelyWanted : childWeight);
      }
    }
  }

  // Search::getPrunedNodeValues explicitly disables LCB for reporting.
  if (forReporting) return { values, lcb, radius };

  // KataGo Search::getSelfUtilityLCBAndRadius.
  for (let i = 0; i < n; i++) {
    const child = childAt(node, i);
    if (!child || child.visits <= 0) continue;

    const edgeVisits = edgeVisitsAt(node, i);
    let weightSum = edgeChildWeight(child, edgeVisits);
    let weightSqSum = edgeChildWeightSq(child, edgeVisits);
    if (weightSum <= 0 || weightSqSum <= 0) continue;
    let ess = (weightSum * weightSum) / weightSqSum;

    const utilityAvg = child.utilityAvg;
    let utilitySqAvg = child.utilitySqAvg;

    // A small prior that the variance is as large as it can be, so that the
    // radius stays sane at tiny sample sizes without a T distribution.
    const priorWeight = weightSum / (ess * ess * ess);
    utilitySqAvg = Math.max(utilitySqAvg, utilityAvg * utilityAvg + 1e-8);
    utilitySqAvg =
      (utilitySqAvg * weightSum + (utilitySqAvg + utilityRangeRadius * utilityRangeRadius) * priorWeight) /
      (weightSum + priorWeight);
    weightSum += priorWeight;
    weightSqSum += priorWeight * priorWeight;
    ess = (weightSum * weightSum) / weightSqSum;

    const utilityForSelf = utilityWithBonus(child, moves[i]!);
    const selfUtility = pla === BLACK ? utilityForSelf : -utilityForSelf;
    const utilityVariance = utilitySqAvg - utilityAvg * utilityAvg;
    const estimateStdev = Math.sqrt(Math.max(0, utilityVariance / ess));
    const childRadius = estimateStdev * LCB_STDEVS;

    radius[i] = childRadius;
    lcb[i] = selfUtility - childRadius;
  }

  if (USE_LCB_FOR_SELECTION) {
    let bestLcb = -1e10;
    let bestLcbIndex = -1;
    for (let i = 0; i < n; i++) {
      const weight = values[i]!;
      if (weight > 0 && weight >= MIN_VISIT_PROP_FOR_LCB * nonLcbBestChildWeight) {
        if (lcb[i]! > bestLcb) {
          bestLcb = lcb[i]!;
          bestLcbIndex = i;
        }
      }
    }
    if (bestLcbIndex >= 0) {
      // The best-LCB move gets enough weight to beat every other child.
      let adjustedWeight = values[bestLcbIndex]!;
      for (let i = 0; i < n; i++) {
        if (i === bestLcbIndex) continue;
        const excessValue = bestLcb - lcb[i]!;
        if (excessValue < 0) continue;
        const childRadius = radius[i]!;
        // How many times wider would the radius have to be before this move's LCB
        // would win? Capped so no move can gain more than a factor of 5.
        const radiusFactor = (childRadius + excessValue) / (childRadius + 0.2 * excessValue);
        const lbound = radiusFactor * radiusFactor * values[i]!;
        if (lbound > adjustedWeight) adjustedWeight = lbound;
      }
      values[bestLcbIndex] = adjustedWeight;
    }
  }

  return { values, lcb, radius };
}

/**
 * KataGo's winrate-scale LCB hack (PlayUtils::getHackedLCBForWinrate): the real
 * LCB is on utility, so the radius is rescaled by how much winrate matters in it.
 */
const LCB_WINRATE_RADIUS_SCALE =
  0.5 * (WIN_LOSS_UTILITY_FACTOR / (WIN_LOSS_UTILITY_FACTOR + STATIC_SCORE_UTILITY_FACTOR + DYNAMIC_SCORE_UTILITY_FACTOR + 1e-20));

/** Gives a test node one candidate per entry, move `i` for entry `i`, each with its child. */
function setCandidatesForTest(node: Node, entries: Array<{ prior: number; child: Node; edgeVisits: number }>): void {
  node.moves = Int16Array.from(entries, (_, i) => i);
  node.priors = Float64Array.from(entries, (e) => e.prior);
  node.children = null;
  node.edgeVisits = null;
  entries.forEach((e, i) => setChild(node, i, e.child, e.edgeVisits));
}

/**
 * Test seam: aggregates a parent's stats from plain child numbers through the real
 * recompute path, so the weighting can be checked without a network.
 */
export function recomputeNodeStatsForTest(args: {
  playerToMove: 'black' | 'white';
  own: {
    value: number;
    scoreLead: number;
    scoreMean: number;
    scoreMeanSq: number;
    utility: number;
    weight?: number;
    noResult?: number;
  };
  children: Array<{
    prior: number;
    visits: number;
    /** The parent's edge visits, which default to the child's own visit count. */
    edgeVisits?: number;
    weightSum?: number;
    weightSqSum?: number;
    value: number;
    noResult?: number;
    scoreLead: number;
    scoreMean: number;
    scoreMeanSq: number;
    utility: number;
    utilitySq?: number;
  }>;
}): {
  weightSum: number;
  weightSqSum: number;
  valueAvg: number;
  scoreLeadAvg: number;
  scoreMeanAvg: number;
  scoreMeanSqAvg: number;
  utilityAvg: number;
  utilitySqAvg: number;
  noResultAvg: number;
} {
  const pla = args.playerToMove === 'black' ? BLACK : WHITE;
  const node = new Node(pla);
  node.nnValue = args.own.value;
  node.nnNoResult = args.own.noResult ?? 0;
  node.nnScoreLead = args.own.scoreLead;
  node.nnScoreMean = args.own.scoreMean;
  node.nnScoreMeanSq = args.own.scoreMeanSq;
  node.nnUtility = args.own.utility;
  node.nnWeight = args.own.weight ?? 1;
  setCandidatesForTest(
    node,
    args.children.map((c) => {
      const child = new Node(pla === BLACK ? WHITE : BLACK);
      child.visits = c.visits;
      child.weightSum = c.weightSum ?? c.visits;
      child.weightSqSum = c.weightSqSum ?? c.visits;
      child.valueAvg = c.value;
      child.noResultAvg = c.noResult ?? 0;
      child.scoreLeadAvg = c.scoreLead;
      child.scoreMeanAvg = c.scoreMean;
      child.scoreMeanSqAvg = c.scoreMeanSq;
      child.utilityAvg = c.utility;
      child.utilitySqAvg = c.utilitySq ?? c.utility * c.utility;
      return { prior: c.prior, child, edgeVisits: c.edgeVisits ?? c.visits };
    })
  );
  node.visits = 1 + args.children.reduce((n, c) => n + c.visits, 0);
  recomputeNodeStats(node);
  return {
    weightSum: node.weightSum,
    weightSqSum: node.weightSqSum,
    valueAvg: node.valueAvg,
    scoreLeadAvg: node.scoreLeadAvg,
    scoreMeanAvg: node.scoreMeanAvg,
    scoreMeanSqAvg: node.scoreMeanSqAvg,
    utilityAvg: node.utilityAvg,
    utilitySqAvg: node.utilitySqAvg,
    noResultAvg: node.noResultAvg,
  };
}

/**
 * Test seam: builds a node below the root from plain numbers and returns the
 * candidate index selectEdge picks, either with its usual shortcut over untried
 * candidates or scoring every one.
 */
export function selectEdgeForTest(args: {
  playerToMove: 'black' | 'white';
  parent: { visits: number; weightSum: number; utilityAvg: number; utilitySqAvg: number; nnUtility: number };
  /** In expansion order: by prior, best first, the pass last. */
  candidates: Array<{
    move: number;
    prior: number;
    child?: { visits: number; weightSum: number; utilityAvg: number; inFlight: number; edgeVisits: number };
  }>;
  avoidMoveUntil?: Int32Array | null;
  depth?: number;
  fullScan: boolean;
}): number {
  const pla = args.playerToMove === 'black' ? BLACK : WHITE;
  const node = new Node(pla);
  node.visits = args.parent.visits;
  node.weightSum = args.parent.weightSum;
  node.utilityAvg = args.parent.utilityAvg;
  node.utilitySqAvg = args.parent.utilitySqAvg;
  node.nnUtility = args.parent.nnUtility;
  node.moves = Int16Array.from(args.candidates, (c) => c.move);
  node.priors = Float64Array.from(args.candidates, (c) => c.prior);
  args.candidates.forEach((c, i) => {
    if (!c.child) return;
    const child = new Node(pla === BLACK ? WHITE : BLACK);
    child.visits = c.child.visits;
    child.weightSum = c.child.weightSum;
    child.utilityAvg = c.child.utilityAvg;
    child.inFlight = c.child.inFlight;
    setChild(node, i, child, c.child.edgeVisits);
  });
  return selectEdge(
    node,
    false,
    0,
    new Rand(),
    null,
    0,
    null,
    null,
    args.depth ?? 1,
    args.avoidMoveUntil ?? null,
    { index: -1, countEdgeVisit: true },
    args.fullScan
  ).index;
}

/**
 * Test seam: builds a throwaway node/edge tree from plain numbers and runs the
 * real play-selection code over it, so the LCB math can be checked without a
 * network. Not used by the engine itself.
 */
export function computePlaySelectionValuesForTest(args: {
  playerToMove: 'black' | 'white';
  parentVisits: number;
  parentUtilitySum: number;
  parentUtilitySqSum: number;
  parentNnUtility?: number;
  isRoot: boolean;
  children: Array<{
    prior: number;
    visits: number;
    /** The parent's edge visits, which default to the child's own visit count. */
    edgeVisits?: number;
    utilitySum: number;
    utilitySqSum: number;
    scoreMeanSum?: number;
    scoreMeanSqSum?: number;
  }>;
  endingBonus?: Float64Array | null;
  recentScoreCenter?: number;
}): { values: number[]; lcb: number[]; radius: number[] } | null {
  const pla = args.playerToMove === 'black' ? BLACK : WHITE;
  const node = new Node(pla);
  node.visits = args.parentVisits;
  node.weightSum = args.parentVisits;
  node.weightSqSum = args.parentVisits;
  node.utilityAvg = args.parentVisits > 0 ? args.parentUtilitySum / args.parentVisits : 0;
  node.utilitySqAvg = args.parentVisits > 0 ? args.parentUtilitySqSum / args.parentVisits : 0;
  node.nnUtility = args.parentNnUtility ?? null;
  setCandidatesForTest(
    node,
    args.children.map((c) => {
      const child = new Node(pla === BLACK ? WHITE : BLACK);
      child.visits = c.visits;
      child.weightSum = c.visits;
      child.weightSqSum = c.visits;
      child.utilityAvg = c.visits > 0 ? c.utilitySum / c.visits : 0;
      child.utilitySqAvg = c.visits > 0 ? c.utilitySqSum / c.visits : 0;
      child.scoreMeanAvg = c.visits > 0 ? (c.scoreMeanSum ?? 0) / c.visits : 0;
      child.scoreMeanSqAvg = c.visits > 0 ? (c.scoreMeanSqSum ?? 0) / c.visits : 0;
      return { prior: c.prior, child, edgeVisits: c.edgeVisits ?? c.visits };
    })
  );
  const result = computePlaySelectionValues(
    node,
    args.isRoot,
    args.endingBonus ?? null,
    args.recentScoreCenter ?? 0
  );
  if (!result) return null;
  return {
    values: Array.from(result.values),
    lcb: Array.from(result.lcb),
    radius: Array.from(result.radius),
  };
}

type CandidateRow = {
  child: Node;
  move: number;
  visits: number;
  winRate: number;
  scoreLead: number;
  scoreSelfplay: number;
  scoreStdev: number;
  prior: number;
  playSelectionValue: number;
  edgeVisits: number; // what this parent paid for, which visits can exceed
  noResultValue: number; // chance this move's subtree ends with no result
  weight: number; // the child's own weight
  edgeWeight: number; // the share of it this edge bought
  utility: number; // child utilityAvg, from black's perspective
  lcbSelf: number; // utility LCB from the player-to-move's perspective
  radius: number;
};

type AnalysisPayloadMove = {
  x: number;
  y: number;
  winRate: number;
  winRateLost: number;
  scoreLead: number;
  scoreSelfplay: number;
  scoreStdev: number;
  visits: number;
  /**
   * KataGo's edgeVisits: what the parent invested in this move. `visits` counts the
   * child node itself, which can be more when human SL exploration or a graph search
   * transposition brought other lines to the same position.
   */
  edgeVisits: number;
  /**
   * KataGo's noResultValue: how likely this move's subtree is to end with no result
   * at all, which only rules without superko allow.
   */
  noResultValue: number;
  /** Total weight behind the child, and the share of it this edge bought. */
  weight: number;
  edgeWeight: number;
  pointsLost: number;
  relativePointsLost: number;
  order: number;
  prior: number;
  pv: string[];
  pvVisits: number[];
  /** Visits this line paid for, which unlike pvVisits never rises along the PV. */
  pvEdgeVisits: number[];
  lcb: number;
  utilityLcb: number;
  playSelectionValue: number;
  /** KataGo's utilityAvg for this child, from black's perspective. */
  utility: number;
  /** Set when this move is a symmetric copy of the move that was actually searched. */
  isSymmetryOf?: { x: number; y: number };
  /** How likely a human of the configured rank is to play this move, if known. */
  humanPrior?: number;
  ownership?: FloatArray;
  ownershipStdev?: FloatArray;
};

/**
 * Per-child stats plus KataGo play selection values for a searched root, sorted
 * the way KataGo sorts analysis data.
 */
function collectRootCandidateRows(
  rootNode: Node,
  endingBonus: Float64Array | null = null,
  recentScoreCenter = 0,
  suppressPass = false
): CandidateRow[] {
  const selection = computePlaySelectionValues(rootNode, true, endingBonus, recentScoreCenter, suppressPass);
  const rows: CandidateRow[] = [];

  const tried = triedCount(rootNode);
  for (let i = 0; i < tried; i++) {
    const child = rootNode.children![i]!;
    if (!child || child.visits <= 0) continue;
    const edgeVisits = rootNode.edgeVisits![i]!;
    const q = child.valueAvg;
    const winRate = (q + 1) * 0.5;
    const scoreLead = child.scoreLeadAvg;
    const scoreSelfplay = child.scoreMeanAvg;
    const scoreMeanSq = child.scoreMeanSqAvg;
    const scoreStdev = Math.sqrt(Math.max(0, scoreMeanSq - scoreSelfplay * scoreSelfplay));
    rows.push({
      child,
      move: rootNode.moves![i]!,
      visits: child.visits,
      winRate,
      scoreLead,
      scoreSelfplay,
      scoreStdev,
      prior: rootNode.priors![i]!,
      playSelectionValue: selection ? selection.values[i]! : child.visits,
      edgeVisits,
      noResultValue: child.noResultAvg,
      weight: child.weightSum,
      edgeWeight: edgeChildWeight(child, edgeVisits),
      utility: child.utilityAvg,
      lcbSelf: selection ? selection.lcb[i]! : 0,
      radius: selection ? selection.radius[i]! : 0,
    });
  }

  rows.sort(compareCandidateRows);
  return rows;
}

/** Turns sorted candidate rows into the analysis payload's move list. */
function buildAnalysisMoves(args: {
  rows: CandidateRow[];
  topK: number;
  pvDepth: number;
  currentPlayer: Player;
  rootWinRate: number;
  rootScoreLead: number;
  includeMovesOwnership: boolean;
  cloneBuffers: boolean;
  rootSymmetries?: number[];
  roiMask?: Uint8Array | null;
  /** PVs already built for these root candidates, by child. */
  pvCache: WeakMap<Node, PvCache>;
}): AnalysisPayloadMove[] {
  const { rows, rootWinRate, rootScoreLead } = args;
  const topRows = rows.length > args.topK ? rows.slice(0, args.topK) : rows;
  const best = topRows[0] ?? null;
  const bestScoreLead = best ? best.scoreLead : rootScoreLead;
  const sign = args.currentPlayer === 'black' ? 1 : -1;

  const built = topRows.map((m, i) => {
    const pointsLost = sign * (rootScoreLead - m.scoreLead);
    const relativePointsLost = sign * (bestScoreLead - m.scoreLead);
    const winRateLost = sign * (rootWinRate - m.winRate);

    const x = m.move === PASS_MOVE ? -1 : m.move % BOARD_SIZE;
    const y = m.move === PASS_MOVE ? -1 : (m.move / BOARD_SIZE) | 0;

    const pv = getPvForEdge(m.child, m.move, m.edgeVisits, args.pvDepth, args.pvCache);
    const pvMoves = pv.moves;
    // KataGo reports lcb on the winrate scale and utilityLcb on the utility scale;
    // both are black-perspective here, like every other number in this payload.
    const lcb = m.winRate - sign * m.radius * LCB_WINRATE_RADIUS_SCALE;
    const utilityLcb = sign * m.lcbSelf;

    return {
      x,
      y,
      winRate: m.winRate,
      winRateLost,
      scoreLead: m.scoreLead,
      scoreSelfplay: m.scoreSelfplay,
      scoreStdev: m.scoreStdev,
      visits: m.visits,
      edgeVisits: m.edgeVisits,
      noResultValue: m.noResultValue,
      weight: m.weight,
      edgeWeight: m.edgeWeight,
      pointsLost,
      relativePointsLost,
      order: i,
      prior: m.prior,
      move: m.move,
      pvMoves,
      pv: pvMoves.map(moveToGtp),
      pvVisits: pv.pvVisits,
      pvEdgeVisits: pv.pvEdgeVisits,
      lcb,
      utilityLcb,
      playSelectionValue: m.playSelectionValue,
      utility: m.utility,
      ...(args.includeMovesOwnership && m.child.ownership ? averageTreeOwnership(m.child) : {}),
    };
  });

  const symmetries = args.rootSymmetries ?? [0];
  if (symmetries.length <= 1) {
    return built.map((row) => {
      const { move, pvMoves, ...rest } = row;
      void move;
      void pvMoves;
      return rest;
    });
  }

  // KataGo's duplicateForSymmetries: the search only looked at one copy of each
  // symmetric move, so put the copies back with their variations mapped over.
  const map = getSymPosMap();
  const roiMask = args.roiMask ?? null;
  const transformGrid = (values: FloatArray | undefined, sym: number) => {
    if (!values || !sym) return values;
    const transformed = new Float32Array(BOARD_AREA);
    for (let i = 0; i < BOARD_AREA; i++) transformed[map[sym * BOARD_AREA + i]!] = values[i]!;
    return transformed;
  };
  const seen = new Set<number>();
  const out: AnalysisPayloadMove[] = [];
  for (const row of built) {
    const { move, pvMoves, ...base } = row;
    for (const sym of symmetries) {
      const symMove = move === PASS_MOVE ? PASS_MOVE : map[sym * BOARD_AREA + move]!;
      if (seen.has(symMove)) continue;
      if (roiMask && symMove !== PASS_MOVE && roiMask[symMove] === 0) continue;
      seen.add(symMove);
      const symPv = sym === 0 ? pvMoves : pvMoves.map((mv) => (mv === PASS_MOVE ? mv : map[sym * BOARD_AREA + mv]!));
      out.push({
        ...base,
        ownership: transformGrid(base.ownership, sym),
        ownershipStdev: transformGrid(base.ownershipStdev, sym),
        x: symMove === PASS_MOVE ? -1 : symMove % BOARD_SIZE,
        y: symMove === PASS_MOVE ? -1 : (symMove / BOARD_SIZE) | 0,
        pv: sym === 0 ? base.pv : symPv.map(moveToGtp),
        isSymmetryOf:
          sym === 0 || move === PASS_MOVE
            ? undefined
            : { x: move % BOARD_SIZE, y: (move / BOARD_SIZE) | 0 },
      });
    }
  }
  out.forEach((m, i) => (m.order = i));
  return out;
}

/** KataGo AnalysisData operator< (cpp/search/analysisdata.cpp). Negative = a first. */
function compareCandidateRows(
  a: { visits: number; playSelectionValue: number; prior: number },
  b: { visits: number; playSelectionValue: number; prior: number }
): number {
  if (a.visits > 0 && b.visits === 0) return -1;
  if (b.visits > 0 && a.visits === 0) return 1;
  if (a.playSelectionValue !== b.playSelectionValue) return b.playSelectionValue - a.playSelectionValue;
  if (a.visits !== b.visits) return b.visits - a.visits;
  return b.prior - a.prior;
}

function moveToGtp(move: number): string {
  if (move === PASS_MOVE) return 'pass';
  return formatGtpMove(move % BOARD_SIZE, (move / BOARD_SIZE) | 0, BOARD_SIZE);
}

/**
 * KataGo's appendPV reports two counts per PV move: the node's own visits, which
 * under graph search can exceed its parent's because other lines reached it too,
 * and the edge visits this line actually paid for, which cannot.
 */
function buildPv(
  child: Node,
  move: number,
  edgeVisits: number,
  maxDepth: number
): { moves: number[]; pvVisits: number[]; pvEdgeVisits: number[] } {
  const pvMoves: number[] = [move];
  const pvVisits: number[] = [child.visits];
  const pvEdgeVisits: number[] = [edgeVisits];
  let node: Node | null = child;
  let depth = 1;

  // KataGo's appendPV walks play selection values, not raw visits, so the PV
  // agrees with the LCB-adjusted move it reports at every depth.
  while (node && candidateCount(node) > 0 && depth < maxDepth) {
    const selection = computePlaySelectionValues(node, false);
    if (!selection) break;
    let best = -1;
    let bestValue = 0;
    const count = candidateCount(node);
    for (let i = 0; i < count; i++) {
      const value = selection.values[i]!;
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    if (best < 0 || bestValue <= 0) break;
    const bestChild = childAt(node, best);
    pvMoves.push(node.moves![best]!);
    pvVisits.push(bestChild?.visits ?? 0);
    pvEdgeVisits.push(edgeVisitsAt(node, best));
    node = bestChild;
    depth++;
  }

  return { moves: pvMoves, pvVisits, pvEdgeVisits };
}

function getPvForEdge(
  child: Node,
  move: number,
  edgeVisits: number,
  maxDepth: number,
  cacheByChild: WeakMap<Node, PvCache>
): { moves: number[]; pvVisits: number[]; pvEdgeVisits: number[] } {
  const visits = child.visits;
  const cache = cacheByChild.get(child);
  if (cache && cache.visits === visits && cache.depth === maxDepth) return cache;
  const built = buildPv(child, move, edgeVisits, maxDepth);
  const cached = {
    visits,
    depth: maxDepth,
    moves: built.moves,
    pvVisits: built.pvVisits,
    pvEdgeVisits: built.pvEdgeVisits,
  };
  cacheByChild.set(child, cached);
  return cached;
}

export class MctsSearch {
  readonly model: KataGoModelV8Tf;
  readonly ownershipMode: OwnershipMode;
  readonly maxChildren: number;
  private currentPlayer: Player;
  readonly komi: number;
  readonly rules: GameRules;
  readonly nnRandomize: boolean;
  readonly conservativePass: boolean;
  readonly wideRootNoise: number;
  readonly playoutDoublingAdvantage: number;
  readonly playoutDoublingAdvantagePla: Player;
  readonly rootSymmetrySamples: number;
  private readonly rootEvalBudgetMs: number | undefined;
  private readonly nnCache: NnCache | null;
  private readonly outputScaleMultiplier: number;

  private rootStones: Uint8Array<ArrayBuffer>;
  private rootKoPoint: number;
  private rootPrevStones: Uint8Array<ArrayBuffer>;
  private rootPrevKoPoint: number;
  private rootMoves: RecentMove[];
  private rootBalance: number;
  private readonly focus?: import('./tuning').SearchFocus;
  private rootHistory: SuperkoHistory | null;
  private rootLibertyMap: Uint8Array;
  private rootPrevLibertyMap: Uint8Array;

  private rootNode: Node;
  private rootPolicy: Float32Array; // len 362
  private rootOwnership: Float32Array; // len 361
  private recentScoreCenter: number;
  private readonly rand: Rand;

  private jobStonesScratch = new Uint8Array(0);
  private jobPrevStonesScratch = new Uint8Array(0);
  private jobPrevPrevStonesScratch = new Uint8Array(0);
  private jobLibertyMapScratch = new Uint8Array(0);
  private jobPrevLibertyMapScratch = new Uint8Array(0);
  private jobPrevPrevLibertyMapScratch = new Uint8Array(0);
  private jobRecentMovesScratch: RecentMove[][] = [];
  private lastCancellationYieldAt = 0;
  private libertyMapStack: Uint8Array[] = [];
  private libertySeedsScratch = new Int16Array(BOARD_AREA * 5);
  private treeOwnershipCache: { visits: number; ownership: Float32Array; ownershipStdev: Float32Array; timestamp: number } | null = null;
  /** PVs reported for the current root's candidates, rebuilt when a child's visits change. */
  private pvCache = new WeakMap<Node, PvCache>();
  private rootSymmetries: number[];
  private roiMask: Uint8Array | null;
  private rootEndingBonus: Float64Array | null;
  private forcedRootMoves: Uint8Array | null;
  /**
   * KataGo humanSLRootExploreProb*: how often a playout leaves the root by the
   * human policy instead of the net's. Null when the caller asked for neither.
   */
  private humanExplore: HumanExploreParams | null;
  /** What `create` was given for the human moves, for a re-root to apply again. */
  private readonly humanMoveCount: number;
  private readonly humanExploreProbs: HumanExploreProbs;
  /**
   * KataGo ignorePreRootHistory, which its analysis engine turns on by default: the
   * network sees no moves from before the root, only the ones the search itself
   * played. Analysis then judges the position rather than the path that reached it.
   */
  private readonly ignorePreRootHistory: boolean;
  /**
   * KataGo enablePassingHacks, on by default for its analysis setup: a side that is
   * losing is not told that passing would end the game, so it keeps looking for
   * something better instead of conceding the score it stands to lose by.
   */
  private readonly enablePassingHacks: boolean;
  /**
   * KataGo's node table: the position hash of every node in the tree, so a position
   * the search reaches a second way is recognised instead of duplicated.
   */
  private readonly useGraphSearch: boolean = USE_GRAPH_SEARCH;
  /** KataGo rootPolicyTemperature and rootPolicyTemperatureEarly, before interpolation. */
  private readonly fillDameBeforePass: boolean;
  /**
   * KataGo avoidMoveUntilByLocBlack / White: the ply before which each move is off
   * limits for that player, indexed by move with BOARD_AREA for the pass.
   */
  private readonly avoidMoveUntilBlack: Int32Array | null;
  private readonly avoidMoveUntilWhite: Int32Array | null;
  private readonly rootPolicyTemperature: number;
  private readonly rootPolicyTemperatureEarly: number;
  private readonly transpositionTable = new Map<bigint, Node>();
  private readonly rootGraphHash = new Int32Array(2);
  private readonly graphHashScratch = new Int32Array(2);
  private buttonBonus = 0;
  private rootConsecutivePasses = 0;
  /** KataGo rootInfo's raw* fields: the network's own read of the root, unsearched. */
  private rootRaw = {
    winRate: 0.5,
    scoreLead: 0,
    scoreSelfplay: 0,
    scoreSelfplayStdev: 0,
    noResultProb: 0,
    stWrError: -1,
    stScoreError: -1,
    varTimeLeft: -1,
  };
  /** How often a transposition was found. Reported for tests and diagnostics. */
  private transpositionHits = 0;
  private readonly subtreeBiasTable = new SubtreeBiasTable();
  private readonly rootSymmetryPruning: boolean;

  private constructor(args: {
    model: KataGoModelV8Tf;
    ownershipMode: OwnershipMode;
    maxChildren: number;
    currentPlayer: Player;
    komi: number;
    rules: GameRules;
    nnRandomize: boolean;
    conservativePass: boolean;
    wideRootNoise: number;
    playoutDoublingAdvantage: number;
    playoutDoublingAdvantagePla: Player;
    rootSymmetrySamples: number;
    rootEvalBudgetMs: number | undefined;
    nnCache: NnCache | null;
    rootStones: Uint8Array<ArrayBuffer>;
    rootKoPoint: number;
    rootPrevStones: Uint8Array<ArrayBuffer>;
    rootPrevKoPoint: number;
    rootMoves: RecentMove[];
    rootBalance: number;
    focus?: import('./tuning').SearchFocus;
    rootHistory: SuperkoHistory | null;
    rootNode: Node;
    rootLibertyMap: Uint8Array;
    rootPrevLibertyMap: Uint8Array;
    rootPolicy: Float32Array;
    rootOwnership: Float32Array;
    recentScoreCenter: number;
    rand: Rand;
    outputScaleMultiplier: number;
    rootSymmetries: number[];
    roiMask: Uint8Array | null;
    rootSymmetryPruning: boolean;
    rootEndingBonus: Float64Array | null;
    forcedRootMoves: Uint8Array | null;
    humanExplore: HumanExploreParams | null;
    humanMoveCount: number;
    humanExploreProbs: HumanExploreProbs;
    ignorePreRootHistory: boolean;
    enablePassingHacks: boolean;
    useGraphSearch: boolean;
    fillDameBeforePass: boolean;
    avoidMoveUntilBlack: Int32Array | null;
    avoidMoveUntilWhite: Int32Array | null;
    rootRaw: {
      winRate: number;
      scoreLead: number;
      scoreSelfplay: number;
      scoreSelfplayStdev: number;
      noResultProb: number;
      stWrError: number;
      stScoreError: number;
      varTimeLeft: number;
    };
    rootPolicyTemperature: number;
    rootPolicyTemperatureEarly: number;
  }) {
    this.model = args.model;
    this.ownershipMode = args.ownershipMode;
    this.maxChildren = args.maxChildren;
    this.currentPlayer = args.currentPlayer;
    this.komi = args.komi;
    this.rules = args.rules;
    this.nnRandomize = args.nnRandomize;
    this.conservativePass = args.conservativePass;
    this.wideRootNoise = args.wideRootNoise;
    this.playoutDoublingAdvantage = args.playoutDoublingAdvantage;
    this.playoutDoublingAdvantagePla = args.playoutDoublingAdvantagePla;
    this.rootSymmetrySamples = args.rootSymmetrySamples;
    this.rootEvalBudgetMs = args.rootEvalBudgetMs;
    this.nnCache = args.nnCache;

    this.rootStones = args.rootStones;
    this.rootKoPoint = args.rootKoPoint;
    this.rootPrevStones = args.rootPrevStones;
    this.rootPrevKoPoint = args.rootPrevKoPoint;
    this.rootMoves = args.rootMoves;
    this.rootBalance = args.rootBalance;
    this.focus = args.focus;
    this.rootHistory = args.rootHistory;

    this.rootNode = args.rootNode;
    this.rootLibertyMap = args.rootLibertyMap;
    this.rootPrevLibertyMap = args.rootPrevLibertyMap;
    this.rootPolicy = args.rootPolicy;
    this.rootOwnership = args.rootOwnership;
    this.recentScoreCenter = args.recentScoreCenter;
    this.rand = args.rand;
    this.outputScaleMultiplier = args.outputScaleMultiplier;
    this.rootSymmetries = args.rootSymmetries;
    this.roiMask = args.roiMask;
    this.rootSymmetryPruning = args.rootSymmetryPruning;
    this.rootEndingBonus = args.rootEndingBonus;
    this.forcedRootMoves = args.forcedRootMoves;
    this.humanExplore = args.humanExplore;
    this.humanMoveCount = args.humanMoveCount;
    this.humanExploreProbs = args.humanExploreProbs;
    this.ignorePreRootHistory = args.ignorePreRootHistory;
    this.enablePassingHacks = args.enablePassingHacks;
    this.useGraphSearch = args.useGraphSearch;
    this.fillDameBeforePass = args.fillDameBeforePass;
    this.avoidMoveUntilBlack = args.avoidMoveUntilBlack;
    this.avoidMoveUntilWhite = args.avoidMoveUntilWhite;
    this.rootRaw = args.rootRaw;
    this.rootPolicyTemperature = args.rootPolicyTemperature;
    this.rootPolicyTemperatureEarly = args.rootPolicyTemperatureEarly;
    this.resetGraphSearchState();
  }

  /**
   * Start the node table over and re-hash the root. Everything in the table belongs
   * to the tree that hangs off the current root, so re-rooting has to clear it or a
   * stale entry could graft a position that is no longer reachable back in.
   */
  private resetGraphSearchState(): void {
    this.transpositionTable.clear();
    this.transpositionHits = 0;
    this.rootConsecutivePasses = countConsecutiveEndingPasses(this.rootMoves);
    if (this.rules === 'aga-button') {
      const first = this.rootMoves.findIndex((m) => m.move === PASS_MOVE);
      this.buttonBonus = first < 0 ? 0 : this.rootMoves[first]!.player === 'white' ? 0.5 : -0.5;
      if (first >= 0 && first === this.rootMoves.length - this.rootConsecutivePasses) this.rootConsecutivePasses--;
    }
    computeStateHash(
      this.rootStones,
      this.rootKoPoint,
      this.rootNode.playerToMove,
      this.rootConsecutivePasses,
      this.rootGraphHash,
      this.rootBalance + this.buttonBonus * 2
    );
    this.rootHistory?.reset();
    if (this.rootHistory) {
      this.rootGraphHash[0] ^= this.rootHistory.hash0;
      this.rootGraphHash[1] ^= this.rootHistory.hash1;
    }
  }

  /** How many times the search found a position it had already reached another way. */
  getTranspositionHits(): number {
    return this.transpositionHits;
  }

  /**
   * The size of the tree under the current root: distinct nodes (a transposition
   * counts once), how many of them have been expanded, and how many candidate
   * moves those expansions hold. For memory measurements and diagnostics.
   */
  getTreeStats(): { nodes: number; expandedNodes: number; candidateMoves: number } {
    const seen = new Set<Node>();
    const stack: Node[] = [this.rootNode];
    let expandedNodes = 0;
    let candidateMoves = 0;
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (seen.has(node)) continue;
      seen.add(node);
      if (!node.moves) continue;
      expandedNodes++;
      candidateMoves += node.moves.length;
      for (const child of node.children ?? []) if (child) stack.push(child);
    }
    return { nodes: seen.size, expandedNodes, candidateMoves };
  }

  /**
   * KataGo Search::shouldSuppressPass (cpp/search/searchhelpers.cpp). Under territory
   * scoring, passing is taken off the table while some move that is not deep in the
   * opponent's territory still costs nothing to play, so dame get filled instead of
   * left for the opponent to tidy up.
   */
  private shouldSuppressPass(): boolean {
    if (!this.fillDameBeforePass) return false;
    if (isAreaScoring(this.rules)) return false;
    const ownership = this.ownershipMode === 'none' ? null : this.rootOwnership;
    if (!ownership) return false;
    const root = this.rootNode;
    if (!root.moves) return false;
    const moves = root.moves;
    const tried = triedCount(root);

    const pla = root.playerToMove;
    const sign = pla === BLACK ? 1 : -1;

    let passChild: Node | null = null;
    let passEdgeVisits = 0;
    for (let i = 0; i < tried; i++) {
      const child = root.children![i]!;
      if (moves[i] === PASS_MOVE && child) {
        passChild = child;
        passEdgeVisits = root.edgeVisits![i]!;
        break;
      }
    }
    if (!passChild) return false;
    const passWeight = edgeChildWeight(passChild, passEdgeVisits);
    if (passChild.visits <= 0 || passWeight <= 1e-10) return false;
    const passUtility = sign * passChild.utilityAvg;
    const passScoreMean = sign * passChild.scoreMeanAvg;
    const passLead = sign * passChild.scoreLeadAvg;

    // Ownership is stored from black's perspective, so flip it for white.
    const extreme = 0.95;
    const ownedByPla = (pos: number): number => sign * ownership[pos]!;

    for (let ci = 0; ci < tried; ci++) {
      const child = root.children![ci]!;
      const move = moves[ci]!;
      if (!child || move === PASS_MOVE) continue;

      // A point the opponent all but owns is not dame, unless it touches something
      // this player owns, in which case it is still worth playing.
      const oppOwned = ownedByPla(move) < -extreme;
      if (oppOwned) {
        let adjToPlaOwned = false;
        const nStart = NEIGHBOR_STARTS[move]!;
        const nCount = NEIGHBOR_COUNTS[move]!;
        for (let i = 0; i < nCount; i++) {
          if (ownedByPla(NEIGHBOR_LIST[nStart + i]!) > extreme) {
            adjToPlaOwned = true;
            break;
          }
        }
        if (!adjToPlaOwned) continue;
      }

      const edgeVisits = root.edgeVisits![ci]!;
      const childWeight = edgeChildWeight(child, edgeVisits);
      // Too little of the search behind it to trust the comparison.
      if ((edgeVisits <= 500 && childWeight <= 2 * Math.sqrt(passWeight)) || childWeight <= 1e-10) continue;

      if (
        sign * child.utilityAvg > passUtility - 0.1 &&
        sign * child.scoreMeanAvg > passScoreMean - 0.5 &&
        sign * child.scoreLeadAvg > passLead - 0.5
      ) {
        return true;
      }
    }
    return false;
  }

  /** rootPolicyTemperature for the root's turn number, KataGo's interpolateEarly. */
  private effectiveRootPolicyTemperature(turnNumber: number): number {
    if (this.rootPolicyTemperature === 1 && this.rootPolicyTemperatureEarly === 1) return 1;
    return interpolateEarly({
      halflife: CHOSEN_MOVE_TEMPERATURE_HALFLIFE,
      earlyValue: this.rootPolicyTemperatureEarly,
      value: this.rootPolicyTemperature,
      turnNumber,
      boardWidth: BOARD_SIZE,
      boardHeight: BOARD_SIZE,
    });
  }

  static async create(args: {
    model: KataGoModelV8Tf;
    board: BoardState;
    previousBoard?: BoardState;
    previousPreviousBoard?: BoardState;
    currentPlayer: Player;
    moveHistory: Move[];
    territoryBalance?: number;
    repetitionHistory?: readonly string[];
    komi: number;
    rules: GameRules;
    nnRandomize: boolean;
    conservativePass: boolean;
    maxChildren: number;
    ownershipMode: OwnershipMode;
    wideRootNoise: number;
    /** Doublings of search one colour is treated as having; 0 disables it. */
    playoutDoublingAdvantage?: number;
    playoutDoublingAdvantagePla?: Player;
    /** The most symmetries to average at the root; defaults to one. */
    rootSymmetrySamples?: number;
    /**
     * Average only as many of those symmetries as measured network latency says
     * fit in this many milliseconds (ROOT_EVAL_BUDGET_MS in the worker), on this
     * search's root and every re-root. Without it all of them are averaged.
     */
    rootEvalBudgetMs?: number;
    /**
     * Network outputs to reuse and add to, kept across searches of the same
     * network (nnCacheFor in the worker). Without it every position is evaluated.
     */
    nnCache?: NnCache | null;
    regionOfInterest?: RegionOfInterest | null;
    rootSymmetryPruning?: boolean;
    /** Human SL policy for the root position, used to widen the candidate list. */
    humanPolicy?: ArrayLike<number> | null;
    humanMoveCount?: number;
    /**
     * KataGo humanSLRootExploreProbWeightless / Weightful. Both default to 0, as
     * KataGo's do; its human-bot config sets the weightless one to 0.8.
     */
    focus?: import('./tuning').SearchFocus;
    rootFpuReductionMax?: number;
    humanSlRootExploreProbWeightless?: number;
    humanSlRootExploreProbWeightful?: number;
    /**
     * KataGo ignorePreRootHistory. Defaults to true, as it does for KataGo's
     * analysis engine (Setup::DEFAULT_ANALYSIS_IGNORE_PRE_ROOT_HISTORY).
     */
    ignorePreRootHistory?: boolean;
    /** KataGo enablePassingHacks. Defaults to true, as it does for analysis and GTP. */
    enablePassingHacks?: boolean;
    /** KataGo useGraphSearch. Defaults to true, as it does for everything but distributed. */
    useGraphSearch?: boolean;
    /** KataGo fillDameBeforePass. Only ever bites under territory scoring. */
    fillDameBeforePass?: boolean;
    /**
     * KataGo rootPolicyTemperature: above 1 the root policy is flattened, so the
     * search spreads over more moves. `Early` is the value on move 0, decaying to
     * the other over KataGo's chosenMoveTemperatureHalflife. Both default to 1.
     */
    rootPolicyTemperature?: number;
    rootPolicyTemperatureEarly?: number;
    /**
     * KataGo's defaultSymmetry: which of the eight symmetries to evaluate the root
     * with. Defaults to 0. Only useful for reproducing a recorded run.
     */
    rootSymmetry?: number;
    /**
     * KataGo avoidMoveUntilByLoc, one array per player: the ply before which each
     * move is off limits. Index BOARD_AREA is the pass; zero means no restriction.
     */
    avoidMoveUntilBlack?: Int32Array | null;
    avoidMoveUntilWhite?: Int32Array | null;
    /**
     * Where the root evaluation goes: evaluateBatch, or a search group's joint
     * batch (searchGroup.ts). Only this call uses it; `run` takes its own.
     */
    evaluate?: EvaluateBatchFn;
  }): Promise<MctsSearch> {
    const outputScaleMultiplier = args.model.postProcessParams?.outputScaleMultiplier ?? 1.0;
    const rootSymmetrySamples = clampRootSymmetrySamples(args.rootSymmetrySamples);
    const rootStones = boardStateToStones(args.board);
    const rootHistory = createSuperkoHistory(args);
    const rootKoPoint = computeKoPointFromPrevious({ board: args.board, previousBoard: args.previousBoard, moveHistory: args.moveHistory, rules: args.rules });

    const rootPrevStones = args.previousBoard ? boardStateToStones(args.previousBoard) : rootStones;
    const rootPrevKoPoint = computeKoPointAfterMove(
      args.previousPreviousBoard,
      args.moveHistory.length >= 2 ? args.moveHistory[args.moveHistory.length - 2]! : null,
      args.rules
    );
    const rootPrevPrevStones = args.previousPreviousBoard ? boardStateToStones(args.previousPreviousBoard) : rootPrevStones;
    const rootPrevPrevKoPoint = -1;

    const rootBalance = inputBalance(args);
    const rootMoves: RecentMove[] = args.moveHistory.map((m) => ({
      move: m.x < 0 || m.y < 0 ? PASS_MOVE : m.y * BOARD_SIZE + m.x,
      player: m.player,
    }));

    const humanMoveCount = args.humanMoveCount ?? DEFAULT_HUMAN_MOVE_COUNT;
    const forcedRootMoves = topHumanMovesMask(args.humanPolicy, humanMoveCount) ?? (args.focus ? new Uint8Array(BOARD_AREA) : null);
    if (forcedRootMoves && args.focus) {
      for (const m of args.focus.moves) if (m.x >= 0 && m.y >= 0) forcedRootMoves[m.y * BOARD_SIZE + m.x] = 1;
    }
    const ignorePreRootHistory = args.ignorePreRootHistory !== false;
    const enablePassingHacks = args.enablePassingHacks ?? ENABLE_PASSING_HACKS;
    const useGraphSearch = args.useGraphSearch ?? USE_GRAPH_SEARCH;
    const fillDameBeforePass = args.fillDameBeforePass ?? FILL_DAME_BEFORE_PASS;
    const rootPolicyTemperature = Math.max(0.01, Math.min(100, args.rootPolicyTemperature ?? 1));
    const rootPolicyTemperatureEarly = Math.max(
      0.01,
      Math.min(100, args.rootPolicyTemperatureEarly ?? rootPolicyTemperature)
    );
    const effectiveRootPolicyTemperature =
      rootPolicyTemperature === 1 && rootPolicyTemperatureEarly === 1
        ? 1
        : interpolateEarly({
            halflife: CHOSEN_MOVE_TEMPERATURE_HALFLIFE,
            earlyValue: rootPolicyTemperatureEarly,
            value: rootPolicyTemperature,
            turnNumber: rootMoves.length,
            boardWidth: BOARD_SIZE,
            boardHeight: BOARD_SIZE,
          });
    const humanExploreProbs: HumanExploreProbs = {
      weightless: Math.max(0, Math.min(1, args.humanSlRootExploreProbWeightless ?? 0)),
      weightful: Math.max(0, Math.min(1, args.humanSlRootExploreProbWeightful ?? 0)),
    };
    const humanExplore = humanExploreFor(args.humanPolicy, humanExploreProbs);
    const rootNode = new Node(playerToColor(args.currentPlayer));
    rootNode.rootFpuReductionMax = args.rootFpuReductionMax;
    const {
      rootSymmetries,
      roiMask,
      rootNnWeight,
      rootLibertyMap,
      rootOwnership,
      rootPolicy,
      rootValue,
      rootScoreLead,
      rootScoreMean,
      rootScoreMeanSq,
      rootUtility,
      recentScoreCenter,
      rawWinRate,
      rawScoreLead,
      rawScoreSelfplay,
      rawScoreSelfplayStdev,
      rawNoResultProb,
      rawStWrError,
      rawStScoreError,
      rawVarTimeLeft,
    } = await buildRootEval({
      model: args.model,
      ownershipMode: args.ownershipMode,
      rules: args.rules,
      rootSymmetrySamples,
      rootEvalBudgetMs: args.rootEvalBudgetMs,
      nnCache: args.nnCache ?? null,
      komi: args.komi + rootBalance,
      currentPlayer: args.currentPlayer,
      conservativePass: args.conservativePass,
      rootStones,
      rootKoPoint,
      rootPrevStones,
      rootPrevKoPoint,
      rootPrevPrevStones,
      rootPrevPrevKoPoint,
      rootMoves,
      rootHistory,
      maxChildren: args.maxChildren,
      regionOfInterest: args.regionOfInterest,
      // A focused vertex must survive even if a symmetric vertex has the same prior.
      rootSymmetryPruning: args.focus ? false : args.rootSymmetryPruning,
      forcedRootMoves,
      avoidRootMoves:
        args.currentPlayer === 'black' ? (args.avoidMoveUntilBlack ?? null) : (args.avoidMoveUntilWhite ?? null),
      playoutDoublingAdvantage: args.playoutDoublingAdvantage,
      playoutDoublingAdvantagePla: args.playoutDoublingAdvantagePla,
      outputScaleMultiplier,
      ignorePreRootHistory,
      enablePassingHacks,
      rootPolicyTemperature: effectiveRootPolicyTemperature,
      rootSymmetry: args.rootSymmetry,
      node: rootNode,
      evaluate: args.evaluate,
    });
    rootNode.ownership = rootOwnership;
    rootNode.visits = 1;
    rootNode.nnValue = rootValue;
    rootNode.nnNoResult = rawNoResultProb;
    rootNode.nnScoreLead = rootScoreLead;
    rootNode.nnScoreMean = rootScoreMean;
    rootNode.nnScoreMeanSq = rootScoreMeanSq;
    rootNode.nnUtility = rootUtility;
    rootNode.nnWeight = rootNnWeight;
    recomputeNodeStats(rootNode);

    const rootPrevLibertyMap =
      rootPrevStones === rootStones ? rootLibertyMap : computeLibertyMapInto(rootPrevStones, new Uint8Array(BOARD_AREA));

    const rootEndingBonus = computeEndingScoreBonuses({
      hasButton: args.rules === 'aga-button' && !rootMoves.some((m) => m.move === PASS_MOVE),
      stones: rootStones,
      libertyMap: rootLibertyMap,
      koPoint: rootKoPoint,
      ownership: args.ownershipMode === 'none' ? null : rootOwnership,
      currentPlayer: args.currentPlayer,
      rules: args.rules,
    });

    return new MctsSearch({
      rootBalance,
      focus: args.focus,
      model: args.model,
      ownershipMode: args.ownershipMode,
      maxChildren: args.maxChildren,
      currentPlayer: args.currentPlayer,
      komi: args.komi,
      rules: args.rules,
      nnRandomize: args.nnRandomize,
      conservativePass: args.conservativePass,
      wideRootNoise: args.wideRootNoise,
      playoutDoublingAdvantage: args.playoutDoublingAdvantage ?? 0,
      playoutDoublingAdvantagePla: args.playoutDoublingAdvantagePla ?? 'black',
      rootSymmetrySamples,
      rootEvalBudgetMs: args.rootEvalBudgetMs,
      nnCache: args.nnCache ?? null,
      rootStones,
      rootKoPoint,
      rootPrevStones,
      rootPrevKoPoint,
      rootMoves,
      rootHistory,
      rootNode,
      rootLibertyMap,
      rootPrevLibertyMap,
      rootPolicy,
      rootOwnership,
      recentScoreCenter,
      rand: new Rand(),
      outputScaleMultiplier,
      rootSymmetries,
      roiMask,
      rootSymmetryPruning: args.rootSymmetryPruning !== false,
      rootEndingBonus,
      forcedRootMoves,
      humanExplore,
      humanMoveCount,
      humanExploreProbs,
      ignorePreRootHistory,
      enablePassingHacks,
      useGraphSearch,
      fillDameBeforePass,
      avoidMoveUntilBlack: args.avoidMoveUntilBlack ?? null,
      avoidMoveUntilWhite: args.avoidMoveUntilWhite ?? null,
      rootRaw: {
        winRate: rawWinRate,
        scoreLead: rawScoreLead,
        scoreSelfplay: rawScoreSelfplay,
        scoreSelfplayStdev: rawScoreSelfplayStdev,
        noResultProb: rawNoResultProb,
        stWrError: rawStWrError,
        stScoreError: rawStScoreError,
        varTimeLeft: rawVarTimeLeft,
      },
      rootPolicyTemperature,
      rootPolicyTemperatureEarly,
    });
  }

  async reRootToChild(args: {
    move: number;
    board: BoardState;
    previousBoard?: BoardState;
    previousPreviousBoard?: BoardState;
    currentPlayer: Player;
    moveHistory: Move[];
    territoryBalance?: number;
    repetitionHistory?: readonly string[];
    komi: number;
    rules: GameRules;
    regionOfInterest?: RegionOfInterest | null;
    /**
     * The human SL policy for the new root, as `create` takes it. With it the new
     * root gets the human moves and human exploration the search was created
     * with (same move count and probabilities), worked out for this position;
     * without it the search goes on without them, since the old ones belonged
     * to the old root.
     */
    humanPolicy?: ArrayLike<number> | null;
    /** Where the new root's evaluation goes, as for `create`. */
    evaluate?: EvaluateBatchFn;
    /** Views of the new root to average; by default as many as the search was created with. */
    rootSymmetrySamples?: number;
  }): Promise<boolean> {
    if (!isAreaScoring(this.rules) && this.rootConsecutivePasses > 0 && args.move === PASS_MOVE) return false;
    if (this.focus || args.rules !== this.rules || args.komi !== this.komi) return false;
    const rootMovesList = this.rootNode.moves;
    if (!rootMovesList || rootMovesList.length === 0) return false;
    const targetIndex = rootMovesList.indexOf(args.move);
    const child = targetIndex >= 0 ? childAt(this.rootNode, targetIndex) : null;
    if (!child) return false;
    if (child.playerToMove !== playerToColor(args.currentPlayer)) return false;

    const rootStones = boardStateToStones(args.board);
    const rootHistory = args.repetitionHistory === undefined && this.rootHistory
      ? this.rootHistory.withPosition(rootStones, child.playerToMove)
      : createSuperkoHistory(args);
    if (this.rootHistory && (!rootHistory || !this.rootHistory.isContinuation(rootHistory, rootStones, child.playerToMove))) return false;
    const rootKoPoint = computeKoPointFromPrevious({ board: args.board, previousBoard: args.previousBoard, moveHistory: args.moveHistory, rules: args.rules });

    const rootPrevStones = args.previousBoard ? boardStateToStones(args.previousBoard) : rootStones;
    const rootPrevKoPoint = computeKoPointAfterMove(
      args.previousPreviousBoard,
      args.moveHistory.length >= 2 ? args.moveHistory[args.moveHistory.length - 2]! : null,
      args.rules
    );
    const rootPrevPrevStones = args.previousPreviousBoard ? boardStateToStones(args.previousPreviousBoard) : rootPrevStones;
    const rootPrevPrevKoPoint = -1;

    const delta = args.move === PASS_MOVE || isAreaScoring(args.rules) ? 0 : this.currentPlayer === 'black' ? 1 : -1;
    const rootBalance = args.territoryBalance ?? this.rootBalance + delta;
    const rootMoves: RecentMove[] = args.moveHistory.map((m) => ({
      move: m.x < 0 || m.y < 0 ? PASS_MOVE : m.y * BOARD_SIZE + m.x,
      player: m.player,
    }));

    if (rootBalance !== this.rootBalance + delta) return false;
    const shouldExpandRoot = candidateCount(child) === 0;
    const forcedRootMoves = topHumanMovesMask(args.humanPolicy, this.humanMoveCount);
    const {
      rootSymmetries,
      roiMask,
      rootNnWeight,
      rootLibertyMap,
      rootOwnership,
      rootPolicy,
      rootValue,
      rootScoreLead,
      rootScoreMean,
      rootScoreMeanSq,
      rootUtility,
      recentScoreCenter,
      rawWinRate,
      rawScoreLead,
      rawScoreSelfplay,
      rawScoreSelfplayStdev,
      rawNoResultProb,
      rawStWrError,
      rawStScoreError,
      rawVarTimeLeft,
    } = await buildRootEval({
      model: this.model,
      ownershipMode: this.ownershipMode,
      rules: args.rules,
      rootSymmetryPruning: this.rootSymmetryPruning,
      rootSymmetrySamples: args.rootSymmetrySamples ?? this.rootSymmetrySamples,
      rootEvalBudgetMs: this.rootEvalBudgetMs,
      nnCache: this.nnCache,
      komi: args.komi + rootBalance,
      currentPlayer: args.currentPlayer,
      conservativePass: this.conservativePass,
      rootStones,
      rootKoPoint,
      rootPrevStones,
      rootPrevKoPoint,
      rootPrevPrevStones,
      rootPrevPrevKoPoint,
      rootMoves,
      rootHistory,
      maxChildren: this.maxChildren,
      regionOfInterest: args.regionOfInterest,
      forcedRootMoves,
      playoutDoublingAdvantage: this.playoutDoublingAdvantage,
      playoutDoublingAdvantagePla: this.playoutDoublingAdvantagePla,
      outputScaleMultiplier: this.outputScaleMultiplier,
      ignorePreRootHistory: this.ignorePreRootHistory,
      enablePassingHacks: this.enablePassingHacks,
      rootPolicyTemperature: this.effectiveRootPolicyTemperature(rootMoves.length),
      node: child,
      preserveExistingChildren: !shouldExpandRoot,
      evaluate: args.evaluate,
    });

    const rootPrevLibertyMap =
      rootPrevStones === rootStones ? rootLibertyMap : computeLibertyMapInto(rootPrevStones, new Uint8Array(BOARD_AREA));

    if (shouldExpandRoot) child.visits = 1;
    child.nnValue = rootValue;
    child.nnNoResult = rawNoResultProb;
    child.nnScoreLead = rootScoreLead;
    child.nnScoreMean = rootScoreMean;
    child.nnScoreMeanSq = rootScoreMeanSq;
    child.nnUtility = rootUtility;
    child.nnWeight = rootNnWeight;
    recomputeNodeStats(child);
    child.pendingEval = false;
    child.inFlight = 0;
    child.ownership = rootOwnership;

    child.rootFpuReductionMax = this.rootNode.rootFpuReductionMax;
    this.rootNode = child;
    this.rootStones = rootStones;
    this.rootKoPoint = rootKoPoint;
    this.rootPrevStones = rootPrevStones;
    this.rootPrevKoPoint = rootPrevKoPoint;
    this.rootMoves = rootMoves;
    this.rootBalance = rootBalance;
    this.rootHistory = rootHistory;
    this.rootLibertyMap = rootLibertyMap;
    this.rootPrevLibertyMap = rootPrevLibertyMap;
    this.rootPolicy = rootPolicy;
    this.rootOwnership = rootOwnership;
    this.recentScoreCenter = recentScoreCenter;
    this.currentPlayer = args.currentPlayer;
    this.rootSymmetries = rootSymmetries;
    this.roiMask = roiMask;
    this.forcedRootMoves = forcedRootMoves;
    this.humanExplore = humanExploreFor(args.humanPolicy, this.humanExploreProbs);
    this.rootRaw = {
      winRate: rawWinRate,
      scoreLead: rawScoreLead,
      scoreSelfplay: rawScoreSelfplay,
      scoreSelfplayStdev: rawScoreSelfplayStdev,
      noResultProb: rawNoResultProb,
      stWrError: rawStWrError,
      stScoreError: rawStScoreError,
      varTimeLeft: rawVarTimeLeft,
    };
    this.resetGraphSearchState();
    // Nodes outside the new root's subtree are gone, and their contributions to the
    // bias table would linger, so start the table over (KataGo decays them instead).
    this.subtreeBiasTable.reset();
    this.rootEndingBonus = computeEndingScoreBonuses({
      hasButton: args.rules === 'aga-button' && !rootMoves.some((m) => m.move === PASS_MOVE),
      stones: rootStones,
      libertyMap: rootLibertyMap,
      koPoint: rootKoPoint,
      ownership: this.ownershipMode === 'none' ? null : rootOwnership,
      currentPlayer: args.currentPlayer,
      rules: args.rules,
    });
    this.treeOwnershipCache = null;
    this.pvCache = new WeakMap();

    return true;
  }

  async run(args: {
    visits: number;
    maxTimeMs: number;
    /** The largest batch to send; with `adaptiveBatch`, an upper bound. */
    batchSize: number;
    /**
     * Size each batch from measured latency so one batch stays short enough to
     * cancel promptly (see adaptiveBatch.ts). The worker turns this on; direct
     * callers, including the deterministic search tests, keep fixed batches.
     */
    adaptiveBatch?: boolean;
    shouldAbort?: () => boolean;
    /**
     * Where the leaves go: evaluateBatch, or a search group's joint batch
     * (searchGroup.ts), which then also keeps the latency record, since only
     * it knows what went to the network together.
     */
    evaluate?: EvaluateBatchFn;
  }): Promise<boolean> {
    const maxVisits = Math.max(1, Math.min(args.visits, ENGINE_MAX_VISITS));
    const maxTimeMs = Math.max(25, Math.min(args.maxTimeMs, ENGINE_MAX_TIME_MS));
    // Not a clamp on its own: with NaN, or a string that came through a
    // message, both comparisons are false and this yields NaN. The batch loop
    // then collects nothing, the root gains no visit, and the stuck-batch
    // guard below ends the search with no result at all.
    const batchSize = Number.isFinite(args.batchSize) ? Math.max(1, Math.min(args.batchSize, 64)) : 1;
    const latencyTracker = args.adaptiveBatch === true ? batchLatencyTrackerFor(this.model, BOARD_AREA) : null;
    const evaluate = args.evaluate ?? evaluateBatch;
    const recordLatency = latencyTracker !== null && args.evaluate === undefined;
    const shouldAbort = args.shouldAbort;
    const multiStoneSuicideLegal = isSuicideLegal(this.rules);
    // Territory games continue through two cleanup phases after ordinary play.
    const scoreTerminalNodes = isAreaScoring(this.rules);

    if (shouldAbort?.()) return true;
    if (this.rootNode.visits >= maxVisits) return shouldAbort?.() ?? false;

    const neededBoardCapacity = batchSize * BOARD_AREA;
    if (this.jobStonesScratch.length < neededBoardCapacity) this.jobStonesScratch = new Uint8Array(neededBoardCapacity);
    if (this.jobPrevStonesScratch.length < neededBoardCapacity) this.jobPrevStonesScratch = new Uint8Array(neededBoardCapacity);
    if (this.jobPrevPrevStonesScratch.length < neededBoardCapacity) this.jobPrevPrevStonesScratch = new Uint8Array(neededBoardCapacity);
    if (this.jobLibertyMapScratch.length < neededBoardCapacity) this.jobLibertyMapScratch = new Uint8Array(neededBoardCapacity);
    if (this.jobPrevLibertyMapScratch.length < neededBoardCapacity) this.jobPrevLibertyMapScratch = new Uint8Array(neededBoardCapacity);
    if (this.jobPrevPrevLibertyMapScratch.length < neededBoardCapacity)
      this.jobPrevPrevLibertyMapScratch = new Uint8Array(neededBoardCapacity);

    const sim: SimPosition = { stones: this.rootStones.slice(), koPoint: this.rootKoPoint };
    const captureStack: number[] = [];
    const undoMoves: number[] = [];
    const undoPlayers: StoneColor[] = [];
    const undoSnapshots: UndoSnapshot[] = [];
    const pathMoves: RecentMove[] = [];
    const libertyMapStack = this.libertyMapStack;
    libertyMapStack[0] = this.rootLibertyMap;
    const libertySeedsScratch = this.libertySeedsScratch;

    const deadline = getAnimationNow() + maxTimeMs;
    let timeCheckCounter = 0;
    const timeCheckMask = 0x1f;
    const timeExceeded = (): boolean => {
      if ((timeCheckCounter++ & timeCheckMask) !== 0) return false;
      return getAnimationNow() >= deadline;
    };

    // A weightless playout never credits the root, so a search that spends many of
    // them can want far more playouts than visits. KataGo bounds that with
    // maxPlayouts; in a browser we always want some bound, so here is one.
    let playouts = 0;
    const maxPlayouts = maxVisits * 8;

    while (this.rootNode.visits < maxVisits && playouts < maxPlayouts && !timeExceeded()) {
      if (shouldAbort && getAnimationNow() - this.lastCancellationYieldAt >= 50) {
        // CPU/WASM tensor reads can resolve entirely through microtasks. Awaiting
        // them does not let a worker receive the newer request that changes the
        // abort flag. Yield between complete batches, with no in-flight paths,
        // so queued messages can preempt this search and its tree stays reusable.
        // Keep the timestamp across short progress-report slices too.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        this.lastCancellationYieldAt = getAnimationNow();
      }
      if (shouldAbort?.()) return true;
      const visitsBeforeBatch = this.rootNode.visits;
      // Weightless playouts do not raise the root's visit count, so they must not
      // count against the batch's estimate of how close the limit is.
      let weightlessJobs = 0;
      const jobs: Array<{
        leaf: Node;
        encorePhase: number;
        secondEncoreStart?: Uint8Array;
        komi: number;
        path: Node[];
        /** The candidate index taken at each node of `path` but the last. */
        edgePath: number[];
        weightlessFrom: number;
        stones: Uint8Array;
        koPoint: number;
        libertyMap: Uint8Array;
        superkoBanned?: Uint8Array;
        prevStones: Uint8Array;
        prevKoPoint: number;
        prevLibertyMap?: Uint8Array;
        prevPrevStones: Uint8Array;
        prevPrevKoPoint: number;
        prevPrevLibertyMap?: Uint8Array;
        currentPlayer: Player;
        recentMoves: RecentMove[];
        maxHistory: number;
        enablePassingHacks: boolean;
      }> = [];

      // With adaptive batching the batch also grows with the tree, so a small
      // search is not spread thin by virtual losses (adaptiveBatch.ts).
      const batchLimit = latencyTracker
        ? Math.min(latencyTracker.next(batchSize), treeBatchCap(this.rootNode.visits))
        : batchSize;
      let attempts = 0;
      while (
        jobs.length < batchLimit &&
        this.rootNode.visits + jobs.length - weightlessJobs < maxVisits &&
        !timeExceeded()
      ) {
        if (shouldAbort?.()) break;
        attempts++;
        if (attempts > batchLimit * 8) break;

        undoMoves.length = 0;
        undoPlayers.length = 0;
        undoSnapshots.length = 0;
        pathMoves.length = 0;
        this.rootHistory?.reset();
        sim.stones.set(this.rootStones);
        sim.koPoint = this.rootKoPoint;
        libertyMapStack[0] = this.rootLibertyMap;
        let depth = 0;
        let balance = this.rootBalance;

        const path: Node[] = [this.rootNode];
        const edgePath: number[] = [];
        let parentGraphH0 = this.rootGraphHash[0]!;
        let parentGraphH1 = this.rootGraphHash[1]!;
        let encorePhase = 0;
        let phaseStart = 0;
        let secondEncoreStart: Uint8Array | undefined;
        let buttonBonus = this.buttonBonus;
        let consecutivePasses = this.rootConsecutivePasses;
        // The path index at which a weightless playout began, or -1. KataGo's
        // countEdgeVisit=false means that edge and every edge above it goes unpaid,
        // so nothing at or above this index is credited with the playout.
        let weightlessFrom = -1;
        let caughtUpEdgeVisits = false;
        let node = this.rootNode;
        let player = this.rootNode.playerToMove;

        while (candidateCount(node) > 0 && depth < MAX_DESCENT_DEPTH) {
          const isRootNode = node === this.rootNode;
          const selection = selectEdge(
            node,
            isRootNode,
            this.wideRootNoise,
            this.rand,
            this.rootEndingBonus,
            this.recentScoreCenter,
            this.forcedRootMoves,
            isRootNode ? this.humanExplore : null,
            depth,
            player === BLACK ? this.avoidMoveUntilBlack : this.avoidMoveUntilWhite
          );
          if (selection.index < 0) break;
          let ei = selection.index;
          let countEdgeVisit = selection.countEdgeVisit;

          // KataGo enableMorePassingHacks: once a pass would end the game, make sure
          // the search has looked at both passing and not passing, without letting
          // that look cost the node any weight.
          if (
            ENABLE_MORE_PASSING_HACKS &&
            weightlessFrom < 0 &&
            // KataGo will not force a playout while any move is being avoided, in
            // case the move it would force is one of them.
            this.avoidMoveUntilBlack === null &&
            this.avoidMoveUntilWhite === null &&
            (node !== this.rootNode || this.roiMask === null)
          ) {
            if (consecutivePasses > 0) {
              const nodeMoves = node.moves!;
              const nodePriors = node.priors!;
              let totalChildEdgeVisits = 0;
              let passIndex = -1;
              let hasPassChild = false;
              let hasNonPassChild = false;
              let bestNewNonPass = -1;
              for (let i = 0; i < nodeMoves.length; i++) {
                const move = nodeMoves[i]!;
                if (move === PASS_MOVE) passIndex = i;
                if (!childAt(node, i)) {
                  if (move !== PASS_MOVE && (bestNewNonPass < 0 || nodePriors[i]! > nodePriors[bestNewNonPass]!)) {
                    bestNewNonPass = i;
                  }
                  continue;
                }
                totalChildEdgeVisits += edgeVisitsAt(node, i);
                if (move === PASS_MOVE) hasPassChild = true;
                else hasNonPassChild = true;
              }
              if (totalChildEdgeVisits >= 2) {
                if (!hasPassChild && passIndex >= 0 && nodeMoves[ei] !== PASS_MOVE) {
                  ei = passIndex;
                  countEdgeVisit = false;
                } else if (!hasNonPassChild && nodeMoves[ei] === PASS_MOVE && bestNewNonPass >= 0) {
                  ei = bestNewNonPass;
                  countEdgeVisit = false;
                }
              }
            }
          }

          if (isRootNode && this.focus && this.rand.nextDouble() < Math.min(0.99, this.focus.probability)) {
            const weight = (m: { weight?: number }) => Math.max(0, m.weight ?? 1);
            let roll = this.rand.nextDouble() * this.focus.moves.reduce((sum, m) => sum + weight(m), 0);
            for (const m of this.focus.moves) {
              roll -= weight(m);
              if (roll >= 0) continue;
              const move = m.x < 0 ? PASS_MOVE : m.y * BOARD_SIZE + m.x;
              const index = node.moves!.indexOf(move);
              const avoid = player === BLACK ? this.avoidMoveUntilBlack : this.avoidMoveUntilWhite;
              if (index >= 0 && !(avoid && avoid[move]! > 0)) {
                ei = index;
                countEdgeVisit = true;
              }
              break;
            }
          }

          const existingChild = childAt(node, ei);
          if (!countEdgeVisit) weightlessFrom = path.length - 1;
          edgePath.push(ei);
          const move = node.moves![ei]!;

          // The bias key describes the position BEFORE the move, so build it while
          // the simulated board still shows that position.
          const needsBiasKey =
            SUBTREE_VALUE_BIAS_FACTOR !== 0 && move !== PASS_MOVE &&
            (pathMoves.length > 0 || this.rootMoves.length > 0) &&
            (!existingChild || existingChild.biasEpoch !== this.subtreeBiasTable.epoch);
          const biasKey = needsBiasKey
            ? buildSubtreeBiasKey({
                stones: sim.stones,
                libertyMap: libertyMapStack[depth] ?? this.rootLibertyMap,
                move,
                parentMove: (pathMoves.at(-1) ?? this.rootMoves.at(-1))!.move,
                koPoint: sim.koPoint,
                pla: player,
              })
            : null;

          const snapshot = playMove(sim, move, player, captureStack, multiStoneSuicideLegal);
          if (!scoreTerminalNodes && encorePhase < 2 && move !== PASS_MOVE) balance += player === BLACK ? 1 : -1;
          undoMoves.push(move);
          undoPlayers.push(player);
          undoSnapshots.push(snapshot);
          const prevLibertyMap = libertyMapStack[depth] ?? this.rootLibertyMap;
          let nextLibertyMap = libertyMapStack[depth + 1];
          if (!nextLibertyMap) nextLibertyMap = new Uint8Array(BOARD_AREA);
          nextLibertyMap.set(prevLibertyMap);
          const seedCount = buildLibertySeeds({
            move,
            captureStack,
            captureStart: snapshot.captureStart,
            out: libertySeedsScratch,
          });
          if (seedCount > 0) {
            updateLibertyMapForSeeds(sim.stones, libertySeedsScratch, seedCount, nextLibertyMap);
          }
          libertyMapStack[depth + 1] = nextLibertyMap;
          depth++;
          const pathIdx = pathMoves.length;
          const pathPlayer = colorToPlayer(player);
          let pathEntry = pathMoves[pathIdx];
          if (!pathEntry) {
            pathEntry = { move, player: pathPlayer };
            pathMoves[pathIdx] = pathEntry;
          } else {
            pathEntry.move = move;
            pathEntry.player = pathPlayer;
          }
          pathMoves.length = pathIdx + 1;

          // Two passes in a row end the game. Under area scoring the result is then
          // a matter of counting, so the node gets the real score instead of another
          // network guess (KataGo scores such a node as terminal).
          const takesButton = this.rules === 'aga-button' && buttonBonus === 0 && move === PASS_MOVE;
          if (takesButton) {
            buttonBonus = player === WHITE ? 0.5 : -0.5;
            this.rootHistory?.takeButton();
          }
          const endsPhase = move === PASS_MOVE && consecutivePasses > 0;
          const endsGame = endsPhase && (scoreTerminalNodes || encorePhase >= 2);
          if (endsPhase && !endsGame) {
            encorePhase++;
            phaseStart = pathMoves.length;
            if (encorePhase === 2) secondEncoreStart = sim.stones.slice();
          }
          const childPlayer = opponentOf(player);
          this.rootHistory?.push(sim.stones, childPlayer);
          consecutivePasses = !endsPhase && !takesButton && move === PASS_MOVE ? consecutivePasses + 1 : 0;
          let childGraphH0 = 0;
          let childGraphH1 = 0;
          if (this.useGraphSearch && encorePhase === 0) {
            const scratch = this.graphHashScratch;
            computeStateHash(sim.stones, sim.koPoint, childPlayer, consecutivePasses + 4 * encorePhase, scratch, balance + buttonBonus * 2);
            if (this.rootHistory) {
              scratch[0] ^= this.rootHistory.hash0;
              scratch[1] ^= this.rootHistory.hash1;
            }
            // KataGo only lets a position stand for itself when no short repetition
            // could come back through the move that made it; otherwise the path's
            // own hash goes in too, and only the identical path matches.
            if (!simpleRepetitionBoundGt(sim.stones, move, GRAPH_SEARCH_REP_BOUND)) {
              mixGraphHash(parentGraphH0, parentGraphH1, scratch[0]!, scratch[1]!, scratch);
            }
            childGraphH0 = scratch[0]!;
            childGraphH1 = scratch[1]!;
          }

          let child = existingChild;
          if (!child) {
            let attached: Node | null = null;
            if (this.useGraphSearch && encorePhase === 0) {
              const key = packHashKey(childGraphH0, childGraphH1);
              const existing = this.transpositionTable.get(key);
              // An ancestor would close a cycle, which the repetition bound is
              // meant to rule out, but it costs one scan to be certain.
              if (existing && existing.playerToMove === childPlayer && !path.includes(existing)) {
                attached = existing;
                this.transpositionHits++;
              }
              if (!attached) {
                attached = new Node(childPlayer);
                this.transpositionTable.set(key, attached);
              }
            } else {
              attached = new Node(childPlayer);
            }
            setChild(node, ei, attached);
            child = attached;
          }
          // KataGo checks maybeCatchUpEdgeVisits on newly attached edges
          // too. A transposition may already have been evaluated along
          // another path. Credit this path once before searching any deeper.
          if (countEdgeVisit && edgeVisitsAt(node, ei) < child.visits) {
            for (let i = path.length - 1; i >= 0; i--) {
              const n = path[i]!;
              n.visits += 1;
              addEdgeVisit(n, edgePath[i]!);
              recomputeNodeStats(n);
            }
            caughtUpEdgeVisits = true;
            break;
          }
          if (biasKey !== null && child.biasEpoch !== this.subtreeBiasTable.epoch) {
            child.biasEntry = this.subtreeBiasTable.get(biasKey);
            child.biasEpoch = this.subtreeBiasTable.epoch;
            child.lastBiasDeltaSum = 0;
            child.lastBiasWeight = 0;
          }
          parentGraphH0 = childGraphH0;
          parentGraphH1 = childGraphH1;
          node = child;
          player = node.playerToMove;
          path.push(node);

          if (endsGame && !node.isTerminal && !node.moves) {
            setNodeTerminalEval(node, {
              stones: sim.stones,
              komi: this.komi + buttonBonus + balance,
              secondEncoreStart,
              rules: this.rules,
              recentScoreCenter: this.recentScoreCenter,
              modelVersion: this.model.modelVersion,
            });
          }

          if (!node.moves) break;
        }

        // The playout was spent paying an edge back its visits, so nothing else
        // is owed: unwind and start the next one.
        if (caughtUpEdgeVisits) {
          playouts++;
          for (let i = undoMoves.length - 1; i >= 0; i--) {
            undoMove(sim, undoMoves[i]!, undoPlayers[i]!, undoSnapshots[i]!, captureStack);
          }
          continue;
        }

        // The descent ran into its depth floor without reaching a leaf. Nothing
        // should get here; abandoning the playout beats re-evaluating a node that
        // already has children.
        if (candidateCount(node) > 0) {
          for (let i = undoMoves.length - 1; i >= 0; i--) {
            undoMove(sim, undoMoves[i]!, undoPlayers[i]!, undoSnapshots[i]!, captureStack);
          }
          continue;
        }

        // A finished game needs no evaluation: count the visit and unwind.
        if (node.isTerminal) {
          playouts++;
          for (let i = path.length - 1; i >= 0; i--) {
            if (i <= weightlessFrom) break;
            const n = path[i]!;
            n.visits += 1;
            if (i < edgePath.length) addEdgeVisit(n, edgePath[i]!);
            recomputeNodeStats(n);
          }
          for (let i = undoMoves.length - 1; i >= 0; i--) {
            undoMove(sim, undoMoves[i]!, undoPlayers[i]!, undoSnapshots[i]!, captureStack);
          }
          continue;
        }

        if (node.pendingEval) {
          for (let i = undoMoves.length - 1; i >= 0; i--) {
            undoMove(sim, undoMoves[i]!, undoPlayers[i]!, undoSnapshots[i]!, captureStack);
          }
          continue;
        }

        node.pendingEval = true;
        for (const n of path) n.inFlight++;

        const jobIdx = jobs.length;
        const leafStones = this.jobStonesScratch.subarray(jobIdx * BOARD_AREA, (jobIdx + 1) * BOARD_AREA);
        leafStones.set(sim.stones);
        const leafKoPoint = sim.koPoint;
        let prevStones = leafStones;
        let prevKoPoint = leafKoPoint;
        let prevPrevStones = leafStones;
        let prevPrevKoPoint = leafKoPoint;
        const leafPlayer = colorToPlayer(player);
        const leafDepth = depth;
        const leafLibertyMap = libertyMapStack[leafDepth] ?? this.rootLibertyMap;
        const superkoBanned = this.rootHistory?.bannedMoves(sim, player, multiStoneSuicideLegal, leafLibertyMap);
        const leafLibertyBuf = this.jobLibertyMapScratch.subarray(jobIdx * BOARD_AREA, (jobIdx + 1) * BOARD_AREA);
        leafLibertyBuf.set(leafLibertyMap);
        let prevLibertyMap: Uint8Array | undefined;
        let prevPrevLibertyMap: Uint8Array | undefined;
        if (leafDepth >= 1) {
          const prevLiberty = libertyMapStack[leafDepth - 1] ?? this.rootLibertyMap;
          const prevLibertyBuf = this.jobPrevLibertyMapScratch.subarray(jobIdx * BOARD_AREA, (jobIdx + 1) * BOARD_AREA);
          prevLibertyBuf.set(prevLiberty);
          prevLibertyMap = prevLibertyBuf;
          if (leafDepth >= 2) {
            const prevPrevLiberty = libertyMapStack[leafDepth - 2];
            if (prevPrevLiberty) {
              const prevPrevLibertyBuf = this.jobPrevPrevLibertyMapScratch.subarray(
                jobIdx * BOARD_AREA,
                (jobIdx + 1) * BOARD_AREA
              );
              prevPrevLibertyBuf.set(prevPrevLiberty);
              prevPrevLibertyMap = prevPrevLibertyBuf;
            }
          } else {
            const prevPrevLibertyBuf = this.jobPrevPrevLibertyMapScratch.subarray(
              jobIdx * BOARD_AREA,
              (jobIdx + 1) * BOARD_AREA
            );
            prevPrevLibertyBuf.set(this.rootPrevLibertyMap);
            prevPrevLibertyMap = prevPrevLibertyBuf;
          }
        }

        if (undoMoves.length >= 1) {
          const lastIdx = undoMoves.length - 1;
          undoMove(sim, undoMoves[lastIdx]!, undoPlayers[lastIdx]!, undoSnapshots[lastIdx]!, captureStack);

          if (lastIdx === 0) {
            // Leaf is a child of the root: prev state is the root, and prev-prev is the pre-root position.
            prevStones = this.rootStones;
            prevKoPoint = this.rootKoPoint;
            prevPrevStones = this.rootPrevStones;
            prevPrevKoPoint = this.rootPrevKoPoint;
          } else {
            const prevBuf = this.jobPrevStonesScratch.subarray(jobIdx * BOARD_AREA, (jobIdx + 1) * BOARD_AREA);
            prevBuf.set(sim.stones);
            prevStones = prevBuf;
            prevKoPoint = sim.koPoint;

            const secondIdx = undoMoves.length - 2;
            undoMove(sim, undoMoves[secondIdx]!, undoPlayers[secondIdx]!, undoSnapshots[secondIdx]!, captureStack);

            if (secondIdx === 0) {
              // Leaf is depth 2: prev-prev is the root.
              prevPrevStones = this.rootStones;
              prevPrevKoPoint = this.rootKoPoint;
            } else {
              const prevPrevBuf = this.jobPrevPrevStonesScratch.subarray(jobIdx * BOARD_AREA, (jobIdx + 1) * BOARD_AREA);
              prevPrevBuf.set(sim.stones);
              prevPrevStones = prevPrevBuf;
              prevPrevKoPoint = sim.koPoint;
            }

            for (let i = secondIdx - 1; i >= 0; i--) {
              undoMove(sim, undoMoves[i]!, undoPlayers[i]!, undoSnapshots[i]!, captureStack);
            }
          }
        }

        const recentMovesScratch = this.jobRecentMovesScratch[jobIdx] ?? (this.jobRecentMovesScratch[jobIdx] = []);
        playouts++;
        if (weightlessFrom >= 0) weightlessJobs++;
        jobs.push({
          leaf: node,
          komi: this.komi + balance,
          encorePhase,
          secondEncoreStart,
          path,
          edgePath,
          weightlessFrom,
          stones: leafStones,
          koPoint: leafKoPoint,
          libertyMap: leafLibertyBuf,
          superkoBanned,
          prevStones,
          prevKoPoint,
          prevLibertyMap,
          prevPrevStones,
          prevPrevKoPoint,
          prevPrevLibertyMap,
          currentPlayer: leafPlayer,
          recentMoves: takeRecentMoves(this.rootMoves, pathMoves, this.rules === 'aga-button' ? Infinity : 5, recentMovesScratch),
          // With pre-root history ignored, only the moves the search itself played
          // reach the history planes: KataGo's maxHistory of depth-below-the-root.
          maxHistory: encorePhase > 0 ? pathMoves.length - phaseStart : this.ignorePreRootHistory ? pathMoves.length : 5,
          enablePassingHacks: this.enablePassingHacks,
        });
      }

      if (jobs.length === 0) {
        // A batch can come back empty because every playout ended in a finished
        // game, which needs no evaluation. That is progress, so keep going; only
        // a batch that achieved nothing at all means the search is stuck.
        if (this.rootNode.visits > visitsBeforeBatch) continue;
        break;
      }

      const includeOwnership = this.ownershipMode === 'tree';
      const batchStartedAt = recordLatency ? getAnimationNow() : 0;
      const hitsBefore = this.nnCache ? this.nnCache.stats().hits : 0;
      const evals = await evaluate({
        model: this.model,
        includeOwnership,
        rules: this.rules,
        nnRandomize: this.nnRandomize,
        policyOptimism: POLICY_OPTIMISM,
        komi: this.komi,
        playoutDoublingAdvantage: this.playoutDoublingAdvantage,
        playoutDoublingAdvantagePla: this.playoutDoublingAdvantagePla,
        states: jobs,
        cache: this.nnCache,
      });
      // Only what went to the network says how fast the network is.
      const networkJobs = jobs.length - (this.nnCache ? this.nnCache.stats().hits - hitsBefore : 0);
      if (recordLatency && networkJobs > 0) latencyTracker.record(networkJobs, getAnimationNow() - batchStartedAt);
      timeCheckCounter = 0;

      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i]!;
        const ev = evals[i]!;

        if (includeOwnership) {
          if (!ev.ownership) throw new Error('Missing ownership output');
          const ownershipSign = job.currentPlayer === 'black' ? 1 : -1;
          const own = new Float32Array(BOARD_AREA);
          const sym = ev.symmetry;
          const symOff = sym * BOARD_AREA;
          const symPosMap = sym === 0 ? null : getSymPosMap();
          for (let p = 0; p < BOARD_AREA; p++) {
            const symPos = sym === 0 ? p : symPosMap![symOff + p]!;
            own[p] = ownershipSign * Math.tanh(ev.ownership[symPos]! * this.outputScaleMultiplier);
          }
          job.leaf.ownership = own;
        }

        expandNode({
          node: job.leaf,
          stones: job.stones,
          koPoint: job.koPoint,
          multiStoneSuicideLegal,
          superkoBanned: job.superkoBanned,
          policyLogits: ev.policy,
          policyLogitsSymmetry: ev.symmetry,
          passLogit: ev.passLogit,
          enablePassingHacks: this.enablePassingHacks,
          maxChildren: this.maxChildren,
          libertyMap: ev.libertyMap,
          policyOutputScaling: this.outputScaleMultiplier,
        });

        setNodeOwnEval(job.leaf, ev, this.recentScoreCenter);
        // KataGo recomputes each node on the path from its children after every
        // playout, deepest first, because the reweighting depends on the siblings.
        // A weightless playout stops crediting at the node that asked for it.
        for (let i = job.path.length - 1; i >= 0; i--) {
          const n = job.path[i]!;
          n.inFlight -= 1;
          if (i <= job.weightlessFrom) continue;
          n.visits += 1;
          // The edge this node took has to be paid for before the node is rebuilt
          // from its children, or the node undercounts the child it just visited.
          if (i < job.edgePath.length) addEdgeVisit(n, job.edgePath[i]!);
          if (n !== job.leaf) recomputeNodeStats(n);
        }
        job.leaf.pendingEval = false;
      }
      if (shouldAbort?.()) return true;
    }
    return shouldAbort?.() ?? false;
  }

  getAnalysis(args: {
    topK: number;
    analysisPvLen: number;
    includeMovesOwnership?: boolean;
    cloneBuffers?: boolean;
    ownershipRefreshIntervalMs?: number;
  }): {
    rootWinRate: number;
    rootScoreLead: number;
    rootScoreSelfplay: number;
    rootScoreStdev: number;
    rootVisits: number;
    ownershipMode: OwnershipMode;
    rootWeight: number;
    rootUtility: number;
    /** What the network alone said about the root, before any search. */
    rawWinRate: number;
    rawScoreLead: number;
    rawScoreSelfplay: number;
    rawScoreSelfplayStdev: number;
    rawNoResultProb: number;
    /** -1 when the net is older than model version 10 and does not predict them. */
    rawStWrError: number;
    rawStScoreError: number;
    /** KataGo rawVarTimeLeft. -1 from a net that does not predict it. */
    rawVarTimeLeft: number;
    ownership: FloatArray;
    ownershipStdev: FloatArray;
    policy: FloatArray;
    // Filled in by the worker when a human SL profile was requested.
    humanPolicy?: FloatArray;
    moves: AnalysisPayloadMove[];
  } {
    const topK = Math.max(1, Math.min(args.topK, 50));
    const includeMovesOwnership = args.includeMovesOwnership === true;
    const cloneBuffers = args.cloneBuffers !== false;
    const analysisPvLen = Math.max(0, Math.min(args.analysisPvLen, 60));
    const pvDepth = 1 + analysisPvLen;

    const rows = collectRootCandidateRows(
      this.rootNode,
      this.rootEndingBonus,
      this.recentScoreCenter,
      this.shouldSuppressPass()
    );

    const rootStats = reportedRootStats(this.rootNode, this.rootEndingBonus, this.recentScoreCenter, this.shouldSuppressPass());
    const rootWinRate = rootStats.rootWinRate;
    const rootScoreLead = rootStats.rootScoreLead;
    const rootScoreSelfplay = rootStats.rootScoreSelfplay;
    const rootScoreStdev = rootStats.rootScoreStdev;

    const moves = buildAnalysisMoves({
      rows,
      topK,
      pvDepth,
      currentPlayer: this.currentPlayer,
      rootWinRate,
      rootScoreLead,
      includeMovesOwnership,
      cloneBuffers,
      rootSymmetries: this.rootSymmetries,
      roiMask: this.roiMask,
      pvCache: this.pvCache,
    });

    let ownership: Float32Array;
    let ownershipStdev: Float32Array;
    if (this.ownershipMode === 'tree') {
      const visits = this.rootNode.visits;
      let cached = this.treeOwnershipCache;
      const refreshIntervalMs = args.ownershipRefreshIntervalMs ?? 0;
      const now = getAnimationNow();
      if (!cached) {
        cached = { visits, timestamp: now, ...averageTreeOwnership(this.rootNode) };
        this.treeOwnershipCache = cached;
      } else if (cached.visits !== visits && (refreshIntervalMs <= 0 || now - cached.timestamp >= refreshIntervalMs)) {
        cached = { visits, timestamp: now, ...averageTreeOwnership(this.rootNode) };
        this.treeOwnershipCache = cached;
      }
      ownership = cloneBuffers ? new Float32Array(cached.ownership) : cached.ownership;
      ownershipStdev = cloneBuffers ? new Float32Array(cached.ownershipStdev) : cached.ownershipStdev;
    } else {
      ownership = this.ownershipMode === 'none' ? new Float32Array(0)
        : cloneBuffers ? new Float32Array(this.rootOwnership) : this.rootOwnership;
      ownershipStdev = new Float32Array(0);
    }
    const policyOut = cloneBuffers ? new Float32Array(this.rootPolicy) : this.rootPolicy;

    return {
      rootWinRate,
      rootScoreLead,
      rootScoreSelfplay,
      rootScoreStdev,
      rootVisits: this.rootNode.visits,
      ownershipMode: this.ownershipMode,
      rootWeight: this.rootNode.weightSum,
      rootUtility: rootStats.rootUtility,
      rawWinRate: this.rootRaw.winRate,
      rawScoreLead: this.rootRaw.scoreLead,
      rawScoreSelfplay: this.rootRaw.scoreSelfplay,
      rawScoreSelfplayStdev: this.rootRaw.scoreSelfplayStdev,
      rawNoResultProb: this.rootRaw.noResultProb,
      rawStWrError: this.rootRaw.stWrError,
      rawStScoreError: this.rootRaw.stScoreError,
      rawVarTimeLeft: this.rootRaw.varTimeLeft,
      ownership,
      ownershipStdev,
      policy: policyOut,
      moves,
    };
  }
}
