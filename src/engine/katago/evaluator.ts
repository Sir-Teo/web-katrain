import * as tf from '@tensorflow/tfjs-core';
import type { GameRules, Player } from '../../types';
import { getAnimationNow } from '../../utils/animationFrame';
import { areaFeatureModeForRules, isSuicideLegal } from '../../utils/goRules';
import type { BatchLatencyTracker } from './adaptiveBatch';
import { postprocessKataGoV8 } from './evalV8';
import { fillInputsV7Fast, type RecentMove } from './featuresV7Fast';
import {
  BLACK,
  BOARD_AREA,
  BOARD_SIZE,
  WHITE,
  computeAreaMapV7KataGoInto,
  computeIndependentLifeAreaInto,
  computeLadderFeaturesV7KataGoInto,
  computeLadderedStonesV7KataGoInto,
  computeLibertyMapInto,
} from './fastBoard';
import { historyFeaturesV7 } from './historyV7';
import type { KataGoModelV8Tf } from './modelV8';
import { ANY_SYMMETRY, hashInputs, type NnCache, type NnCacheEntry } from './nnCache';
import { NUM_SYMMETRIES, getSymPosMap } from './symmetry';

/*
 * The network side of the search: turning positions into v7 input planes,
 * running them through the model in batches, and reading the outputs back.
 *
 * Every array an evaluation returns belongs to that evaluation (or, for the
 * liberty map, to the state the caller passed in). Nothing points into scratch
 * that the next batch reuses, so two batches may be in flight at once and a
 * caller may keep an evaluation across an await. The input scratch below is
 * shared, but it is only touched synchronously, before the batch is handed to
 * the network.
 */

type PolicyValueOutput = ReturnType<KataGoModelV8Tf['forwardPolicyValue']>;
type PolicyValueOwnershipOutput = ReturnType<KataGoModelV8Tf['forward']>;

const hasOwnership = (out: PolicyValueOutput | PolicyValueOwnershipOutput): out is PolicyValueOwnershipOutput => {
  return 'ownership' in out;
};

/** A position to evaluate, with everything its input planes encode. */
export type EvalState = {
  superkoBanned?: Uint8Array;
  stones: Uint8Array;
  koPoint: number;
  prevStones: Uint8Array;
  prevKoPoint: number;
  prevPrevStones: Uint8Array;
  prevPrevKoPoint: number;
  currentPlayer: Player;
  recentMoves: RecentMove[];
  libertyMap?: Uint8Array;
  prevLibertyMap?: Uint8Array;
  prevPrevLibertyMap?: Uint8Array;
  komi?: number;
  encorePhase?: number;
  secondEncoreStart?: Uint8Array;
  conservativePassAndIsRoot?: boolean;
  symmetry?: number;
  /** KataGo maxHistory: how far back the history planes may look. Defaults to 5. */
  maxHistory?: number;
  /** KataGo enablePassingHacks: hide the end of the game from a side that is losing. */
  enablePassingHacks?: boolean;
};

export type NeuralEval = {
  policy: Float32Array; // len 361, in symmetry space if symmetry != 0
  symmetry: number; // 0..7, where 0 is identity
  passLogit: number;
  blackWinProb: number;
  blackScoreLead: number;
  blackScoreMean: number;
  blackScoreStdev: number;
  blackNoResultProb: number;
  // -1 when the net is older than model version 10 and does not predict them.
  shorttermWinlossError: number;
  shorttermScoreError: number;
  /** KataGo varTimeLeft: how much meaningful game the net thinks is left. */
  varTimeLeft: number;
  libertyMap: Uint8Array;
  ownership?: Float32Array; // len 361, raw logits (player-to-move perspective, symmetry space if symmetry != 0)
  // Set when `ownership` already holds tanh-activated values rather than raw logits,
  // which is the case once several symmetries have been averaged together.
  ownershipIsActivated?: boolean;
};

/** Ownership as tanh-activated values, whatever form the eval carries it in. */
export function activatedOwnership(ev: NeuralEval, pos: number, outputScaleMultiplier: number): number {
  const raw = ev.ownership![pos]!;
  return ev.ownershipIsActivated ? raw : Math.tanh(raw * outputScaleMultiplier);
}

