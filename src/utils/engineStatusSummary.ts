import type { KataGoBackendPreference } from '../types';
import { isSmallKataGoModel } from '../engine/katago/modelDefaults';
import { isNativeKataGoBackend } from '../engine/katago/engineSource';

type EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

interface EngineActivityPresentationArgs {
  status: EngineStatus;
  error?: string | null;
  isAiThinking: boolean;
  isGameAnalysisRunning: boolean;
  isContinuousAnalysis: boolean;
  isAnalysisMode: boolean;
  modelUrl?: string | null;
  modelName?: string | null;
  /** The backend the engine reported; a native KataGo never runs the browser's model URL. */
  activeBackend?: string | null;
}

interface EngineActivityPresentation {
  state: 'loading' | 'running' | 'ready' | 'error';
  label: string;
}

export function getEngineActivityPresentation(
  args: EngineActivityPresentationArgs,
): EngineActivityPresentation {
  if (args.error) return { state: 'error', label: 'Engine error' };
  if (args.status === 'loading') return { state: 'loading', label: ENGINE_LOADING_LABEL };
  if (args.isAiThinking) return { state: 'running', label: 'AI thinking…' };
  if (args.isGameAnalysisRunning || args.isContinuousAnalysis) {
    return { state: 'running', label: 'Analyzing…' };
  }
  if (args.isAnalysisMode) return { state: 'ready', label: 'Analysis mode' };
  const modelUrl = isNativeKataGoBackend(args.activeBackend) ? null : args.modelUrl;
  return { state: 'ready', label: isSmallKataGoModel(modelUrl, args.modelName) ? 'Ready · light model' : 'KataGo ready' };
}

/**
 * What the engine's loading state is called wherever there is room for a
 * sentence. `stateLabel` below stays the bare word because it is set beside the
 * backend name in a status chip ("Loading · WebGPU"); these are the surfaces
 * that spell it out. Three wordings were in use, and the header pill's "Loading
 * model" and the note panel's "Loading engine..." were on screen together.
 *
 * "Model", not "engine": the state means the net is not resident yet, not that
 * a request is in flight — see the note beside `engineStatus: 'loading'` in
 * gameStore.
 */
export const ENGINE_LOADING_LABEL = 'Loading model';

interface EngineStatusSummaryArgs {
  status: EngineStatus;
  error?: string | null;
  requestedBackend: KataGoBackendPreference | string;
  activeBackend?: string | null;
  modelLabel?: string | null;
  modelUrl?: string | null;
  /** Why the engine is not on the requested backend, from the worker. */
  backendNote?: string | null;
}

interface EngineStatusSummary {
  stateLabel: string;
  activeBackendLabel: string;
  requestedBackendLabel: string;
  modelSource: string;
  isFallback: boolean;
  /** Whether the engine has said which backend it runs on (see getEngineStatusSummary). */
  backendKnown: boolean;
  reasonLabel: string;
  compactLabel: string;
  title: string;
  dotClass: string;
  tone: 'default' | 'error';
}

export function formatEngineBackendLabel(backend: string | null | undefined): string {
  const normalized = backend?.trim().toLowerCase();
  switch (normalized) {
    case 'webgpu':
      return 'WebGPU';
    case 'webgpu-gc':
      return 'WebGPU GC';
    case 'wasm':
      return 'CPU (WASM)';
    case 'cpu':
      return 'CPU';
    case 'tensorflow':
    case 'tfjs':
      return 'TensorFlow.js';
    case 'webnn':
      return 'WebNN';
    case 'native':
    case 'native-gpu':
      return 'Native GPU';
    case 'native-cpu':
      return 'Native CPU';
    case 'katago (native)':
      return 'KataGo (native)';
    case 'pytorch':
      return 'PyTorch';
    case '':
    case undefined:
      return 'Not loaded';
    default:
      return backend ?? 'Not loaded';
  }
}

function isBundledModelPath(modelUrl: string): boolean {
  const cleanUrl = modelUrl.split('#')[0]?.split('?')[0] ?? modelUrl;
  const segments = cleanUrl.split('/').filter(Boolean);
  const startsWithModels = segments[0] === 'models';
  const hasSingleBaseBeforeModels = segments.length >= 3 && segments[1] === 'models';

  if (startsWithModels) return true;
  if (!hasSingleBaseBeforeModels) return false;

  // Avoid misclassifying common filesystem-style paths as app-public assets.
  return !['Users', 'home', 'Volumes', 'tmp', 'var', 'opt'].includes(segments[0]!);
}

