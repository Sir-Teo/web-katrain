import type { GameSettings } from '../../types';
import { resolveModelUrlForFetch } from '../../utils/modelUrl';
import { detectNativeThreadCount } from '../../utils/workerThreads';

// This revision is also checked by native/build.py and the live engine tests.
export const EMBEDDED_REVISION = '0dc9b4d84cb0f48deac406c6cd97acc532fb0185';
export const EMBEDDED_BACKEND = 'KataGo C++ · WASM';
/** The same search with its network on the GPU (gpuBridge.ts). */
export const EMBEDDED_GPU_BACKEND = 'KataGo C++ · WebGPU';
export const isEmbeddedBackend = (backend: string | null | undefined): boolean =>
  backend === EMBEDDED_BACKEND || backend === EMBEDDED_GPU_BACKEND;
export type EmbeddedMode = 'reference' | 'parallel';
export type NativeCommand = 'analysis' | 'gtp';
export type EmbeddedConfig = {
  model: string;
  human?: string;
  mode: EmbeddedMode;
  cleanup: boolean;
  threads: number;
  randomize: boolean;
  /** Evaluate the network on the GPU, in parallel mode and where there is one. */
  gpu?: boolean;
  overrides: string;
  /**
   * The largest side of the boards this engine will be asked about. KataGo
   * evaluates every position at this size, so a 9x9 game in the default 19x19
   * buffer costs four times what it needs to. Convolutional networks answer
   * bit for bit the same at either size, transformers to about 1e-6.
   */
  boardSize?: number;
};

// A tiny function returning i8x16.splat(0). Exception handling alone
// does not guarantee the SIMD instructions used by the Eigen build.
export function embeddedInstructionsAvailable(): boolean {
  return typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && 'Exception' in WebAssembly &&
    WebAssembly.validate(Uint8Array.of(0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,8,1,6,0,65,0,253,15,11));
}

// Multiplies and adds three splatted zeros with f32x4.relaxed_madd.
export function relaxedSimdAvailable(): boolean {
  return typeof WebAssembly !== 'undefined' &&
    WebAssembly.validate(Uint8Array.of(0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,19,1,17,0,
      65,0,253,15,65,0,253,15,65,0,253,15,253,133,2,11));
}

/**
 * The module to run. Fused multiply-adds make the network about a quarter
 * faster but round differently in the last bits, and not on every CPU alike,
 * so reproducible searches keep the module that matches desktop KataGo.
 */
export function nativeModule(mode: EmbeddedMode): 'katago.wasm' | 'katago-relaxed.wasm' {
  return mode === 'parallel' && relaxedSimdAvailable() ? 'katago-relaxed.wasm' : 'katago.wasm';
}

export function embeddedAvailable(): boolean {
  return globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined'
    && embeddedInstructionsAvailable();
}

export function embeddedConfig(s: GameSettings): EmbeddedConfig {
  return {
    model: resolveModelUrlForFetch(s.katagoModelUrl),
    human: (s.humanSlEnabled || s.aiStrategy === 'human') && s.humanSlModelUrl
      ? resolveModelUrlForFetch(s.humanSlModelUrl) : undefined,
    mode: s.embeddedMode,
    cleanup: s.embeddedCleanup,
    threads: s.embeddedThreads || detectNativeThreadCount(),
    randomize: s.katagoNnRandomize,
    overrides: s.embeddedOverrides,
    ...(s.embeddedGpu && s.embeddedMode === 'parallel' ? { gpu: true } : {}),
  };
}