function hasLadderCandidates(libertyMap: Uint8Array): boolean {
  for (let i = 0; i < libertyMap.length; i++) {
    const v = libertyMap[i]!;
    if (v === 1 || v === 2) return true;
  }
  return false;
}

/** Input scratch: filled and handed to the network synchronously, never returned. */
type InputScratch = {
  spatialBatch: Float32Array;
  globalBatch: Float32Array;
  areaMapScratch: Uint8Array;
  ladderedStonesScratch: Uint8Array;
  ladderWorkingMovesScratch: Uint8Array;
  prevLadderedStonesScratch: Uint8Array;
  prevPrevLadderedStonesScratch: Uint8Array;
  spatialScratch: Float32Array;
  globalScratch: Float32Array;
  /** The same two planes' bits, for the cache's hash. */
  spatialWords: Uint32Array;
  globalWords: Uint32Array;
  hash: Uint32Array;
};

let inputScratch: InputScratch | null = null;
let inputScratchBoardArea = 0;

function getInputScratch(batch: number): InputScratch {
  const neededSpatial = batch * BOARD_AREA * 22;
  const neededGlobal = batch * 19;
  if (inputScratch && inputScratchBoardArea === BOARD_AREA && inputScratch.spatialBatch.length >= neededSpatial) {
    return inputScratch;
  }
  const spatialScratch = new Float32Array(BOARD_AREA * 22);
  const globalScratch = new Float32Array(19);
  inputScratch = {
    spatialBatch: new Float32Array(neededSpatial),
    globalBatch: new Float32Array(neededGlobal),
    areaMapScratch: new Uint8Array(BOARD_AREA),
    ladderedStonesScratch: new Uint8Array(BOARD_AREA),
    ladderWorkingMovesScratch: new Uint8Array(BOARD_AREA),
    prevLadderedStonesScratch: new Uint8Array(BOARD_AREA),
    prevPrevLadderedStonesScratch: new Uint8Array(BOARD_AREA),
    spatialScratch,
    globalScratch,
    spatialWords: new Uint32Array(spatialScratch.buffer),
    globalWords: new Uint32Array(globalScratch.buffer),
    hash: new Uint32Array(2),
  };
  inputScratchBoardArea = BOARD_AREA;
  return inputScratch;
}

/**
 * How a search sends its positions to the network: evaluateBatch, or a stand-in
 * that joins several searches' positions into one batch (searchGroup.ts).
 */
export type EvaluateBatchFn = typeof evaluateBatch;

