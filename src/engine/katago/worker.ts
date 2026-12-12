/// <reference lib="webworker" />

// tfjs-core alone; each backend is loaded when it is selected (see
// backendModules.ts). The umbrella '@tensorflow/tfjs' package also bundled
// layers, the graph-model converter, the data API and the WebGL backend --
// none of which the engine touches.
import * as tf from '@tensorflow/tfjs-core';
import { isGameRules } from '../../utils/goRules';

import type { KataGoAnalyzeGroupRequest, KataGoAnalyzeRequest, KataGoWorkerRequest, KataGoWorkerResponse } from './types';
import { looksLikeMarkup, modelResponseError } from './modelResponse';
import { collectAnalysisTransferables } from './analysisTransfer';
import type { GameRules, KataGoBackendPreference, Player, RegionOfInterest } from '../../types';
import { publicUrl } from '../../utils/publicUrl';
import { getWebGpuUnavailableReason } from './webgpuAvailability';
import { getAnimationNow } from '../../utils/animationFrame';
import { parseKataGoModelV8 } from './loadModelV8';
import { KataGoModelV8Tf } from './modelV8';
import { ENGINE_MAX_TIME_MS, ENGINE_MAX_VISITS } from './limits';
import { createAnalyzeAbortCheck } from './analyzeAbort';
import { MctsSearch, ROOT_EVAL_BUDGET_MS, rootSymmetrySamplesForBackend, type OwnershipMode } from './analyzeMcts';
import { nnCacheFor } from './nnCache';
import { JointEvaluator, groupRootViews } from './searchGroup';
import type { EvaluateBatchFn } from './evaluator';
import { NUM_SYMMETRIES } from './symmetry';
import { fillInputsV7FastForPosition } from './positionInputsV7';
import {
  getKataGoWarmupFallbackBackend,
  normalizeKataGoBackendPreference,
  shouldCacheKataGoFallbackForRequest,
} from './backendFallback';
import { BOARD_AREA, BOARD_SIZE, PASS_MOVE, setBoardSize } from './fastBoard';
import { batchLatencyTrackerFor } from './adaptiveBatch';
import {
  evaluateForSelfCheck,
  runBackendSelfCheck,
  selfCheckCacheKey,
  selfCheckPlan,
  type NetOutputs,
  type SelfCheckPlan,
  type SelfCheckReference,
  type SelfCheckRole,
  type SelfCheckStore,
} from './backendSelfCheck';
import { postprocessKataGoV8 } from './evalV8';
import { humanSlMetadataRow } from './humanSlProfile';
import { humanMoveLogLikelihoods } from './humanLikelihood';
import { detectSearchThreadCount } from '../../utils/workerThreads';
import { activateBackend, loadBackendModule, releaseBackend } from './backendModules';
import { maybeGunzip } from './gunzip';

let model: KataGoModelV8Tf | null = null;
let loadedModelName: string | undefined;
let loadedModelUrl: string | null = null;
let humanModel: KataGoModelV8Tf | null = null;
let loadedHumanModelUrl: string | null = null;
let backendPromise: Promise<void> | null = null;
let backendPreference: KataGoBackendPreference | null = null;
let prodModeEnabled = false;
let queue: Promise<void> = Promise.resolve();

let V7_SPATIAL_STRIDE = BOARD_AREA * 22;
const V7_GLOBAL_STRIDE = 19;

let evalSpatialV7 = new Float32Array(V7_SPATIAL_STRIDE);
let evalGlobalV7 = new Float32Array(V7_GLOBAL_STRIDE);

let evalBatchCapacity = 0;
let evalBatchSpatialV7 = new Float32Array(0);
let evalBatchGlobalV7 = new Float32Array(0);
let scratchBoardSize = BOARD_SIZE;
type ParsedKataGoModelV8 = ReturnType<typeof parseKataGoModelV8>;

function regionKey(roi?: RegionOfInterest | null): string | null {
  if (!roi) return null;
  const xMin = Math.max(0, Math.min(BOARD_SIZE - 1, Math.min(roi.xMin, roi.xMax)));
  const xMax = Math.max(0, Math.min(BOARD_SIZE - 1, Math.max(roi.xMin, roi.xMax)));
  const yMin = Math.max(0, Math.min(BOARD_SIZE - 1, Math.min(roi.yMin, roi.yMax)));
  const yMax = Math.max(0, Math.min(BOARD_SIZE - 1, Math.max(roi.yMin, roi.yMax)));
  const isSinglePoint = xMin === xMax && yMin === yMax;
  const isWholeBoard = xMin === 0 && yMin === 0 && xMax === BOARD_SIZE - 1 && yMax === BOARD_SIZE - 1;
  if (isSinglePoint || isWholeBoard) return null;
  return `${xMin},${xMax},${yMin},${yMax}`;
}

function getEvalBatchBuffersV7(batch: number): { spatial: Float32Array; global: Float32Array } {
  if (batch > evalBatchCapacity) {
    evalBatchCapacity = batch;
    evalBatchSpatialV7 = new Float32Array(batch * V7_SPATIAL_STRIDE);
    evalBatchGlobalV7 = new Float32Array(batch * V7_GLOBAL_STRIDE);
  }
  return {
    spatial: evalBatchSpatialV7.subarray(0, batch * V7_SPATIAL_STRIDE),
    global: evalBatchGlobalV7.subarray(0, batch * V7_GLOBAL_STRIDE),
  };
}

/**
 * What a search was built for. A later request goes on with the same search
 * (`isSameSearch`), or re-roots it at the move played (`isChildSearch`), only
 * when these agree.
 */
type SearchKey = {
  positionId: string;
  positionKey: string | null;
  territoryBalance?: number;
  repetitionKey: string;
  modelUrl: string;
  boardSize: number;
  maxChildren: number;
  ownershipMode: OwnershipMode;
  komi: number;
  currentPlayer: 'black' | 'white';
  wideRootNoise: number;
  rootPolicyTemperature: number;
  fillDameBeforePass: boolean;
  playoutDoublingAdvantage: number;
  playoutDoublingAdvantagePla: 'black' | 'white';
  rootSymmetrySamples: number;
  rules: GameRules;
  nnRandomize: boolean;
  conservativePass: boolean;
  roiKey: string | null;
  humanKey: string | null;
  avoidKey: string | null;
  tuningKey?: string;
  ignorePreRootHistory: boolean;
};

let search: MctsSearch | null = null;
let searchKey: SearchKey | null = null;

/**
 * The last search group's searches, by position: the next group re-roots each
 * at its own next position (searchGroup.ts). Kept apart from `search`, so a
 * review's groups and the live analysis between them do not undo each other.
 */
let groupSearches = new Map<string, { search: MctsSearch; key: SearchKey }>();

function dropSearches(): void {
  search = null;
  searchKey = null;
  groupSearches = new Map();
}

/** Everything but the position agrees: what both reuse and re-rooting need. */
function sameSearchSettings(a: SearchKey, b: SearchKey): boolean {
  return (
    a.modelUrl === b.modelUrl &&
    a.maxChildren === b.maxChildren &&
    a.ownershipMode === b.ownershipMode &&
    a.komi === b.komi &&
    a.tuningKey === b.tuningKey &&
    a.wideRootNoise === b.wideRootNoise &&
    a.rootPolicyTemperature === b.rootPolicyTemperature &&
    a.fillDameBeforePass === b.fillDameBeforePass &&
    a.playoutDoublingAdvantage === b.playoutDoublingAdvantage &&
    a.playoutDoublingAdvantagePla === b.playoutDoublingAdvantagePla &&
    a.rootSymmetrySamples === b.rootSymmetrySamples &&
    a.rules === b.rules &&
    a.nnRandomize === b.nnRandomize &&
    a.conservativePass === b.conservativePass &&
    a.roiKey === b.roiKey &&
    a.humanKey === b.humanKey &&
    a.avoidKey === b.avoidKey &&
    a.ignorePreRootHistory === b.ignorePreRootHistory
  );
}

/** The same position under the same settings: the search simply goes on. */
function isSameSearch(previous: SearchKey, next: SearchKey): boolean {
  return (
    previous.positionId === next.positionId &&
    previous.positionKey === next.positionKey &&
    previous.territoryBalance === next.territoryBalance &&
    previous.repetitionKey === next.repetitionKey &&
    previous.boardSize === next.boardSize &&
    previous.currentPlayer === next.currentPlayer &&
    sameSearchSettings(previous, next)
  );
}