// Only numeric, boolean and player settings in the pinned SearchParams are
// accepted. Never allow include, filesystem, logging or backend directives
// in a setting that could come from a stored preferences file.
const searchKeys = new Set(`
winLossUtilityFactor staticScoreUtilityFactor dynamicScoreUtilityFactor dynamicScoreCenterZeroWeight dynamicScoreCenterScale
noResultUtilityForWhite drawEquivalentWinsForWhite cpuctExploration cpuctExplorationLog cpuctExplorationBase
cpuctUtilityStdevPrior cpuctUtilityStdevPriorWeight cpuctUtilityStdevScale fpuReductionMax fpuLossProp
fpuParentWeightByVisitedPolicy fpuParentWeightByVisitedPolicyPow fpuParentWeight policyOptimism valueWeightExponent
useNoisePruning noisePruneUtilityScale noisePruningCap useUncertainty uncertaintyCoeff
uncertaintyExponent uncertaintyMaxWeight useGraphSearch graphSearchRepBound graphSearchCatchUpLeakProb
rootNoiseEnabled rootDirichletNoiseTotalConcentration rootDirichletNoiseWeight rootPolicyTemperature rootPolicyTemperatureEarly
rootFpuReductionMax rootFpuLossProp rootNumSymmetriesToSample rootSymmetryPruning rootDesiredPerChildVisitsCoeff
rootPolicyOptimism chosenMoveTemperature chosenMoveTemperatureEarly chosenMoveTemperatureHalflife chosenMoveTemperatureOnlyBelowProb
chosenMoveSubtract chosenMovePrune useLcbForSelection lcbStdevs minVisitPropForLCB
useNonBuggyLcb rootEndingBonusPoints rootPruneUselessMoves conservativePass fillDameBeforePass
wideRootNoise enablePassingHacks enableMorePassingHacks alwaysComputePassAliveUnderSuicideRules
excludeTerritoryAdjacentToAtari playoutDoublingAdvantage playoutDoublingAdvantagePla visitCapContempt visitCapContemptPla
avoidRepeatedPatternUtility nnPolicyTemperature antiMirror ignorePreRootHistory ignoreAllHistory
subtreeValueBiasFactor subtreeValueBiasTableNumShards subtreeValueBiasFreeProp subtreeValueBiasWeightExponent useEvalCache
evalCacheMinVisits nodeTableShardsPowerOfTwo numVirtualLossesPerThread numThreads minPlayoutsPerThread
maxVisits maxPlayouts maxTime maxVisitsPondering maxPlayoutsPondering
maxTimePondering lagBuffer searchFactorAfterOnePass searchFactorAfterTwoPass treeReuseCarryOverTimeFactor
overallocateTimeFactor midgameTimeFactor midgameTurnPeakTime endgameTurnTimeDecay obviousMovesTimeFactor
obviousMovesPolicyEntropyTolerance obviousMovesPolicySurpriseTolerance futileVisitsThreshold humanSLProfile humanSLCpuctExploration
humanSLCpuctPermanent humanSLRootExploreProbWeightless humanSLRootExploreProbWeightful humanSLPlaExploreProbWeightless humanSLPlaExploreProbWeightful
humanSLOppExploreProbWeightless humanSLOppExploreProbWeightful humanSLChosenMoveProp humanSLChosenMoveIgnorePass humanSLChosenMovePiklLambda
`.trim().split(/\s+/));
const gtpKeys = new Set([
  'allowResignation', 'resignThreshold', 'resignConsecTurns', 'resignMinMovesPerBoardArea',
  'resignMinScoreDifference', 'ponderingEnabled', 'genmoveAntiMirror', 'dynamicPlayoutDoublingAdvantageCapPerOppLead',
  'maxTimePondering', 'maxVisitsPondering', 'maxPlayoutsPondering',
]);
const controlled = new Set([
  'numThreads', 'maxTime', 'maxVisits', 'subtreeValueBiasTableNumShards',
  'nodeTableShardsPowerOfTwo', 'humanSLProfile',
]);