export async function evaluateBatch(args: {
  model: KataGoModelV8Tf;
  includeOwnership?: boolean;
  rules: GameRules;
  nnRandomize: boolean;
  policyOptimism: number;
  komi: number;
  /** Doublings of search one side is treated as having; 0 disables it. */
  playoutDoublingAdvantage?: number;
  /** Which colour that advantage belongs to. */
  playoutDoublingAdvantagePla?: Player;
  states: EvalState[];
  /** Outputs kept from earlier evaluations of the same network (nnCache.ts). */
  cache?: NnCache | null;
}): Promise<NeuralEval[]> {
  const { model, states } = args;
  const cache = args.cache ?? null;
  const includeOwnership = args.includeOwnership === true;
  const rules = args.rules;
  const nnRandomize = args.nnRandomize;
  const policyOptimism = Math.max(0, Math.min(args.policyOptimism, 1));
  const areaMode = areaFeatureModeForRules(rules);
  const includeAreaFeature = areaMode !== 'none';
  const multiStoneSuicideLegal = isSuicideLegal(rules);
  const pda = args.playoutDoublingAdvantage ?? 0;
  const pdaPla = args.playoutDoublingAdvantagePla ?? 'black';
  const batch = states.length;
  const scratch = getInputScratch(batch);
  const spatialBatch = scratch.spatialBatch.subarray(0, batch * BOARD_AREA * 22);
  const globalBatch = scratch.globalBatch.subarray(0, batch * 19);
  const spatialScratch = scratch.spatialScratch;
  const globalScratch = scratch.globalScratch;
  const symmetries = new Uint8Array(batch);
  const libertyMaps = new Array<Uint8Array>(batch);
  // Where each position's outputs come from: a row of this batch's network
  // read-back, or a cached row.
  const networkRows = new Int32Array(batch).fill(-1);
  const cachedRows: Array<NnCacheEntry | null> = cache ? new Array<NnCacheEntry | null>(batch).fill(null) : [];
  const cacheKeys = cache ? new Float64Array(batch) : null;
  const cacheChecks = cache ? new Float64Array(batch) : null;
  let networkBatch = 0;

  for (let i = 0; i < batch; i++) {
    const state = states[i]!;
    // The caller's own liberty map when it has one; otherwise one this
    // evaluation owns, since it is returned with the result.
    const libertyMap = state.libertyMap ?? computeLibertyMapInto(state.stones, new Uint8Array(BOARD_AREA));
    libertyMaps[i] = libertyMap;
    let areaMap: Uint8Array | undefined;
    if (state.secondEncoreStart) {
      const slot = scratch.areaMapScratch;
      computeIndependentLifeAreaInto(state.stones, slot, { keepStones: false, isMultiStoneSuicideLegal: multiStoneSuicideLegal });
      for (let p = 0; p < slot.length; p++) {
        if (!slot[p] && state.secondEncoreStart[p] === state.stones[p]) slot[p] = state.stones[p]!;
      }
      areaMap = slot;
    } else if (includeAreaFeature) {
      const slot = scratch.areaMapScratch;
      if (areaMode === 'independent-life') {
        computeIndependentLifeAreaInto(state.stones, slot, { keepStones: true, isMultiStoneSuicideLegal: multiStoneSuicideLegal });
      } else computeAreaMapV7KataGoInto(state.stones, slot, multiStoneSuicideLegal);
      areaMap = slot;
    }
    if (hasLadderCandidates(libertyMap)) {
      computeLadderFeaturesV7KataGoInto({
        stones: state.stones,
        koPoint: state.koPoint,
        currentPlayer: state.currentPlayer === 'black' ? BLACK : WHITE,
        outLadderedStones: scratch.ladderedStonesScratch,
        outLadderWorkingMoves: scratch.ladderWorkingMovesScratch,
      });
    } else {
      scratch.ladderedStonesScratch.fill(0);
      scratch.ladderWorkingMovesScratch.fill(0);
    }

    const recentMoves = state.recentMoves;
    const history = historyFeaturesV7({
      recentMoves, currentPlayer: state.currentPlayer, rules,
      encorePhase: state.encorePhase,
      conservativePassAndIsRoot: state.conservativePassAndIsRoot,
      enablePassingHacks: state.enablePassingHacks, maxHistory: state.maxHistory,
      areaMap,
      selfKomi: (state.currentPlayer === 'white' ? 1 : -1) * (state.komi ?? args.komi),
    });
    const numTurnsOfHistoryIncluded = history.turnsIncluded;

    const prevLadderStones = numTurnsOfHistoryIncluded < 1 ? state.stones : state.prevStones;
    const prevLadderKoPoint = numTurnsOfHistoryIncluded < 1 ? state.koPoint : state.prevKoPoint;
    const prevPrevLadderStones = numTurnsOfHistoryIncluded < 2 ? prevLadderStones : state.prevPrevStones;
    const prevPrevLadderKoPoint = numTurnsOfHistoryIncluded < 2 ? prevLadderKoPoint : state.prevPrevKoPoint;

    const prevLibertyMap = prevLadderStones === state.stones ? libertyMap : state.prevLibertyMap;
    if (prevLibertyMap && !hasLadderCandidates(prevLibertyMap)) {
      scratch.prevLadderedStonesScratch.fill(0);
    } else {
      computeLadderedStonesV7KataGoInto({
        stones: prevLadderStones,
        koPoint: prevLadderKoPoint,
        outLadderedStones: scratch.prevLadderedStonesScratch,
      });
    }
    const prevPrevLibertyMap =
      prevPrevLadderStones === prevLadderStones ? prevLibertyMap : state.prevPrevLibertyMap;
    if (prevPrevLibertyMap && !hasLadderCandidates(prevPrevLibertyMap)) {
      scratch.prevPrevLadderedStonesScratch.fill(0);
    } else {
      computeLadderedStonesV7KataGoInto({
        stones: prevPrevLadderStones,
        koPoint: prevPrevLadderKoPoint,
        outLadderedStones: scratch.prevPrevLadderedStonesScratch,
      });
    }

    fillInputsV7Fast({
      stones: state.stones,
      koPoint: state.koPoint,
      superkoBanned: state.superkoBanned,
      currentPlayer: state.currentPlayer,
      recentMoves,
      encorePhase: state.encorePhase,
      secondEncoreStart: state.secondEncoreStart,
      komi: state.komi ?? args.komi,
      rules,
      conservativePassAndIsRoot: state.conservativePassAndIsRoot,
      historyFeatures: history,
      enablePassingHacks: state.enablePassingHacks,
      // KataGo signs the advantage per node: it belongs to one colour, so it
      // flips whenever the side to move flips.
      playoutDoublingAdvantage: pda === 0 ? 0 : state.currentPlayer === pdaPla ? pda : -pda,
      libertyMap,
      areaMap,
      ladderedStones: scratch.ladderedStonesScratch,
      ladderWorkingMoves: scratch.ladderWorkingMovesScratch,
      prevLadderedStones: scratch.prevLadderedStonesScratch,
      prevPrevLadderedStones: scratch.prevPrevLadderedStonesScratch,
      outSpatial: spatialScratch,
      outGlobal: globalScratch,
    });

    const requestedSymmetry = state.symmetry;
    const fixedSymmetry = typeof requestedSymmetry === 'number' && Number.isFinite(requestedSymmetry);
    const sym = fixedSymmetry
      ? Math.max(0, Math.min(NUM_SYMMETRIES - 1, Math.floor(requestedSymmetry)))
      : nnRandomize
        ? ((Math.random() * NUM_SYMMETRIES) | 0)
        : 0;
    symmetries[i] = sym;

    if (cache) {
      // A random symmetry takes whichever one the cache has; the draw above
      // still happens, so the random sequence does not depend on hits.
      const hash = scratch.hash;
      hashInputs(scratch.spatialWords, scratch.globalWords, fixedSymmetry || !nnRandomize ? sym : ANY_SYMMETRY, BOARD_AREA, hash);
      const entry = cache.get(hash[0]!, hash[1]!, includeOwnership);
      if (entry) {
        cachedRows[i] = entry;
        symmetries[i] = entry.symmetry;
        continue;
      }
      cacheKeys![i] = hash[0]!;
      cacheChecks![i] = hash[1]!;
    }

    const networkRow = networkBatch++;
    networkRows[i] = networkRow;
    const spatialOffset = networkRow * BOARD_AREA * 22;
    if (sym === 0) {
      spatialBatch.set(spatialScratch, spatialOffset);
    } else {
      const symOff = sym * BOARD_AREA;
      const symPosMap = getSymPosMap();
      const src = spatialScratch;
      for (let pos = 0; pos < BOARD_AREA; pos++) {
        const dstPos = symPosMap[symOff + pos]!;
        const srcBase = pos * 22;
        const dstBase = spatialOffset + dstPos * 22;
        for (let c = 0; c < 22; c++) {
          spatialBatch[dstBase + c] = src[srcBase + c]!;
        }
      }
    }

    globalBatch.set(globalScratch, networkRow * 19);
  }

  const layout = outputLayout(model, includeOwnership);
  let packed: Float32Array = new Float32Array(0);
  if (networkBatch > 0) {
    const spatialTensor = tf.tensor4d(spatialBatch.subarray(0, networkBatch * BOARD_AREA * 22), [
      networkBatch,
      BOARD_SIZE,
      BOARD_SIZE,
      22,
    ]);
    const globalTensor = tf.tensor2d(globalBatch.subarray(0, networkBatch * 19), [networkBatch, 19]);
    let out: PolicyValueOwnershipOutput | PolicyValueOutput | null = null;
    try {
      out = includeOwnership ? model.forward(spatialTensor, globalTensor) : model.forwardPolicyValue(spatialTensor, globalTensor);
      packed = await readOutputs(out, networkBatch, includeOwnership, layout);
    } finally {
      // Without this a forward pass that throws (a lost GPU device, an
      // out-of-memory read-back) stranded the batch's inputs and outputs.
      spatialTensor.dispose();
      globalTensor.dispose();
      if (out) {
        out.policy.dispose();
        out.policyPass.dispose();
        out.value.dispose();
        out.scoreValue.dispose();
        if (hasOwnership(out)) out.ownership.dispose();
      }
    }
  }

  const results: NeuralEval[] = [];
  for (let i = 0; i < batch; i++) {
    const cached = cache ? cachedRows[i] : null;
    let row = packed;
    let rowStart = 0;
    if (cached) {
      row = cached.row;
    } else {
      rowStart = networkRows[i]! * layout.rowLength;
      // A copy, so the cache never shares memory with what this batch returns.
      if (cache) {
        cache.set(cacheKeys![i]!, cacheChecks![i]!, symmetries[i]!, includeOwnership, packed.slice(rowStart, rowStart + layout.rowLength));
      }
    }
    results.push(
      decodeOutputs({
        rules,
        model,
        layout,
        row,
        rowStart,
        policyOptimism,
        includeOwnership,
        state: states[i]!,
        symmetry: symmetries[i]!,
        libertyMap: libertyMaps[i]!,
      })
    );
  }

  return results;
}

