import { EMBEDDED_GPU_BACKEND, isEmbeddedBackend } from '../engine/katago/embeddedConfig';
import type { AppLocaleId, KataGoBackendPreference } from '../types';
import { en } from '../i18n/messages/en';
import { translate } from '../i18n/translate';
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
  locale?: AppLocaleId;
}

interface EngineActivityPresentation {
  state: 'loading' | 'running' | 'ready' | 'error';
  label: string;
}

export function getEngineActivityPresentation(
  args: EngineActivityPresentationArgs,
): EngineActivityPresentation {
  const locale = args.locale ?? 'en';
  if (args.error) return { state: 'error', label: translate(locale, 'engine.activity.error') };
  if (args.status === 'loading') return { state: 'loading', label: translate(locale, 'engine.activity.loading') };
  if (args.isAiThinking) return { state: 'running', label: translate(locale, 'engine.activity.aiThinking') };
  if (args.isGameAnalysisRunning || args.isContinuousAnalysis) {
    return { state: 'running', label: translate(locale, 'engine.activity.analyzing') };
  }
  if (args.isAnalysisMode) return { state: 'ready', label: translate(locale, 'engine.activity.analysisMode') };
  const modelUrl = isNativeKataGoBackend(args.activeBackend) ? null : args.modelUrl;
  return {
    state: 'ready',
    label: translate(locale, isSmallKataGoModel(modelUrl, args.modelName) ? 'engine.activity.readyLight' : 'engine.activity.ready'),
  };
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
export const ENGINE_LOADING_LABEL = en['engine.activity.loading'];

interface EngineStatusSummaryArgs {
  status: EngineStatus;
  error?: string | null;
  requestedBackend: KataGoBackendPreference | string;
  activeBackend?: string | null;
  modelLabel?: string | null;
  modelUrl?: string | null;
  /** Why the engine is not on the requested backend, from the worker. */
  backendNote?: string | null;
  /** The language of the labels; `stateLabel` stays the English id either way. */
  locale?: AppLocaleId;
}

interface EngineStatusSummary {
  /** What the engine is doing, as an id to compare against. */
  state: 'error' | 'loading' | 'ready' | 'idle';
  /** The English name of the state, kept for callers that compare it. */
  stateLabel: string;
  /** The state in the reader's language, to show. */
  stateText: string;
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

export function formatEngineBackendLabel(backend: string | null | undefined, locale: AppLocaleId = 'en'): string {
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
      return translate(locale, 'engine.backend.notLoaded');
    default:
      return backend ?? translate(locale, 'engine.backend.notLoaded');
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

const MODEL_SOURCE_KEYS = {
  Unknown: 'engine.source.unknown',
  Uploaded: 'engine.source.uploaded',
  Remote: 'engine.source.remote',
  Local: 'engine.source.local',
  Bundled: 'engine.source.bundled',
  'Native KataGo': 'engine.source.native',
} as const;

/** The model source getEngineModelSource names, in the reader's language. */
export function formatEngineModelSource(source: string, locale: AppLocaleId = 'en'): string {
  const key = MODEL_SOURCE_KEYS[source as keyof typeof MODEL_SOURCE_KEYS];
  return key ? translate(locale, key) : source;
}

function getEngineBackendReason(args: {
  locale: AppLocaleId;
  status: EngineStatus;
  error?: string | null;
  requestedBackendLabel: string;
  activeBackendLabel: string;
  activeBackend?: string | null;
  isFallback: boolean;
  backendNote?: string | null;
  backendKnown?: boolean;
}): string {
  const { locale } = args;
  const requested = args.requestedBackendLabel;
  const active = args.activeBackendLabel;
  if (args.error) {
    return args.isFallback
      ? translate(locale, 'engine.reason.fallbackFailed', { requested, active })
      : translate(locale, 'engine.reason.failed', { active });
  }

  if (args.status === 'loading') {
    return args.backendKnown === false
      ? translate(locale, 'engine.reason.starting', { requested })
      : translate(locale, 'engine.reason.loading', { active });
  }

  if (args.isFallback) {
    // The engine's own note, in English as it reports it.
    return args.backendNote
      ? `${args.backendNote}.`
      : translate(locale, 'engine.reason.fallback', { requested, active });
  }

  const normalized = args.activeBackend?.trim().toLowerCase();
  if (args.activeBackend === EMBEDDED_GPU_BACKEND) return translate(locale, 'embedded.gpuActive');
  if (isEmbeddedBackend(args.activeBackend)) return args.backendNote ? `${args.backendNote}.` : translate(locale, 'embedded.help');
  if (isNativeKataGoBackend(normalized)) {
    return translate(locale, 'engine.reason.native');
  }
  if (normalized === 'webgpu' || normalized === 'webgpu-gc') {
    return translate(locale, 'engine.reason.webgpu');
  }
  if (normalized === 'wasm') {
    return translate(locale, 'engine.reason.wasm');
  }
  if (normalized === 'cpu') {
    return translate(locale, 'engine.reason.cpu');
  }
  if (!normalized) {
    return translate(locale, 'engine.reason.notStarted');
  }
  return translate(locale, 'engine.reason.active', { active });
}

export function getEngineStatusSummary(args: EngineStatusSummaryArgs): EngineStatusSummary {
  const locale = args.locale ?? 'en';
  const hasLoadedBackend = !!args.activeBackend?.trim();
  const hasConfiguredModel = !!args.modelLabel?.trim();
  const reportsReadyWhileIdle = args.status === 'idle' && (hasLoadedBackend || hasConfiguredModel);
  const state: EngineStatusSummary['state'] = args.error
    ? 'error'
    : args.status === 'loading'
      ? 'loading'
      : args.status === 'ready' || reportsReadyWhileIdle
        ? 'ready'
        : 'idle';
  const stateLabel = en[`engine.state.${state}`];
  const activeBackend = args.activeBackend ?? args.requestedBackend;
  const activeBackendLabel = formatEngineBackendLabel(activeBackend, locale);
  const requestedBackendLabel = formatEngineBackendLabel(args.requestedBackend, locale);
  // The native engine is a choice, not a fallback from the browser backend that
  // is still selected underneath it.
  const isNative = isNativeKataGoBackend(args.activeBackend);
  const isFallback = !isNative && !isEmbeddedBackend(args.activeBackend) && !!args.activeBackend && args.activeBackend !== args.requestedBackend;
  const stateText = translate(locale, `engine.state.${state}`);
  const stateDisplay = isFallback ? translate(locale, 'engine.state.fallback', { state: stateText }) : stateText;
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
  const isReady = state === 'ready';
  const reasonLabel = getEngineBackendReason({
    locale,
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
    translate(locale, 'engine.title.state', { state: stateText }),
    reportsReadyWhileIdle ? translate(locale, 'engine.title.activityIdle') : '',
    backendKnown
      ? translate(locale, 'engine.title.backend', { backend: activeBackendLabel })
      : translate(locale, 'engine.title.backendPending', { requested: requestedBackendLabel }),
    isFallback ? translate(locale, 'engine.title.requested', { backend: requestedBackendLabel }) : '',
    args.modelLabel ? translate(locale, 'engine.title.model', { model: args.modelLabel }) : '',
    isSmallKataGoModel(isNative ? null : args.modelUrl, args.modelLabel) ? translate(locale, 'engine.title.lightModel') : '',
    translate(locale, 'engine.title.source', { source: translate(locale, MODEL_SOURCE_KEYS[modelSource as keyof typeof MODEL_SOURCE_KEYS] ?? 'engine.source.local') }),
    reasonLabel ? translate(locale, 'engine.title.reason', { reason: reasonLabel }) : '',
    args.error ? translate(locale, 'engine.title.error', { error: args.error }) : '',
  ].filter(Boolean);

  return {
    state,
    stateLabel,
    stateText,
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