export function parseEmbeddedOverrides(text: string): Record<string, string> {
  if (text.length > 8192) throw new Error('KataGo settings exceed 8 KiB.');
  const values: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.split('#')[0]!.trim();
    if (!line) continue;
    const [key, value, extra] = line.split('=').map((s) => s.trim());
    if (!key || (!searchKeys.has(key) && !gtpKeys.has(key)) || controlled.has(key) || extra !== undefined || !value ||
        !/^(?:true|false|auto|B|W|BLACK|WHITE|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)$/i.test(value)) {
      throw new Error(`Unsupported KataGo setting: ${line}`);
    }
    if (Object.hasOwn(values, key)) throw new Error(`Duplicate KataGo setting: ${key}`);
    values[key] = value;
  }
  return values;
}

/** The threads the engine runs: searching one position, or that many at once. */
export const engineThreads = (options: Pick<EmbeddedConfig, 'mode' | 'threads' | 'gpu'>): number =>
  options.mode === 'reference' ? 1 : options.gpu ? GPU_SEARCH_THREADS : Math.max(1, Math.min(8, Math.floor(options.threads) || 1));

/**
 * With the network on the GPU a search thread mostly waits for it, and the
 * positions waiting together are its batch. So there are more threads than
 * cores, whatever the setting for the CPU: twice the largest batch, so that
 * one is waiting whole when the GPU has finished another. Measured against a
 * stand-in GPU, that reached 94% of its full-batch speed, where as many
 * threads as the batch holds reached 62%, and a second network thread, which
 * splits what is waiting, 82% (native/README.md).
 */
export const GPU_SEARCH_THREADS = 32;
export const GPU_MAX_BATCH = 16;
/** Positions searched at once; the threads are divided among them. */
export const GPU_POSITIONS = 8;
/** Threads that wait together choose moves without each other's results. */
const GPU_VISITS_PER_THREAD = 8;

/** Threads for each of `positions` searched together, `visits` deep. */
export const gpuThreadsFor = (visits: number, positions = 1): number =>
  Math.max(1, Math.min(Math.floor(GPU_SEARCH_THREADS / Math.min(positions, GPU_POSITIONS)), Math.ceil(visits / GPU_VISITS_PER_THREAD)));

export function nativeConfigFile(options: EmbeddedConfig, command: NativeCommand): string {
  const reference = options.mode === 'reference';
  const threads = engineThreads(options);
  const overrides = parseEmbeddedOverrides(options.overrides);
  if (command === 'analysis') for (const key of gtpKeys) delete overrides[key];
  const settings: Record<string, string | boolean | number> = {
    logToStderr: true, reportAnalysisWinratesAs: 'BLACK',
    // An analysis query says how many threads it wants (searchOnGpu).
    numSearchThreads: options.gpu && command === 'gtp' ? GPU_MAX_BATCH : threads,
    nnMaxBatchSize: options.gpu ? GPU_MAX_BATCH : threads, nnMutexPoolSizePowerOfTwo: 10,
    ...(options.gpu ? { numEigenThreadsPerModel: 1 } : command === 'analysis' ? { numEigenThreadsPerModel: threads } : {}),
    nodeTableShardsPowerOfTwo: 11, nnCacheSizePowerOfTwo: reference ? -1 : 14,
    nnRandomize: !reference && options.randomize,
    ...(command === 'analysis'
      ? { ...(options.boardSize ? { maxBoardSizeForNNBuffer: options.boardSize } : {}), numAnalysisThreads: options.gpu ? GPU_POSITIONS : threads, preventCleanupPhase: !options.cleanup, ignorePreRootHistory: true }
      // GTP loads the network for this size at startup, and again for another.
      : { ...(options.boardSize ? { defaultBoardSize: options.boardSize } : {}), rules: 'japanese', ponderingEnabled: false, allowResignation: true, logSearchInfo: false, logAllGTPCommunication: false, maxVisits: 500 }),
    ...overrides,
    ...(reference ? { nnForcedSymmetry: 0, rootNumSymmetriesToSample: 1, wideRootNoise: 0,
      rootNoiseEnabled: false, useEvalCache: false, forDeterministicTesting: true } : {}),
  };
  return Object.entries(settings).map(([key, value]) => key + ' = ' + value + '\n').join('');
}