/**
 * Where each output sits in one position's row of the batch's read-back: the
 * policy (every point, all its channels), the pass policy, the three value
 * logits, the score values, then the ownership when it was asked for.
 */
type OutputLayout = {
  policyChannels: number;
  scoreChannels: number;
  pass: number;
  value: number;
  score: number;
  ownership: number;
  rowLength: number;
};

function outputLayout(model: KataGoModelV8Tf, includeOwnership: boolean): OutputLayout {
  const policyChannels = model.policyOutChannels;
  const scoreChannels = model.scoreValueChannels;
  const pass = BOARD_AREA * policyChannels;
  const value = pass + policyChannels;
  const score = value + 3;
  const ownership = score + scoreChannels;
  return {
    policyChannels,
    scoreChannels,
    pass,
    value,
    score,
    ownership,
    rowLength: ownership + (includeOwnership ? BOARD_AREA : 0),
  };
}

/**
 * Reads every output of the batch back in one go. On a GPU each read-back is a
 * round trip that waits for the device, and there were four or five per batch;
 * joining the outputs first makes it one.
 */
async function readOutputs(
  out: PolicyValueOwnershipOutput | PolicyValueOutput,
  batch: number,
  includeOwnership: boolean,
  layout: OutputLayout
): Promise<Float32Array> {
  if (includeOwnership && !hasOwnership(out)) throw new Error('Missing ownership output');
  const joined = tf.tidy(() => {
    const parts: tf.Tensor[] = [out.policy, out.policyPass, out.value, out.scoreValue];
    if (includeOwnership && hasOwnership(out)) parts.push(out.ownership);
    return tf.concat(
      parts.map((part) => tf.reshape(part, [batch, -1])),
      1
    );
  });
  try {
    const packed = (await joined.data()) as Float32Array;
    if (packed.length !== batch * layout.rowLength) {
      throw new Error(`Network outputs have ${packed.length / batch} values a position, expected ${layout.rowLength}`);
    }
    return packed;
  } finally {
    joined.dispose();
  }
}