/** The next position is one move on from the previous search's root. */
function isChildSearch(
  previous: SearchKey,
  next: SearchKey,
  parent: { parentPositionId?: string; parentPositionKey?: string }
): boolean {
  return (
    typeof parent.parentPositionId === 'string' &&
    previous.positionId === parent.parentPositionId &&
    previous.positionKey === (parent.parentPositionKey ?? null) &&
    sameSearchSettings(previous, next)
  );
}

/** The point of the last move in `moveHistory`, as the search numbers them; null with no moves. */
function lastMoveIndex(moveHistory: readonly { x: number; y: number }[]): number | null {
  const lastMove = moveHistory[moveHistory.length - 1];
  if (!lastMove) return null;
  return lastMove.x >= 0 && lastMove.y >= 0 ? lastMove.y * BOARD_SIZE + lastMove.x : PASS_MOVE;
}

const latestAnalyzeByGroup = new Map<string, number>();
let interactiveToken = 0;
const analyzeMeta = new WeakMap<
  KataGoAnalyzeRequest | KataGoAnalyzeGroupRequest,
  { analysisGroup: 'interactive' | 'background'; interactiveToken: number }
>();

function ensureBoardSizeForWorker(boardSize: number): void {
  if (boardSize === scratchBoardSize) return;
  setBoardSize(boardSize);
  scratchBoardSize = BOARD_SIZE;
  V7_SPATIAL_STRIDE = BOARD_AREA * 22;
  evalSpatialV7 = new Float32Array(V7_SPATIAL_STRIDE);
  evalGlobalV7 = new Float32Array(V7_GLOBAL_STRIDE);
  evalBatchCapacity = 0;
  evalBatchSpatialV7 = new Float32Array(0);
  evalBatchGlobalV7 = new Float32Array(0);
  dropSearches();
}

/**
 * Why the engine is not on the backend it was asked for. A fallback used to
 * be silent: a browser whose WASM threads or WebGPU adapter failed to start
 * showed a small "CPU" chip and analysis that was ten times slower, with no
 * record anywhere of what had gone wrong.
 */
let backendNote: string | null = null;
let postedBackendNote: string | null = null;

function postBackendNote(): void {
  if (!backendNote || backendNote === postedBackendNote) return;
  postedBackendNote = backendNote;
  post({ type: 'katago:notice', level: 'warn', message: backendNote });
}