export function getEngineModelSource(modelUrl: string | null | undefined): string {
  const rawUrl = modelUrl?.trim();
  if (!rawUrl) return 'Unknown';
  if (rawUrl.startsWith('blob:')) return 'Uploaded';
  if (/^https?:\/\//i.test(rawUrl)) return 'Remote';
  if (/^file:/i.test(rawUrl)) return 'Local';
  if (isBundledModelPath(rawUrl)) return 'Bundled';
  return 'Local';
}

function getEngineBackendReason(args: {
  status: EngineStatus;
  error?: string | null;
  requestedBackendLabel: string;
  activeBackendLabel: string;
  activeBackend?: string | null;
  isFallback: boolean;
  backendNote?: string | null;
  backendKnown?: boolean;
}): string {
  if (args.error) {
    return args.isFallback
      ? `${args.requestedBackendLabel} failed; ${args.activeBackendLabel} is the active fallback.`
      : `${args.activeBackendLabel} failed to start.`;
  }

  if (args.status === 'loading') {
    return args.backendKnown === false
      ? `Starting the analysis engine (${args.requestedBackendLabel} requested).`
      : `Loading ${args.activeBackendLabel} analysis.`;
  }

  if (args.isFallback) {
    return args.backendNote
      ? `${args.backendNote}.`
      : `${args.requestedBackendLabel} was requested; ${args.activeBackendLabel} is running.`;
  }

  const normalized = args.activeBackend?.trim().toLowerCase();
  if (isNativeKataGoBackend(normalized)) {
    return 'Native KataGo on this computer, through the local bridge.';
  }
  if (normalized === 'webgpu' || normalized === 'webgpu-gc') {
    return 'Browser GPU acceleration is active.';
  }
  if (normalized === 'wasm') {
    return 'Compatible CPU analysis path; slower than WebGPU but broadly supported.';
  }
  if (normalized === 'cpu') {
    return 'Plain CPU analysis path selected for maximum compatibility.';
  }
  if (!normalized) {
    return 'Analysis engine will start when analysis runs.';
  }
  return `${args.activeBackendLabel} analysis path is active.`;
}

export function getEngineStatusSummary(args: EngineStatusSummaryArgs): EngineStatusSummary {
  const hasLoadedBackend = !!args.activeBackend?.trim();
  const hasConfiguredModel = !!args.modelLabel?.trim();
  const reportsReadyWhileIdle = args.status === 'idle' && (hasLoadedBackend || hasConfiguredModel);
  const stateLabel = args.error
    ? 'Error'
    : args.status === 'loading'
      ? 'Loading'
      : args.status === 'ready' || reportsReadyWhileIdle
        ? 'Ready'
        : 'Idle';
  const activeBackend = args.activeBackend ?? args.requestedBackend;
  const activeBackendLabel = formatEngineBackendLabel(activeBackend);
  const requestedBackendLabel = formatEngineBackendLabel(args.requestedBackend);
  // The native engine is a choice, not a fallback from the browser backend that
  // is still selected underneath it.
  const isNative = isNativeKataGoBackend(args.activeBackend);
  const isFallback = !isNative && !!args.activeBackend && args.activeBackend !== args.requestedBackend;
  const stateDisplay = isFallback ? `${stateLabel} fallback` : stateLabel;
  // Model names are long developer detail (often a training-run hash); the
  // compact label stays at state · backend and the title carries the model.
  //
  // The requested backend is a wish until the engine reports what it
  // started: the phone Review panel said "Ready · WebGPU" before anything had
  // run, and the engine then started on WASM. Until it reports, the label is
  // the state alone. An error names the backend that failed.
  const backendKnown = hasLoadedBackend || !!args.error;
  const parts = backendKnown ? [stateDisplay, activeBackendLabel] : [stateDisplay];
  const modelSource = isNative ? 'Native KataGo' : getEngineModelSource(args.modelUrl);
  const isReady = stateLabel === 'Ready';
  const reasonLabel = getEngineBackendReason({
    status: args.status,
    error: args.error,
    requestedBackendLabel,
    activeBackendLabel,
    activeBackend: args.activeBackend,
    isFallback,
    backendNote: args.backendNote,
    backendKnown,
  });
  const titleLines = [
    `State: ${stateLabel}`,
    reportsReadyWhileIdle ? 'Activity: Idle' : '',
    backendKnown ? `Backend: ${activeBackendLabel}` : `Backend: not started yet (${requestedBackendLabel} requested)`,
    isFallback ? `Requested: ${requestedBackendLabel}` : '',
    args.modelLabel ? `Model: ${args.modelLabel}` : '',
    isSmallKataGoModel(isNative ? null : args.modelUrl, args.modelLabel) ? 'Light model: quick to load, weaker. Choose a stronger model in Settings → AI for serious review.' : '',
    `Source: ${modelSource}`,
    reasonLabel ? `Reason: ${reasonLabel}` : '',
    args.error ? `Error: ${args.error}` : '',
  ].filter(Boolean);

  return {
    stateLabel,
    activeBackendLabel,
    requestedBackendLabel,
    modelSource,
    isFallback,
    backendKnown,
    reasonLabel,
    compactLabel: parts.join(' · '),
    title: titleLines.join('\n'),
    dotClass: args.error
      ? 'bg-red-500'
      : args.status === 'loading'
        ? 'bg-yellow-400'
        : isReady
          ? 'bg-green-400'
          : 'bg-slate-500',
    tone: args.error ? 'error' : 'default',
  };
}