/** One position's evaluation from its row of network outputs. */
function decodeOutputs(args: {
  rules: GameRules;
  model: KataGoModelV8Tf;
  layout: OutputLayout;
  row: Float32Array;
  rowStart: number;
  policyOptimism: number;
  includeOwnership: boolean;
  state: EvalState;
  symmetry: number;
  libertyMap: Uint8Array;
}): NeuralEval {
  const { model, layout, row, rowStart } = args;
  const policyChannels = layout.policyChannels;
  const usePolicyOptimism = policyChannels === 2 || (policyChannels === 4 && model.modelVersion >= 16);
  const mix = usePolicyOptimism ? args.policyOptimism : 0;

  let policy: Float32Array;
  let passLogit: number;
  if (policyChannels > 1) {
    policy = new Float32Array(BOARD_AREA);
    for (let p = 0; p < BOARD_AREA; p++) {
      const src = rowStart + p * policyChannels;
      const base = row[src]!;
      const opt = row[src + 1]!;
      policy[p] = base + (opt - base) * mix;
    }
    const passBase = row[rowStart + layout.pass]!;
    const passOpt = row[rowStart + layout.pass + 1]!;
    passLogit = Math.fround(passBase + (passOpt - passBase) * mix);
  } else {
    policy = row.subarray(rowStart, rowStart + BOARD_AREA);
    passLogit = row[rowStart + layout.pass]!;
  }

  const valueStart = rowStart + layout.value;
  const scoreStart = rowStart + layout.score;
  const evaled = postprocessKataGoV8({
    nextPlayer: args.state.currentPlayer,
    rules: args.rules,
    valueLogits: row.subarray(valueStart, valueStart + 3),
    scoreValue: row.subarray(scoreStart, scoreStart + layout.scoreChannels),
    postProcessParams: model.postProcessParams,
    modelVersion: model.modelVersion,
  });
  const ownershipStart = rowStart + layout.ownership;

  return {
    policy,
    symmetry: args.symmetry,
    passLogit,
    shorttermWinlossError: evaled.shorttermWinlossError,
    shorttermScoreError: evaled.shorttermScoreError,
    varTimeLeft: evaled.varTimeLeft,
    blackWinProb: evaled.blackWinProb,
    blackScoreLead: evaled.blackScoreLead,
    blackScoreMean: evaled.blackScoreMean,
    blackScoreStdev: evaled.blackScoreStdev,
    blackNoResultProb: evaled.blackNoResultProb,
    libertyMap: args.libertyMap,
    ownership: args.includeOwnership ? row.subarray(ownershipStart, ownershipStart + BOARD_AREA) : undefined,
  };
}