/** What the search has measured of this network's speed, for the model picker. */
function speedReport(net: object): { evalsPerSecond?: number; boardArea?: number } {
  const evalsPerSecond = batchLatencyTrackerFor(net, BOARD_AREA).bestThroughputPerSecond();
  return evalsPerSecond === null ? {} : { evalsPerSecond, boardArea: BOARD_AREA };
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

let wasmConfigured: Promise<void> | null = null;

/**
 * Loads the WASM backend's code and points it at its binaries, once. Both must
 * happen before the backend first starts: tfjs reads the paths and the thread
 * count when it initialises, and refuses new paths afterwards.
 */
function configureWasmBackend(): Promise<void> {
  wasmConfigured ??= loadBackendModule('wasm').then(({ setThreadsCount, setWasmPaths }) => {
    // Vite serves `public/` at the site root.
    setWasmPaths(publicUrl('tfjs/'));
    // Use a reasonable thread count for XNNPACK when cross-origin isolated (SharedArrayBuffer).
    // Without COOP/COEP headers, browsers disable threads and TFJS will fall back to single-threaded wasm.
    const isCrossOriginIsolated = (globalThis as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
    if (isCrossOriginIsolated) {
      // Cores minus headroom for the UI, held down further on a machine short
      // of memory. See utils/workerThreads for why memory is only trusted
      // below 4GB.
      setThreadsCount(detectSearchThreadCount());
    }
  });
  // A chunk that failed to load (offline, say) gets another try next time.
  wasmConfigured.catch(() => {
    wasmConfigured = null;
  });
  return wasmConfigured;
}

async function startCpuBackend(): Promise<void> {
  if (!(await activateBackend('cpu'))) throw new Error('tf.setBackend(\'cpu\') returned false');
  await tf.ready();
}

async function initWasmBackend(): Promise<void> {
  try {
    await configureWasmBackend();
    // setBackend resolves false, without throwing, when the backend fails to
    // initialise; the old bare await treated that as success.
    if (!(await tf.setBackend('wasm'))) throw new Error('tf.setBackend(\'wasm\') returned false');
    await tf.ready();
    return;
  } catch (err) {
    backendNote = [backendNote, `WASM backend failed (${describeError(err)}); using the CPU backend`]
      .filter(Boolean)
      .join('. ');
  }

  await startCpuBackend();
}

/**
 * A GPU device can be lost at any time -- a driver reset, the tab backgrounded
 * on a phone, another tab exhausting GPU memory. TF.js does not notice: every
 * later forward pass fails or, worse, reads back zeros, and nothing in this
 * worker recovers it, because removing the dead backend also removes the
 * factory that would build a new one. Report it as fatal so the client can
 * replace the whole worker, which starts a fresh device on its next request.
 */
function watchWebGpuDeviceLoss(): void {
  const device = (tf.backend() as unknown as { device?: { lost?: Promise<{ reason?: string; message?: string }> } }).device;
  const lost = device?.lost;
  if (!lost || typeof lost.then !== 'function') return;
  void lost.then((info) => {
    // 'destroyed' is our own teardown, not a failure.
    if (info?.reason === 'destroyed') return;
    model = null;
    humanModel = null;
    dropSearches();
    backendPromise = null;
    backendPreference = null;
    post({ type: 'katago:fatal', message: `WebGPU device lost${info?.message ? ` (${info.message})` : ''}; restarting the engine.` });
  });
}

async function initBackend(preferredBackend: KataGoBackendPreference): Promise<void> {
  if (preferredBackend === 'cpu') {
    await startCpuBackend();
    return;
  }

  if (preferredBackend === 'webgpu') {
    const unavailable = await getWebGpuUnavailableReason((globalThis.navigator as { gpu?: object } | undefined)?.gpu);
    if (unavailable) {
      backendNote = `WebGPU unavailable (${unavailable}); trying WASM`;
      await initWasmBackend();
      return;
    }
    try {
      if (!(await activateBackend('webgpu'))) throw new Error('tf.setBackend(\'webgpu\') returned false');
      await tf.ready();
      watchWebGpuDeviceLoss();
      return;
    } catch (err) {
      // Fall back to WASM/CPU if WebGPU isn't available or fails to initialize.
      backendNote = `WebGPU backend failed (${describeError(err)}); trying WASM`;
    }
  }

  await initWasmBackend();
}


async function ensureBackend(backend?: KataGoBackendPreference): Promise<void> {
  const preferredBackend = normalizeKataGoBackendPreference(backend);
  if (backendPromise && backendPreference === preferredBackend) {
    await backendPromise;
    return;
  }

  model?.dispose();
  model = null;
  loadedModelName = undefined;
  loadedModelUrl = null;
  // The human net's weights live on the old backend too. Left in place it
  // kept that backend's memory alive and answered from a backend no longer
  // selected.
  humanModel?.dispose();
  humanModel = null;
  loadedHumanModelUrl = null;
  checkedShapes.main.clear();
  checkedShapes.human.clear();
  dropSearches();

  backendPreference = preferredBackend;
  backendPromise = initBackend(preferredBackend)
      .then(() => {
        if (!prodModeEnabled) {
          tf.enableProdMode();
          prodModeEnabled = true;
        }
      })
      .catch((err) => {
        backendPromise = null;
        backendPreference = null;
        throw err;
      });
  await backendPromise;
}

/**
 * What a request needs the GPU checked for: the board it is for (null when
 * unknown) and the largest batch its search sends. See backendSelfCheck.ts.
 */
interface CheckNeed {
  boardSize: number | null;
  maxBatch: number;
}

/** The largest batch a search sends; the analyze handler clamps the same way. */
function searchBatchLimit(requested: number | undefined, backend: string): number {
  // `??` catches a missing batch size but not a broken one; NaN is a number.
  const raw = Number.isFinite(requested) ? requested! : backend === 'webgpu' ? 16 : 4;
  return Math.max(1, Math.min(raw, 64));
}

/** The last search's largest batch, for requests that run no search of their own. */
let lastSearchBatchLimit = searchBatchLimit(undefined, 'webgpu');

/** The Playing Level card asks the human net for ten ranks at once (humanLikelihood.ts). */
const HUMAN_CHECK_MAX_BATCH = 10;

function checkNeed(boardSize: number | null, maxBatch = lastSearchBatchLimit): CheckNeed {
  return { boardSize, maxBatch };
}

/** Shapes each loaded network has passed on WebGPU in this worker. */
const checkedShapes: Record<SelfCheckRole, Set<string>> = { main: new Set(), human: new Set() };

function shapeKey(need: CheckNeed): string {
  const plan = selfCheckPlan({ ...need, reference: 'wasm' });
  return `${plan.size}|${plan.batches.join(',')}`;
}

function needsCheck(role: SelfCheckRole, need: CheckNeed): boolean {
  return tf.getBackend() === 'webgpu' && !checkedShapes[role].has(shapeKey(need));
}

/** One forward pass at the board size about to be used, so failures show here. */
async function warmupModel(candidate: KataGoModelV8Tf, need: CheckNeed): Promise<void> {
  const size = selfCheckPlan({ ...need, reference: 'wasm' }).size;
  await evaluateForSelfCheck(candidate, { size, batch: 1 });
}

/**
 * Where a GPU's verdict is kept. The service worker deletes `web-katrain-*`
 * caches it does not own when an update activates, and the key carries the
 * build too, so every release of the app checks each GPU once more -- the
 * engine code it checks may have changed.
 */
const BACKEND_CHECK_CACHE = 'web-katrain-engine-checks';
const APP_BUILD = `${__APP_VERSION__}+${__APP_COMMIT__}`;

/** The adapter tfjs asked for: it requests high-performance, so do the same. */
async function gpuAdapterKey(): Promise<string> {
  try {
    const gpu = (navigator as unknown as {
      gpu?: { requestAdapter(options?: { powerPreference?: string }): Promise<{ info?: Record<string, unknown> } | null> };
    }).gpu;
    const info = (await gpu?.requestAdapter({ powerPreference: 'high-performance' }))?.info;
    if (!info) return 'unknown';
    return ['vendor', 'architecture', 'device', 'description'].map((k) => String(info[k] ?? '')).join('/');
  } catch {
    return 'unknown';
  }
}

function backendCheckRequest(key: string): Request {
  return new Request(new URL(`__engine-check/${encodeURIComponent(key)}`, self.location.href).href);
}

/** Verdicts in the Cache API; private mode or a full quota just means checking again. */
const backendCheckStore: SelfCheckStore = {
  async get(key) {
    if (typeof caches === 'undefined') return null;
    const response = await (await caches.open(BACKEND_CHECK_CACHE)).match(backendCheckRequest(key));
    return response ? response.text() : null;
  },
  async put(key, value) {
    if (typeof caches === 'undefined') return;
    await (await caches.open(BACKEND_CHECK_CACHE)).put(backendCheckRequest(key), new Response(value));
  },
};

/**
 * Which backend can be the self-check's reference: WASM, or the CPU where WASM
 * cannot start. Leaves `active` selected.
 */
async function startReferenceBackend(active: string): Promise<SelfCheckReference> {
  let reference: SelfCheckReference = 'cpu';
  try {
    await configureWasmBackend();
    if (await tf.setBackend('wasm')) reference = 'wasm';
  } catch {
    // The CPU, then, on a smaller board.
  }
  await tf.setBackend(active);
  return reference;
}

/** The check positions through a copy of the network built on the reference backend. */
async function evaluateOnReference(parsed: ParsedKataGoModelV8, plan: SelfCheckPlan): Promise<NetOutputs> {
  const active = tf.getBackend();
  const started = plan.reference === 'wasm' ? await tf.setBackend('wasm') : await activateBackend('cpu');
  try {
    if (!started) throw new Error(`the ${plan.reference} backend for the self-check did not start`);
    const reference = new KataGoModelV8Tf(parsed);
    try {
      return await evaluateForSelfCheck(reference, { size: plan.size, batch: plan.distinct, distinct: plan.distinct });
    } finally {
      reference.dispose();
    }
  } finally {
    await tf.setBackend(active);
    // WASM never hands back memory it grew into: drop the instance that held
    // the reference weights. A later fallback starts a fresh one.
    if (plan.reference === 'wasm') releaseBackend('wasm');
  }
}

/**
 * Compares a WebGPU network with the same network on WASM (see
 * backendSelfCheck.ts) at the shapes `need` asks for, and throws on a mismatch
 * so the caller falls back to WASM exactly as it does when warm-up fails. Both
 * verdicts are remembered per build, GPU, network and shape: a pass skips the
 * comparison next time, and a failure skips building the network on WebGPU at
 * all. `candidate` is only built when a comparison has to run.
 */
async function verifyBackend(args: {
  role: SelfCheckRole;
  modelName: string;
  candidate: () => Promise<KataGoModelV8Tf>;
  parsed: () => Promise<ParsedKataGoModelV8>;
  need: CheckNeed;
}): Promise<void> {
  const active = tf.getBackend();
  if (active !== 'webgpu') return;
  const shape = shapeKey(args.need);
  if (checkedShapes[args.role].has(shape)) return;
  const gpu = await gpuAdapterKey();
  const outcome = await runBackendSelfCheck({
    boardSize: args.need.boardSize,
    maxBatch: args.need.maxBatch,
    store: backendCheckStore,
    keyFor: (plan) => selfCheckCacheKey({ appVersion: APP_BUILD, gpu, modelName: args.modelName, role: args.role, plan }),
    startReference: () => startReferenceBackend(active),
    evaluateCandidate: async (plan, batch) =>
      evaluateForSelfCheck(await args.candidate(), { size: plan.size, batch, distinct: plan.distinct }),
    evaluateReference: async (plan) => evaluateOnReference(await args.parsed(), plan),
  });
  const { plan } = outcome;
  post({
    type: 'katago:backend_check',
    backend: active,
    modelName: args.modelName,
    network: args.role,
    passed: outcome.passed,
    cached: outcome.cached,
    size: plan.size,
    batches: plan.batches,
    reference: plan.reference,
    ...(outcome.report ? { report: outcome.report } : {}),
    ...(outcome.failure ? { failure: outcome.failure } : {}),
  });
  if (!outcome.passed) {
    const against = plan.reference === 'wasm' ? 'WASM' : 'the CPU';
    const remembered = outcome.cached ? ' (remembered from an earlier check)' : '';
    throw new Error(`WebGPU gave different results from ${against} on a test position${remembered}: ${outcome.failure}`);
  }
  checkedShapes[args.role].add(shape);
}

/**
 * Builds `parsed` on the active backend, warmed up, and on WebGPU checked at
 * the shapes `need` asks for. A failure stored by an earlier check throws
 * before the network is built.
 */
async function createWarmedModel(parsed: ParsedKataGoModelV8, role: SelfCheckRole, need: CheckNeed): Promise<KataGoModelV8Tf> {
  let candidate: KataGoModelV8Tf | null = null;
  const build = async (): Promise<KataGoModelV8Tf> => {
    if (!candidate) {
      candidate = new KataGoModelV8Tf(parsed);
      await warmupModel(candidate, need);
    }
    return candidate;
  };
  try {
    await verifyBackend({ role, modelName: parsed.modelName, candidate: build, parsed: async () => parsed, need });
    return await build();
  } catch (err) {
    (candidate as KataGoModelV8Tf | null)?.dispose();
    throw err;
  }
}

function installModel(nextModel: KataGoModelV8Tf, parsed: ParsedKataGoModelV8, modelUrl: string): void {
  model?.dispose();
  model = nextModel;
  loadedModelName = parsed.modelName;
  loadedModelUrl = modelUrl;
  dropSearches();
}

async function switchToFallbackBackendForRequest(
  requestedBackend: KataGoBackendPreference,
  fallbackBackend: KataGoBackendPreference
): Promise<void> {
  backendPromise = null;
  backendPreference = null;
  await ensureBackend(fallbackBackend);
  if (shouldCacheKataGoFallbackForRequest({ requestedBackend, fallbackBackend: tf.getBackend() })) {
    backendPreference = requestedBackend;
  }
}

async function fetchParsedModel(modelUrl: string, what: 'model' | 'human model'): Promise<ParsedKataGoModelV8> {
  const res = await fetch(modelUrl);
  if (!res.ok) throw new Error(`Failed to fetch ${what}: ${res.status} ${res.statusText}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (looksLikeMarkup(buf)) throw modelResponseError(modelUrl);
  return parseKataGoModelV8(await maybeGunzip(buf));
}

/**
 * The analysis network for `modelUrl` on the requested backend, checked on
 * WebGPU at the shapes `need` asks for. A board size or batch not yet checked
 * runs the check for the loaded network, fetching its weights again for the
 * reference only when no verdict is stored.
 */
async function ensureModel(modelUrl: string, backend?: KataGoBackendPreference, need: CheckNeed = checkNeed(null)): Promise<void> {
  const requestedBackend = normalizeKataGoBackendPreference(backend);
  if (!backendPromise || backendPreference !== requestedBackend) backendNote = null;
  await ensureBackend(requestedBackend);
  if (model && loadedModelUrl === modelUrl && !needsCheck('main', need)) return;

  let parsed: ParsedKataGoModelV8 | null = null;
  // A failed download says nothing about the backend: it must not move the
  // engine off WebGPU.
  let fetchError: unknown = null;
  const loadParsed = async (): Promise<ParsedKataGoModelV8> => {
    try {
      return (parsed ??= await fetchParsedModel(modelUrl, 'model'));
    } catch (err) {
      throw (fetchError = err);
    }
  };
  if (!model || loadedModelUrl !== modelUrl) await loadParsed();
  const attemptedFallbacks = new Set<KataGoBackendPreference>();
  while (true) {
    try {
      if (model && loadedModelUrl === modelUrl) {
        const current = model;
        await verifyBackend({ role: 'main', modelName: current.modelName, candidate: async () => current, parsed: loadParsed, need });
      } else {
        const next = await loadParsed();
        checkedShapes.main.clear();
        installModel(await createWarmedModel(next, 'main', need), next, modelUrl);
      }
      postBackendNote();
      return;
    } catch (err) {
      if (err === fetchError) throw err;
      const fallbackBackend = getKataGoWarmupFallbackBackend({
        requestedBackend,
        activeBackend: tf.getBackend(),
        stage: 'warmup',
      });
      if (!fallbackBackend || attemptedFallbacks.has(fallbackBackend)) {
        throw err;
      }

      attemptedFallbacks.add(fallbackBackend);
      backendNote = [
        backendNote,
        `Model warm-up failed on ${tf.getBackend()} (${describeError(err)}); switching to ${fallbackBackend}`,
      ]
        .filter(Boolean)
        .join('. ');
      await switchToFallbackBackendForRequest(requestedBackend, fallbackBackend);
    }
  }
}

/**
 * Loads KataGo's human SL net, which is a second network used only to predict how a
 * human of a given rank would move. It is kept separate from the main model: the
 * analysis itself always comes from the strong net.
 *
 * On WebGPU it is warmed up and checked like the main network. A GPU that
 * computes it wrongly moves the whole engine to WASM, as a failing main
 * network does: the two nets share their architecture, and TF.js runs one
 * backend at a time.
 */
async function ensureHumanModel(
  modelUrl: string,
  main: { modelUrl: string; backend?: KataGoBackendPreference },
  mainNeed: CheckNeed,
): Promise<KataGoModelV8Tf> {
  const need = checkNeed(mainNeed.boardSize, HUMAN_CHECK_MAX_BATCH);
  if (humanModel && loadedHumanModelUrl === modelUrl && !needsCheck('human', need)) return humanModel;

  let parsed: ParsedKataGoModelV8 | null = null;
  let fetchError: unknown = null;
  const loadParsed = async (): Promise<ParsedKataGoModelV8> => {
    if (parsed) return parsed;
    const next = await fetchParsedModel(modelUrl, 'human model').catch((err: unknown) => {
      throw (fetchError = err);
    });
    if (next.metaEncoderVersion !== 1) {
      throw new Error('That model is not a human SL net (it has no metadata encoder)');
    }
    return (parsed = next);
  };
  if (!humanModel || loadedHumanModelUrl !== modelUrl) await loadParsed();

  const settle = async (): Promise<KataGoModelV8Tf> => {
    if (humanModel && loadedHumanModelUrl === modelUrl) {
      const current = humanModel;
      await verifyBackend({ role: 'human', modelName: current.modelName, candidate: async () => current, parsed: loadParsed, need });
      return current;
    }
    const nextParsed = await loadParsed();
    checkedShapes.human.clear();
    const next = await createWarmedModel(nextParsed, 'human', need);
    // Replacing the reference without disposing it leaked the previous net's
    // weights -- about 100 MB of GPU memory for b18 -- on every URL change.
    humanModel?.dispose();
    humanModel = next;
    loadedHumanModelUrl = modelUrl;
    return next;
  };

  try {
    return await settle();
  } catch (err) {
    if (tf.getBackend() !== 'webgpu' || err === fetchError) throw err;
    const requestedBackend = normalizeKataGoBackendPreference(main.backend);
    backendNote = [backendNote, `Human model warm-up failed on webgpu (${describeError(err)}); switching to wasm`]
      .filter(Boolean)
      .join('. ');
    await switchToFallbackBackendForRequest(requestedBackend, 'wasm');
    // The switch dropped both networks; bring the analysis net back first.
    await ensureModel(main.modelUrl, requestedBackend, mainNeed);
    return await settle();
  }
}

/** Softmax over the board points of a logit array, ignoring the pass at the end. */
function softmaxOverBoard(logits: Float32Array): Float32Array {
  const out = new Float32Array(BOARD_AREA);
  let max = -Infinity;
  for (let p = 0; p < BOARD_AREA; p++) if (logits[p]! > max) max = logits[p]!;
  let sum = 0;
  for (let p = 0; p < BOARD_AREA; p++) {
    const v = Math.exp(logits[p]! - max);
    out[p] = v;
    sum += v;
  }
  if (sum > 0) for (let p = 0; p < BOARD_AREA; p++) out[p]! /= sum;
  return out;
}

/** Raw human-net policy logits for one position, including the pass at the end. */
async function computeHumanPolicyLogits(args: {
  net: KataGoModelV8Tf;
  profile: string;
  board: KataGoAnalyzeRequest['board'];
  previousBoard?: KataGoAnalyzeRequest['previousBoard'];
  previousPreviousBoard?: KataGoAnalyzeRequest['previousPreviousBoard'];
  currentPlayer: KataGoAnalyzeRequest['currentPlayer'];
  moveHistory: KataGoAnalyzeRequest['moveHistory'];
  territoryBalance?: number;
  repetitionHistory?: readonly string[];
  komi: number;
  rules: GameRules;
  conservativePass: boolean;
}): Promise<Float32Array> {
  const { net } = args;
  const metaRow = humanSlMetadataRow({
    profile: args.profile,
    nextPlayer: args.currentPlayer,
    boardArea: BOARD_AREA,
  });
  if (!metaRow) throw new Error(`Unknown human profile "${args.profile}"`);

  fillInputsV7FastForPosition({
    board: args.board,
    previousBoard: args.previousBoard,
    previousPreviousBoard: args.previousPreviousBoard,
    currentPlayer: args.currentPlayer,
    moveHistory: args.moveHistory,
    territoryBalance: args.territoryBalance,
    repetitionHistory: args.repetitionHistory,
    komi: args.komi,
    rules: args.rules,
    conservativePassAndIsRoot: args.conservativePass,
    outSpatial: evalSpatialV7,
    outGlobal: evalGlobalV7,
  });

  const spatial = tf.tensor4d(evalSpatialV7, [1, BOARD_SIZE, BOARD_SIZE, 22]);
  const global = tf.tensor2d(evalGlobalV7, [1, 19]);
  const meta = tf.tensor2d(metaRow, [1, metaRow.length]);
  let out: ReturnType<KataGoModelV8Tf['forwardPolicyValue']> | null = null;
  try {
    out = net.forwardPolicyValue(spatial, global, meta);
    const [policyArr, passArr] = await Promise.all([out.policy.data(), out.policyPass.data()]);
    const channels = net.policyOutChannels;
    const logits = new Float32Array(BOARD_AREA + 1);
    for (let p = 0; p < BOARD_AREA; p++) logits[p] = (policyArr as Float32Array)[p * channels]!;
    logits[BOARD_AREA] = (passArr as Float32Array)[0]!;
    return logits;
  } finally {
    spatial.dispose();
    global.dispose();
    meta.dispose();
    out?.policy.dispose();
    out?.policyPass.dispose();
    out?.value.dispose();
    out?.scoreValue.dispose();
  }
}

/**
 * Turns raw human logits into a probability per legal move, using the search's own
 * policy array to say which moves are legal (illegal stays -1, as there).
 */
function humanPolicyFromLogits(logits: Float32Array, legality: ArrayLike<number>): Float32Array {
  const out = new Float32Array(BOARD_AREA + 1);
  let max = -Infinity;
  for (let p = 0; p <= BOARD_AREA; p++) {
    if (legality[p]! < 0) continue;
    if (logits[p]! > max) max = logits[p]!;
  }
  if (!Number.isFinite(max)) {
    out.fill(-1);
    return out;
  }
  let sum = 0;
  for (let p = 0; p <= BOARD_AREA; p++) {
    if (legality[p]! < 0) {
      out[p] = -1;
      continue;
    }
    const v = Math.exp(logits[p]! - max);
    out[p] = v;
    sum += v;
  }
  if (sum > 0) {
    for (let p = 0; p <= BOARD_AREA; p++) {
      if (out[p]! >= 0) out[p]! /= sum;
    }
  }
  return out;
}

function post(msg: KataGoWorkerResponse, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) self.postMessage(msg, transfer);
  else self.postMessage(msg);
}

async function handleMessage(msg: KataGoWorkerRequest): Promise<void> {
  if (msg.type === 'katago:init') {
    await ensureModel(msg.modelUrl, msg.backend);
    post({
      type: 'katago:init_result',
      ok: true,
      backend: tf.getBackend(),
      modelName: loadedModelName,
    });
    return;
  }

  if (msg.type === 'katago:eval') {
    await ensureModel(msg.modelUrl, msg.backend, checkNeed(msg.board.length));
    if (!model) throw new Error('Model not loaded');
    ensureBoardSizeForWorker(msg.board.length);
    const boardSize = BOARD_SIZE;

    const conservativePass = msg.conservativePass !== false;
    const rules: GameRules = isGameRules(msg.rules) ? msg.rules : 'japanese';

    fillInputsV7FastForPosition({
      maxHistory: 0,
      board: msg.board,
      previousBoard: msg.previousBoard,
      previousPreviousBoard: msg.previousPreviousBoard,
      currentPlayer: msg.currentPlayer,
      moveHistory: msg.moveHistory,
      territoryBalance: msg.territoryBalance,
      repetitionHistory: msg.repetitionHistory,
      komi: msg.komi,
      rules,
      conservativePassAndIsRoot: conservativePass,
      outSpatial: evalSpatialV7,
      outGlobal: evalGlobalV7,
    });

    const spatial = tf.tensor4d(evalSpatialV7, [1, boardSize, boardSize, 22]);
    const global = tf.tensor2d(evalGlobalV7, [1, 19]);
    let out: ReturnType<KataGoModelV8Tf['forwardValueOnly']> | null = null;
    let valueLogitsArr: Float32Array;
    let scoreValueArr: Float32Array;
    try {
      out = model.forwardValueOnly(spatial, global);
      [valueLogitsArr, scoreValueArr] = (await Promise.all([out.value.data(), out.scoreValue.data()])) as [Float32Array, Float32Array];
    } finally {
      // A throwing forward pass or read-back used to strand every tensor here.
      spatial.dispose();
      global.dispose();
      out?.value.dispose();
      out?.scoreValue.dispose();
    }

    const evaled = postprocessKataGoV8({
      rules,
      nextPlayer: msg.currentPlayer,
      valueLogits: valueLogitsArr,
      scoreValue: scoreValueArr,
      postProcessParams: model.postProcessParams,
      modelVersion: model.modelVersion,
    });

    post({
      type: 'katago:eval_result',
      id: msg.id,
      ok: true,
      backend: tf.getBackend(),
      modelName: loadedModelName,
      eval: {
        rootWinRate: evaled.blackWinProb + 0.5 * evaled.blackNoResultProb,
        rootScoreLead: evaled.blackScoreLead,
        rootScoreSelfplay: evaled.blackScoreMean,
        rootScoreStdev: evaled.blackScoreStdev,
      },
    });
    return;
  }

  if (msg.type === 'katago:eval_batch') {
    await ensureModel(msg.modelUrl, msg.backend, checkNeed(msg.positions[0]?.board.length ?? null));
    if (!model) throw new Error('Model not loaded');

    const conservativePass = msg.conservativePass !== false;
    const rules: GameRules = isGameRules(msg.rules) ? msg.rules : 'japanese';

    const batch = msg.positions.length;
    if (batch <= 0) {
      post({
        type: 'katago:eval_batch_result',
        id: msg.id,
        ok: true,
        backend: tf.getBackend(),
        modelName: loadedModelName,
        evals: [],
      });
      return;
    }

    const boardSize = msg.positions[0] ? msg.positions[0].board.length : BOARD_SIZE;
    ensureBoardSizeForWorker(boardSize);
    const size = BOARD_SIZE;

    const { spatial: spatialBatch, global: globalBatch } = getEvalBatchBuffersV7(batch);

    for (let i = 0; i < batch; i++) {
      const pos = msg.positions[i]!;
      fillInputsV7FastForPosition({
        maxHistory: 0,
        board: pos.board,
        previousBoard: pos.previousBoard,
        previousPreviousBoard: pos.previousPreviousBoard,
        currentPlayer: pos.currentPlayer,
        moveHistory: pos.moveHistory,
        territoryBalance: pos.territoryBalance,
        repetitionHistory: pos.repetitionHistory,
        komi: pos.komi,
        rules,
        conservativePassAndIsRoot: conservativePass,
        outSpatial: spatialBatch.subarray(i * V7_SPATIAL_STRIDE, (i + 1) * V7_SPATIAL_STRIDE),
        outGlobal: globalBatch.subarray(i * V7_GLOBAL_STRIDE, (i + 1) * V7_GLOBAL_STRIDE),
      });
    }

    const spatial = tf.tensor4d(spatialBatch, [batch, size, size, 22]);
    const global = tf.tensor2d(globalBatch, [batch, 19]);
    let out: ReturnType<KataGoModelV8Tf['forwardValueOnly']> | null = null;
    let valueLogitsArr: Float32Array;
    let scoreValueArr: Float32Array;
    try {
      out = model.forwardValueOnly(spatial, global);
      [valueLogitsArr, scoreValueArr] = (await Promise.all([out.value.data(), out.scoreValue.data()])) as [Float32Array, Float32Array];
    } finally {
      spatial.dispose();
      global.dispose();
      out?.value.dispose();
      out?.scoreValue.dispose();
    }

    const scoreChannels = model.scoreValueChannels;
    const evals = new Array(batch);
    for (let i = 0; i < batch; i++) {
      const evaled = postprocessKataGoV8({
        rules,
        nextPlayer: msg.positions[i]!.currentPlayer,
        valueLogits: valueLogitsArr.subarray(i * 3, i * 3 + 3),
        scoreValue: scoreValueArr.subarray(i * scoreChannels, i * scoreChannels + scoreChannels),
        postProcessParams: model.postProcessParams,
        modelVersion: model.modelVersion,
      });
      evals[i] = {
        rootWinRate: evaled.blackWinProb + 0.5 * evaled.blackNoResultProb,
        rootScoreLead: evaled.blackScoreLead,
        rootScoreSelfplay: evaled.blackScoreMean,
        rootScoreStdev: evaled.blackScoreStdev,
      };
    }

    post({
      type: 'katago:eval_batch_result',
      id: msg.id,
      ok: true,
      backend: tf.getBackend(),
      modelName: loadedModelName,
      evals,
    });
    return;
  }

  if (msg.type === 'katago:human_likelihood') {
    const need = checkNeed(msg.positions[0]?.board.length ?? null);
    await ensureModel(msg.modelUrl, msg.backend, need);
    const net = await ensureHumanModel(msg.humanModelUrl, { modelUrl: msg.modelUrl, backend: msg.backend }, need);
    if (msg.positions[0]) ensureBoardSizeForWorker(msg.positions[0].board.length);
    const logLikelihoods = await humanMoveLogLikelihoods(net, {
      positions: msg.positions,
      profiles: msg.profiles,
      rules: isGameRules(msg.rules) ? msg.rules : 'japanese',
      conservativePass: msg.conservativePass !== false,
    });
    post({ type: 'katago:human_likelihood_result', id: msg.id, ok: true, logLikelihoods });
    return;
  }

  if (msg.type === 'katago:analyze_group') {
    await handleAnalyzeGroup(msg);
    return;
  }

  if (msg.type === 'katago:analyze') {
    const meta = analyzeMeta.get(msg);
    const analysisGroup = meta?.analysisGroup ?? msg.analysisGroup ?? 'background';
    const interactiveTokenAtEnqueue = meta?.interactiveToken ?? interactiveToken;
    const shouldAbort = createAnalyzeAbortCheck({
      analysisGroup,
      requestId: msg.id,
      interactiveTokenAtEnqueue,
      latestIdForGroup: () => latestAnalyzeByGroup.get(analysisGroup),
      currentInteractiveToken: () => interactiveToken,
    });
    const postCanceled = () =>
      post({
        type: 'katago:analyze_result',
        id: msg.id,
        ok: false,
        canceled: true,
        error: 'canceled',
      });

    if (shouldAbort()) {
      postCanceled();
      return;
    }

    // WebGPU is checked at this board size and at the largest batch this search
    // sends (only WebGPU is checked, so its default batch is the one to use).
    lastSearchBatchLimit = searchBatchLimit(msg.batchSize, 'webgpu');
    const need = checkNeed(msg.board.length);
    await ensureModel(msg.modelUrl, msg.backend, need);
    // The human net loads before anything reads the backend: a GPU that fails
    // its check moves the whole engine to WASM.
    let humanNet: KataGoModelV8Tf | null = null;
    let humanPolicyError: string | undefined;
    if (msg.humanModelUrl && msg.humanSlProfile) {
      try {
        humanNet = await ensureHumanModel(msg.humanModelUrl, { modelUrl: msg.modelUrl, backend: msg.backend }, need);
      } catch (err) {
        // A missing or broken human net must not take the real analysis down with it.
        humanPolicyError = err instanceof Error ? err.message : String(err);
      }
    }
    if (!model) throw new Error('Model not loaded');
    if (shouldAbort()) {
      postCanceled();
      return;
    }

    ensureBoardSizeForWorker(msg.board.length);
    const boardSize = BOARD_SIZE;

    // One visit is the root's own evaluation: what a policy bot asks for
    // (utils/aiMoveBudget). Analysis callers clamp to their own minimum.
    const maxVisits = Math.max(1, Math.min(msg.visits ?? 256, ENGINE_MAX_VISITS));
    const maxTimeMs = Math.max(25, Math.min(msg.maxTimeMs ?? 800, ENGINE_MAX_TIME_MS));
    const batchSize = searchBatchLimit(msg.batchSize, tf.getBackend());
    const maxChildren = Math.max(4, Math.min(msg.maxChildren ?? 64, BOARD_AREA));
    const topK = Math.max(1, Math.min(msg.topK ?? 10, 50));
    const includeMovesOwnership = msg.includeMovesOwnership === true;
    const requestedOwnershipMode: OwnershipMode = msg.ownershipMode ?? 'root';
    const ownershipMode: OwnershipMode = includeMovesOwnership ? 'tree' : requestedOwnershipMode;
    const analysisPvLen = Math.max(0, Math.min(msg.analysisPvLen ?? 15, 60));
    const wideRootNoise = Math.max(0, Math.min(msg.wideRootNoise ?? 0.04, 5));
    const rootPolicyTemperature = Math.max(0.01, Math.min(msg.rootPolicyTemperature ?? 1, 100));
    const fillDameBeforePass = msg.fillDameBeforePass !== false;
    // KataGo clamps playoutDoublingAdvantage to +/-3 in its own configs.
    const playoutDoublingAdvantage = Math.max(-3, Math.min(msg.playoutDoublingAdvantage ?? 0, 3));
    const playoutDoublingAdvantagePla = msg.playoutDoublingAdvantagePla === 'white' ? 'white' : 'black';
    const rules: GameRules = isGameRules(msg.rules) ? msg.rules : 'japanese';
    const nnRandomize = msg.nnRandomize !== false;
    const rootSymmetrySamples = msg.tuning?.rootNumSymmetriesToSample ?? rootSymmetrySamplesForBackend(tf.getBackend());
    const conservativePass = msg.conservativePass !== false;
    // KataGo's analysis default; AI moves turn it off, as genmove does.
    const ignorePreRootHistory = msg.ignorePreRootHistory !== false;
    const roiKey = regionKey(msg.regionOfInterest);
    const reportEveryMsRaw = msg.reportDuringSearchEveryMs;
    const reportEveryMs =
      typeof reportEveryMsRaw === 'number' && Number.isFinite(reportEveryMsRaw)
        ? Math.max(0, reportEveryMsRaw)
        : 0;
    const shouldReport = reportEveryMs > 0;
    const cloneBuffers = msg.reuseTree === true || shouldReport;
    const humanSlRootExploreProb = Math.max(0, Math.min(1, msg.humanSlRootExploreProb ?? 0));
    const humanKey =
      msg.humanModelUrl && msg.humanSlProfile
        ? `${msg.humanSlProfile}@${msg.humanModelUrl}#${humanSlRootExploreProb}`
        : null;

    // KataGo avoidMoveUntilByLoc: how deep into the search each move stays off
    // limits for each player, which is how an analysis answers "and if that move
    // were not available?". An untilDepth of 1 bans it at the root alone.
    const avoidParts: string[] = [];
    let avoidMoveUntilBlack: Int32Array | null = null;
    let avoidMoveUntilWhite: Int32Array | null = null;
    const avoidArrayFor = (player: Player): Int32Array => {
      if (player === 'black') return (avoidMoveUntilBlack ??= new Int32Array(BOARD_AREA + 1));
      return (avoidMoveUntilWhite ??= new Int32Array(BOARD_AREA + 1));
    };
    const moveIndexOf = (move: { x: number; y: number }): number => {
      if (move.x < 0 || move.y < 0) return BOARD_AREA;
      if (move.x >= BOARD_SIZE || move.y >= BOARD_SIZE) return -1;
      return move.y * BOARD_SIZE + move.x;
    };
    for (const move of msg.avoidMoves ?? []) {
      const idx = moveIndexOf(move);
      if (idx < 0) continue;
      const untilDepth = Math.max(1, Math.min(Math.floor(move.untilDepth ?? 1), 1000));
      const player: Player = move.player ?? msg.currentPlayer;
      avoidArrayFor(player)[idx] = untilDepth;
      avoidParts.push(`a${player[0]}${idx}:${untilDepth}`);
    }
    // allowMoves is the complement: everything else is off limits for that player.
    for (const allow of msg.allowMoves ?? []) {
      const player: Player = allow.player ?? msg.currentPlayer;
      const untilDepth = Math.max(1, Math.min(Math.floor(allow.untilDepth ?? 1), 1000));
      const allowed = new Set<number>();
      for (const move of allow.moves) {
        const idx = moveIndexOf(move);
        if (idx >= 0) allowed.add(idx);
      }
      if (allowed.size === 0) continue;
      const array = avoidArrayFor(player);
      for (let p = 0; p <= BOARD_AREA; p++) {
        if (!allowed.has(p)) array[p] = untilDepth;
      }
      avoidParts.push(`l${player[0]}${[...allowed].sort((x, y) => x - y).join(',')}:${untilDepth}`);
    }
    const avoidKey = avoidParts.length > 0 ? avoidParts.sort().join(' ') : null;

    // The human policy is about the position, not the search, so it is computed up
    // front: its favourite moves are added to the root so the report says what they
    // are worth, and the same numbers are reported alongside the analysis.
    let humanLogits: Float32Array | null = null;
    if (humanNet && msg.humanSlProfile) {
      try {
        humanLogits = await computeHumanPolicyLogits({
          net: humanNet,
          profile: msg.humanSlProfile,
          board: msg.board,
          previousBoard: msg.previousBoard,
          previousPreviousBoard: msg.previousPreviousBoard,
          currentPlayer: msg.currentPlayer,
          moveHistory: msg.moveHistory,
          territoryBalance: msg.territoryBalance,
          repetitionHistory: msg.repetitionHistory,
          komi: msg.komi,
          rules,
          conservativePass,
        });
      } catch (err) {
        // A missing or broken human net must not take the real analysis down with it.
        humanPolicyError = err instanceof Error ? err.message : String(err);
      }
    }
    const humanMovePriors = humanLogits ? softmaxOverBoard(humanLogits) : null;

    const repetitionKey = [...new Set(msg.repetitionHistory ?? [])].sort().join(';');
    const nextKey: SearchKey | null =
      typeof msg.positionId === 'string'
        ? {
            positionId: msg.positionId,
            positionKey: msg.positionKey ?? null,
            territoryBalance: msg.territoryBalance,
            repetitionKey,
            modelUrl: msg.modelUrl,
            boardSize,
            maxChildren,
            ownershipMode,
            komi: msg.komi,
            currentPlayer: msg.currentPlayer,
            wideRootNoise,
            rootPolicyTemperature,
            fillDameBeforePass,
            playoutDoublingAdvantage,
            playoutDoublingAdvantagePla,
            rootSymmetrySamples,
            rules,
            nnRandomize,
            conservativePass,
            roiKey,
            humanKey,
            avoidKey,
            tuningKey: JSON.stringify([msg.tuning, msg.focus]),
            ignorePreRootHistory,
          }
        : null;

    let reusedSearch = msg.reuseTree === true && !!search && !!searchKey && !!nextKey && isSameSearch(searchKey, nextKey);

    // Re-root the existing search when the new position is a direct child of the current root.
    if (!reusedSearch && msg.reuseTree === true && search && searchKey && nextKey && isChildSearch(searchKey, nextKey, msg)) {
      const move = lastMoveIndex(msg.moveHistory);
      if (move !== null) {
        const reRooted = await search.reRootToChild({
          move,
          board: msg.board,
          previousBoard: msg.previousBoard,
          previousPreviousBoard: msg.previousPreviousBoard,
          currentPlayer: msg.currentPlayer,
          moveHistory: msg.moveHistory,
          territoryBalance: msg.territoryBalance,
          repetitionHistory: msg.repetitionHistory,
          komi: msg.komi,
          rules,
          regionOfInterest: msg.regionOfInterest,
          // Re-rooting used to drop the human moves, so with tree reuse on
          // they lost their guaranteed visits after the first move.
          humanPolicy: humanMovePriors,
        });
        if (reRooted) {
          reusedSearch = true;
          searchKey = nextKey;
        }
      }
    }

    if (!reusedSearch) {
      search = await MctsSearch.create({
        model,
        board: msg.board,
        previousBoard: msg.previousBoard,
        previousPreviousBoard: msg.previousPreviousBoard,
        currentPlayer: msg.currentPlayer,
        moveHistory: msg.moveHistory,
        territoryBalance: msg.territoryBalance,
        repetitionHistory: msg.repetitionHistory,
        komi: msg.komi,
        rules,
        nnRandomize,
        conservativePass,
        maxChildren,
        ownershipMode,
        wideRootNoise,
        rootPolicyTemperature,
        fillDameBeforePass,
        playoutDoublingAdvantage,
        playoutDoublingAdvantagePla,
        rootSymmetrySamples,
        rootEvalBudgetMs: ROOT_EVAL_BUDGET_MS,
        nnCache: nnCacheFor(model),
        regionOfInterest: msg.regionOfInterest,
        humanPolicy: humanMovePriors,
        focus: msg.focus,
        rootSymmetryPruning: !msg.focus,
        rootFpuReductionMax: msg.tuning?.rootFpuReductionMax,
        humanSlRootExploreProbWeightless: msg.tuning?.humanSLRootExploreProbWeightless ?? humanSlRootExploreProb,
        humanSlRootExploreProbWeightful: msg.tuning?.humanSLRootExploreProbWeightful,
        avoidMoveUntilBlack,
        avoidMoveUntilWhite,
        ignorePreRootHistory,
      });
      searchKey = nextKey;
    }

    const postAnalysis = (analysis: ReturnType<MctsSearch['getAnalysis']>, type: 'katago:analyze_update' | 'katago:analyze_result') => {
      if (humanLogits) {
        const humanPolicy = humanPolicyFromLogits(humanLogits, analysis.policy);
        analysis.humanPolicy = humanPolicy;
        for (const move of analysis.moves) {
          const pos = move.x < 0 || move.y < 0 ? BOARD_AREA : move.y * BOARD_SIZE + move.x;
          const prior = humanPolicy[pos] ?? -1;
          if (prior >= 0) move.humanPrior = prior;
        }
      }
      post(
        {
          type,
          id: msg.id,
          ok: true,
          backend: tf.getBackend(),
          modelName: loadedModelName,
          analysis,
          humanPolicyError,
          ...(type === 'katago:analyze_result' && model ? speedReport(model) : {}),
        },
        collectAnalysisTransferables(analysis)
      );
    };

    const buildAnalysis = () =>
      search!.getAnalysis({
        topK,
        includeMovesOwnership,
        analysisPvLen,
        cloneBuffers,
        ownershipRefreshIntervalMs: msg.ownershipRefreshIntervalMs,
      });

    if (!shouldReport) {
      const aborted = await search!.run({ visits: maxVisits, maxTimeMs, batchSize, adaptiveBatch: true, shouldAbort });
      if (aborted || shouldAbort()) {
        postCanceled();
        if (msg.reuseTree !== true) {
          search = null;
          searchKey = null;
        }
        return;
      }
      postAnalysis(buildAnalysis(), 'katago:analyze_result');
      if (msg.reuseTree !== true) {
        search = null;
        searchKey = null;
      }
      return;
    }

    const deadline = getAnimationNow() + maxTimeMs;
    let lastReportVisits = -1;
    while (true) {
      if (shouldAbort()) {
        postCanceled();
        if (msg.reuseTree !== true) {
          search = null;
          searchKey = null;
        }
        return;
      }
      const now = getAnimationNow();
      const remaining = deadline - now;
      if (remaining <= 0) break;
      const sliceMs = Math.min(reportEveryMs, remaining);
      const aborted = await search!.run({ visits: maxVisits, maxTimeMs: sliceMs, batchSize, adaptiveBatch: true, shouldAbort });
      if (aborted || shouldAbort()) {
        postCanceled();
        if (msg.reuseTree !== true) {
          search = null;
          searchKey = null;
        }
        return;
      }
      const analysis = buildAnalysis();
      const done = analysis.rootVisits >= maxVisits || getAnimationNow() >= deadline;
      if (done) {
        postAnalysis(analysis, 'katago:analyze_result');
        if (msg.reuseTree !== true) {
          search = null;
          searchKey = null;
        }
        return;
      }
      if (analysis.rootVisits > lastReportVisits) {
        lastReportVisits = analysis.rootVisits;
        postAnalysis(analysis, 'katago:analyze_update');
      }
    }

    postAnalysis(buildAnalysis(), 'katago:analyze_result');
    if (msg.reuseTree !== true) {
      search = null;
      searchKey = null;
    }
  }
}

/**
 * Searches a group's positions side by side (searchGroup.ts). Each search is
 * the one `katago:analyze` would run for its entry, tree reuse included: an
 * entry whose parent the last group searched re-roots that search. Only the
 * network calls are shared.
 */
async function handleAnalyzeGroup(msg: KataGoAnalyzeGroupRequest): Promise<void> {
  const meta = analyzeMeta.get(msg);
  const analysisGroup = meta?.analysisGroup ?? msg.analysisGroup ?? 'background';
  const shouldAbort = createAnalyzeAbortCheck({
    analysisGroup,
    requestId: msg.id,
    interactiveTokenAtEnqueue: meta?.interactiveToken ?? interactiveToken,
    latestIdForGroup: () => latestAnalyzeByGroup.get(analysisGroup),
    currentInteractiveToken: () => interactiveToken,
  });
  const postCanceled = () => {
    for (const entry of msg.entries) {
      post({ type: 'katago:analyze_result', id: entry.id, ok: false, canceled: true, error: 'canceled' });
    }
  };

  const first = msg.entries[0];
  if (!first) return;
  if (shouldAbort()) {
    postCanceled();
    return;
  }
  if (msg.entries.some((entry) => entry.modelUrl !== first.modelUrl || entry.board.length !== first.board.length)) {
    throw new Error('A search group needs one network and one board size');
  }

  // Each search sends one root's views, or its own leaves, at a time; the
  // joint batch is at most that many for every search in the group.
  const perSearchBatch = Math.max(searchBatchLimit(first.batchSize, 'webgpu'), NUM_SYMMETRIES);
  lastSearchBatchLimit = Math.min(64, perSearchBatch * msg.entries.length);
  await ensureModel(first.modelUrl, first.backend, checkNeed(first.board.length));
  if (!model) throw new Error('Model not loaded');
  const net = model;
  if (shouldAbort()) {
    postCanceled();
    return;
  }
  ensureBoardSizeForWorker(first.board.length);
  const boardSize = BOARD_SIZE;
  const backend = tf.getBackend();
  const rootSymmetrySamples = msg.entries[0]?.tuning?.rootNumSymmetriesToSample ?? rootSymmetrySamplesForBackend(backend);
  // The searches share the network, so they share their entries' time.
  const groupTimeMs = Math.min(
    msg.entries.reduce((sum, entry) => sum + Math.max(25, Math.min(entry.maxTimeMs ?? 800, ENGINE_MAX_TIME_MS)), 0),
    ENGINE_MAX_TIME_MS
  );

  const plans = msg.entries.map((entry) => {
    const rules: GameRules = isGameRules(entry.rules) ? entry.rules : 'japanese';
    const includeMovesOwnership = entry.includeMovesOwnership === true;
    const ownershipMode: OwnershipMode = includeMovesOwnership ? 'tree' : (entry.ownershipMode ?? 'root');
    const key: SearchKey = {
      positionId: entry.positionId ?? `group:${msg.id}:${entry.id}`,
      positionKey: entry.positionKey ?? null,
      territoryBalance: entry.territoryBalance,
      repetitionKey: [...new Set(entry.repetitionHistory ?? [])].sort().join(';'),
      modelUrl: entry.modelUrl,
      boardSize,
      maxChildren: Math.max(4, Math.min(entry.maxChildren ?? 64, BOARD_AREA)),
      ownershipMode,
      komi: entry.komi,
      currentPlayer: entry.currentPlayer,
      tuningKey: JSON.stringify([entry.tuning, undefined]),
      wideRootNoise: Math.max(0, Math.min(entry.wideRootNoise ?? 0.04, 5)),
      rootPolicyTemperature: Math.max(0.01, Math.min(entry.rootPolicyTemperature ?? 1, 100)),
      fillDameBeforePass: entry.fillDameBeforePass !== false,
      playoutDoublingAdvantage: 0,
      playoutDoublingAdvantagePla: 'black',
      rootSymmetrySamples,
      rules,
      nnRandomize: entry.nnRandomize !== false,
      conservativePass: entry.conservativePass !== false,
      roiKey: null,
      humanKey: null,
      avoidKey: null,
      ignorePreRootHistory: entry.ignorePreRootHistory !== false,
    };
    return {
      entry,
      key,
      maxVisits: Math.max(1, Math.min(entry.visits ?? 256, ENGINE_MAX_VISITS)),
      batchSize: searchBatchLimit(entry.batchSize, backend),
      topK: Math.max(1, Math.min(entry.topK ?? 10, 50)),
      analysisPvLen: Math.max(0, Math.min(entry.analysisPvLen ?? 15, 60)),
      includeMovesOwnership,
    };
  });

  // A search of the last group goes on in at most one entry: at its own
  // position again, or re-rooted one move down the line.
  const previous = groupSearches;
  const claim = (positionId: string | undefined): { search: MctsSearch; key: SearchKey } | null => {
    if (typeof positionId !== 'string') return null;
    const found = previous.get(positionId) ?? null;
    if (found) previous.delete(positionId);
    return found;
  };

  const tracker = batchLatencyTrackerFor(net, BOARD_AREA);
  // Each root gets the views it would get alone, or more: the same budget per
  // root, spent in one batch.
  const rootViews = groupRootViews(rootSymmetrySamples, plans.length, ROOT_EVAL_BUDGET_MS, tracker);
  const joint = new JointEvaluator({ tracker });
  const outcomes = await joint.runAll(
    plans.map((plan) => async (evaluate: EvaluateBatchFn) => {
      const { entry, key } = plan;
      const reuse = entry.reuseTree === true;
      const own = reuse ? claim(entry.positionId) : null;
      const parent = reuse && !own ? claim(entry.parentPositionId) : null;
      let found: MctsSearch | null = own && isSameSearch(own.key, key) ? own.search : null;
      if (!found && parent && isChildSearch(parent.key, key, entry)) {
        const move = lastMoveIndex(entry.moveHistory);
        const reRooted =
          move !== null &&
          (await parent.search.reRootToChild({
            move,
            board: entry.board,
            previousBoard: entry.previousBoard,
            previousPreviousBoard: entry.previousPreviousBoard,
            currentPlayer: entry.currentPlayer,
            moveHistory: entry.moveHistory,
            territoryBalance: entry.territoryBalance,
            repetitionHistory: entry.repetitionHistory,
            komi: entry.komi,
            rules: key.rules,
            evaluate,
            rootSymmetrySamples: rootViews,
          }));
        if (reRooted) found = parent.search;
      }
      const groupSearch =
        found ??
        (await MctsSearch.create({
          rootFpuReductionMax: entry.tuning?.rootFpuReductionMax,
          model: net,
          board: entry.board,
          previousBoard: entry.previousBoard,
          previousPreviousBoard: entry.previousPreviousBoard,
          currentPlayer: entry.currentPlayer,
          moveHistory: entry.moveHistory,
          territoryBalance: entry.territoryBalance,
          repetitionHistory: entry.repetitionHistory,
          komi: entry.komi,
          rules: key.rules,
          nnRandomize: key.nnRandomize,
          conservativePass: key.conservativePass,
          maxChildren: key.maxChildren,
          ownershipMode: key.ownershipMode,
          wideRootNoise: key.wideRootNoise,
          rootPolicyTemperature: key.rootPolicyTemperature,
          fillDameBeforePass: key.fillDameBeforePass,
          rootSymmetrySamples: rootViews,
          nnCache: nnCacheFor(net),
          ignorePreRootHistory: key.ignorePreRootHistory,
          evaluate,
        }));
      const stopped = await groupSearch.run({
        visits: plan.maxVisits,
        maxTimeMs: groupTimeMs,
        batchSize: plan.batchSize,
        adaptiveBatch: true,
        shouldAbort,
        evaluate,
      });
      return { search: groupSearch, stopped };
    })
  );

  const kept = new Map<string, { search: MctsSearch; key: SearchKey }>();
  outcomes.forEach((outcome, index) => {
    const plan = plans[index]!;
    if (outcome.status === 'fulfilled') kept.set(plan.key.positionId, { search: outcome.value.search, key: plan.key });
  });
  groupSearches = kept;

  if (shouldAbort() || outcomes.some((outcome) => outcome.status === 'fulfilled' && outcome.value.stopped)) {
    postCanceled();
    return;
  }
  outcomes.forEach((outcome, index) => {
    const plan = plans[index]!;
    if (outcome.status === 'rejected') {
      post({ type: 'katago:analyze_result', id: plan.entry.id, ok: false, error: describeError(outcome.reason) });
      return;
    }
    const analysis = outcome.value.search.getAnalysis({
      topK: plan.topK,
      includeMovesOwnership: plan.includeMovesOwnership,
      analysisPvLen: plan.analysisPvLen,
      // The search is kept for the next group, so nothing it holds may be transferred.
      cloneBuffers: true,
      ownershipRefreshIntervalMs: plan.entry.ownershipRefreshIntervalMs,
    });
    post(
      {
        type: 'katago:analyze_result',
        id: plan.entry.id,
        ok: true,
        backend,
        modelName: loadedModelName,
        analysis,
        ...speedReport(net),
      },
      collectAnalysisTransferables(analysis)
    );
  });
}

self.onmessage = (ev: MessageEvent<KataGoWorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'katago:cancel') {
    // Handle control messages immediately; queuing behind the search would
    // wait for the very work being canceled. A late cancel must not revoke a
    // newer request that has already taken over this group.
    if (latestAnalyzeByGroup.get(msg.analysisGroup) === msg.id) {
      latestAnalyzeByGroup.delete(msg.analysisGroup);
    }
    return;
  }
  if (msg.type === 'katago:analyze' || msg.type === 'katago:analyze_group') {
    const analysisGroup = msg.analysisGroup ?? 'background';
    latestAnalyzeByGroup.set(analysisGroup, msg.id);
    if (analysisGroup === 'interactive') interactiveToken++;
    analyzeMeta.set(msg, { analysisGroup, interactiveToken });
  }
  queue = queue
    .then(() => handleMessage(msg))
    .catch((err: unknown) => {
      if (msg.type === 'katago:init') {
        post({
          type: 'katago:init_result',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      if (msg.type === 'katago:eval') {
        post({
          type: 'katago:eval_result',
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      if (msg.type === 'katago:eval_batch') {
        post({
          type: 'katago:eval_batch_result',
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      if (msg.type === 'katago:human_likelihood') {
        post({
          type: 'katago:human_likelihood_result',
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      if (msg.type === 'katago:analyze') {
        post({
          type: 'katago:analyze_result',
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      if (msg.type === 'katago:analyze_group') {
        for (const entry of msg.entries) {
          post({
            type: 'katago:analyze_result',
            id: entry.id,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }
    });
};