export function clampRootSymmetrySamples(samples?: number): number {
  if (typeof samples !== 'number' || !Number.isFinite(samples)) return 1;
  return Math.max(1, Math.min(NUM_SYMMETRIES, Math.floor(samples)));
}

/**
 * The most symmetries to average at the root.
 *
 * The net is only approximately symmetry-equivariant, so a single view of a position
 * carries real noise -- on the shipped 6-block net that is worth up to ~0.25 of ownership
 * on a point. Averaging several views cancels most of it. The views cost one batched
 * evaluation, which on a GPU is little more than one view, but on WASM it is one
 * evaluation per view, and the search waits for it, so the worker also passes a time
 * budget (ROOT_EVAL_BUDGET_MS) that lowers the count when the network is slow. The
 * pure-JS 'cpu' fallback, where a single forward pass already dominates, takes one.
 */
export function rootSymmetrySamplesForBackend(backend: string): number {
  if (backend === 'webgpu') return NUM_SYMMETRIES;
  if (backend === 'wasm') return 4;
  return 1;
}

function averageRootEvals(evals: NeuralEval[], outputScaleMultiplier: number): NeuralEval {
  const first = evals[0];
  if (!first) throw new Error('No root evaluations to average');
  if (evals.length === 1) return first;

  const inv = 1.0 / evals.length;
  const symPosMap = getSymPosMap();
  const policyProbSums = new Float64Array(BOARD_AREA);
  const ownershipSums = first.ownership ? new Float64Array(BOARD_AREA) : null;
  let passProbSum = 0;
  let blackWinProb = 0;
  let blackScoreLead = 0;
  let blackScoreMean = 0;
  let blackScoreMeanSq = 0;
  let blackNoResultProb = 0;
  let shorttermWinlossError = 0;
  let shorttermScoreError = 0;
  let varTimeLeft = 0;

  for (const ev of evals) {
    const sym = ev.symmetry;
    const symOff = sym * BOARD_AREA;
    let maxLogit = ev.passLogit;
    for (let p = 0; p < BOARD_AREA; p++) {
      const logit = ev.policy[p]!;
      if (logit > maxLogit) maxLogit = logit;
    }

    let probSum = Math.exp(ev.passLogit - maxLogit);
    for (let p = 0; p < BOARD_AREA; p++) probSum += Math.exp(ev.policy[p]! - maxLogit);
    const probScale = inv / probSum;
    passProbSum += Math.exp(ev.passLogit - maxLogit) * probScale;

    for (let p = 0; p < BOARD_AREA; p++) {
      const symPos = sym === 0 ? p : symPosMap[symOff + p]!;
      policyProbSums[p] += Math.exp(ev.policy[symPos]! - maxLogit) * probScale;
      if (ownershipSums) {
        if (!ev.ownership) throw new Error('Missing ownership output');
        // KataGo averages ownership after the tanh, not before, so do the same here.
        ownershipSums[p] += activatedOwnership(ev, symPos, outputScaleMultiplier) * inv;
      }
    }

    blackWinProb += ev.blackWinProb * inv;
    blackScoreLead += ev.blackScoreLead * inv;
    blackScoreMean += ev.blackScoreMean * inv;
    blackScoreMeanSq += (ev.blackScoreStdev * ev.blackScoreStdev + ev.blackScoreMean * ev.blackScoreMean) * inv;
    blackNoResultProb += ev.blackNoResultProb * inv;
    if (ev.shorttermWinlossError >= 0) shorttermWinlossError += ev.shorttermWinlossError * inv;
    if (ev.shorttermScoreError >= 0) shorttermScoreError += ev.shorttermScoreError * inv;
    varTimeLeft += ev.varTimeLeft * inv;
  }

  const minPolicyProb = 1e-30;
  const policy = new Float32Array(BOARD_AREA);
  for (let p = 0; p < BOARD_AREA; p++) policy[p] = Math.log(Math.max(minPolicyProb, policyProbSums[p]!));

  let ownership: Float32Array | undefined;
  if (ownershipSums) {
    ownership = new Float32Array(BOARD_AREA);
    for (let p = 0; p < BOARD_AREA; p++) ownership[p] = ownershipSums[p]!;
  }

  return {
    policy,
    symmetry: 0,
    passLogit: Math.log(Math.max(minPolicyProb, passProbSum)),
    blackWinProb,
    blackScoreLead,
    blackScoreMean,
    blackScoreStdev: Math.sqrt(Math.max(0, blackScoreMeanSq - blackScoreMean * blackScoreMean)),
    blackNoResultProb,
    // Averaged over the symmetries that reported them; -1 if the net has no such head.
    shorttermWinlossError: first.shorttermWinlossError >= 0 ? shorttermWinlossError : -1,
    shorttermScoreError: first.shorttermScoreError >= 0 ? shorttermScoreError : -1,
    varTimeLeft,
    libertyMap: first.libertyMap,
    ownership,
    ownershipIsActivated: ownership ? true : undefined,
  };
}

/**
 * The most a root evaluation should take when the number of symmetries it
 * averages follows measured latency (`rootEvalBudgetMs`). Nothing is searched
 * until it returns, and after a re-root it is the wait between the move and the
 * first update. On single-threaded WASM at 19x19 four symmetries of the bundled
 * b6 net took 158 ms against 38 ms for one, and of a b18 net about 3 s.
 */
export const ROOT_EVAL_BUDGET_MS = 100;

/**
 * How many root symmetries fit the budget: the most, up to `cap`, whose batch
 * `estimate` expects to take at most `budgetMs`, and at least one. The sizes
 * tried are powers of two and the cap, like leaf batches, so a GPU does not
 * compile shaders for odd shapes. Null when `estimate` has nothing for one
 * position.
 */
export function rootSymmetriesWithinBudget(
  cap: number,
  budgetMs: number,
  estimate: (size: number) => number | null
): number | null {
  if (estimate(1) === null) return null;
  let chosen = 1;
  for (let size = 2; chosen < cap; size *= 2) {
    const count = Math.min(size, cap);
    const expectedMs = estimate(count);
    if (expectedMs === null || expectedMs > budgetMs) break;
    chosen = count;
  }
  return chosen;
}

const symmetryRange = (from: number, to: number): number[] => {
  const out: number[] = [];
  for (let symmetry = from; symmetry < to; symmetry++) out.push(symmetry);
  return out;
};

/**
 * Evaluates the root position. Unlike leaf evaluations this never randomizes the
 * symmetry: either one fixed view, or a fixed set of views averaged together. The root
 * is evaluated once and its numbers are what the user reads, so randomizing it would
 * only add noise to the reported win rate, score and ownership map.
 *
 * With more than one symmetry allowed, symmetries 0, 1, 2... are averaged: all
 * `rootSymmetrySamples` of them, or with `rootEvalBudgetMs` as many as measured
 * latency says fit that budget (`rootSymmetriesWithinBudget`). The latency is
 * the leaf batches' in `latencyTracker`. Before there is any, one symmetry is
 * timed first (views the cache answers are free and not timed) and more are
 * added in batches of 1, 2, 4 while the total fits; that first timing goes into
 * the tracker.
 */
export async function evaluateRootEval(args: {
  model: KataGoModelV8Tf;
  includeOwnership?: boolean;
  rules: GameRules;
  rootSymmetrySamples?: number;
  /** Choose the symmetry count from latency, so the evaluation takes about this long at most. */
  rootEvalBudgetMs?: number;
  latencyTracker?: BatchLatencyTracker | null;
  policyOptimism: number;
  komi: number;
  playoutDoublingAdvantage?: number;
  playoutDoublingAdvantagePla?: Player;
  outputScaleMultiplier: number;
  state: EvalState;
  cache?: NnCache | null;
  /** Where the views go; evaluateBatch unless the search is one of a group. */
  evaluate?: EvaluateBatchFn;
}): Promise<NeuralEval> {
  const evaluateViews = args.evaluate ?? evaluateBatch;
  const evaluate = (symmetries: number[]): Promise<NeuralEval[]> =>
    evaluateViews({
      model: args.model,
      includeOwnership: args.includeOwnership,
      rules: args.rules,
      nnRandomize: false,
      policyOptimism: args.policyOptimism,
      komi: args.komi,
      playoutDoublingAdvantage: args.playoutDoublingAdvantage,
      playoutDoublingAdvantagePla: args.playoutDoublingAdvantagePla,
      states: symmetries.map((symmetry) => ({ ...args.state, symmetry })),
      cache: args.cache,
    });

  const cap = clampRootSymmetrySamples(args.rootSymmetrySamples);
  if (cap <= 1) return (await evaluate([args.state.symmetry ?? 0]))[0]!;

  const budgetMs = args.rootEvalBudgetMs;
  if (budgetMs === undefined) return averageRootEvals(await evaluate(symmetryRange(0, cap)), args.outputScaleMultiplier);

  const tracker = args.latencyTracker ?? null;
  const planned = tracker ? rootSymmetriesWithinBudget(cap, budgetMs, (size) => tracker.estimate(size)) : null;
  if (planned !== null) return averageRootEvals(await evaluate(symmetryRange(0, planned)), args.outputScaleMultiplier);

  const cache = args.cache ?? null;
  let evals: NeuralEval[] = [];
  let count = cap;
  let timed = false;
  while (evals.length < count) {
    const from = evals.length;
    if (timed) {
      evals = evals.concat(await evaluate(symmetryRange(from, Math.min(count, from * 2))));
      continue;
    }
    const hitsBefore = cache ? cache.stats().hits : 0;
    const startedAt = getAnimationNow();
    evals = evals.concat(await evaluate([from]));
    // A view the cache answered says nothing about the network's speed.
    if (cache && cache.stats().hits > hitsBefore) continue;
    const singleMs = getAnimationNow() - startedAt;
    timed = true;
    tracker?.record(1, singleMs);
    count = Math.max(evals.length, rootSymmetriesWithinBudget(cap, budgetMs, (size) => singleMs * size) ?? 1);
  }
  return averageRootEvals(evals, args.outputScaleMultiplier);
}
