import { describe, expect, it } from 'vitest';
import { loadLocaleCatalog } from '../src/i18n/translate';
import {
  getEngineActivityPresentation,
  formatEngineBackendLabel,
  formatEngineModelSource,
  getEngineModelSource,
  getEngineStatusSummary,
} from '../src/utils/engineStatusSummary';

describe('getEngineActivityPresentation', () => {
  const ready = {
    status: 'ready' as const,
    error: null,
    isAiThinking: false,
    isGameAnalysisRunning: false,
    isContinuousAnalysis: false,
    isAnalysisMode: false,
  };

  it('does not claim the engine is running when only analysis mode is visible', () => {
    expect(getEngineActivityPresentation({ ...ready, isAnalysisMode: true })).toEqual({
      state: 'ready',
      label: 'Analysis mode',
    });
  });

  it('prioritizes real engine activity and loading states', () => {
    expect(getEngineActivityPresentation({ ...ready, isContinuousAnalysis: true })).toEqual({
      state: 'running',
      label: 'Analyzing…',
    });
    expect(getEngineActivityPresentation({ ...ready, isAiThinking: true })).toEqual({
      state: 'running',
      label: 'AI thinking…',
    });
    expect(getEngineActivityPresentation({ ...ready, status: 'loading', isAiThinking: true })).toEqual({
      state: 'loading',
      label: 'Loading model',
    });
  });
});

describe('engine status summary', () => {
  it('formats common backend names for humans', () => {
    expect(formatEngineBackendLabel('webgpu')).toBe('WebGPU');
    expect(formatEngineBackendLabel('wasm')).toBe('CPU (WASM)');
    expect(formatEngineBackendLabel('native-cpu')).toBe('Native CPU');
    expect(formatEngineBackendLabel(null)).toBe('Not loaded');
  });

  it('detects model source labels', () => {
    expect(getEngineModelSource('/models/kata-small.bin.gz')).toBe('Bundled');
    expect(getEngineModelSource('models/kata-small.bin.gz')).toBe('Bundled');
    expect(getEngineModelSource('/web-katrain/models/katago-small.bin.gz')).toBe('Bundled');
    expect(getEngineModelSource('/web-katrain/models/katago-small.bin.gz?t=1')).toBe('Bundled');
    expect(getEngineModelSource('https://example.com/model.bin.gz')).toBe('Remote');
    expect(getEngineModelSource('https://example.com/web-katrain/models/katago-small.bin.gz')).toBe('Remote');
    expect(getEngineModelSource('blob:https://app.local/model')).toBe('Uploaded');
    expect(getEngineModelSource('/Users/me/model.bin.gz')).toBe('Local');
    expect(getEngineModelSource('/Users/me/models/katago-small.bin.gz')).toBe('Local');
  });

  it('builds a compact ready label and diagnostic title', () => {
    const summary = getEngineStatusSummary({
      status: 'ready',
      requestedBackend: 'webgpu',
      activeBackend: 'webgpu',
      modelLabel: 'kata1-b18',
      modelUrl: '/models/kata1-b18.bin.gz',
    });

    expect(summary.compactLabel).toBe('Ready · WebGPU');
    expect(summary.title).toContain('State: Ready');
    expect(summary.title).toContain('Source: Bundled');
    expect(summary.title).toContain('Reason: Browser GPU acceleration is active.');
    expect(summary.reasonLabel).toBe('Browser GPU acceleration is active.');
    expect(summary.dotClass).toBe('bg-green-400');
    expect(summary.tone).toBe('default');
  });

  it('shows a loaded but idle backend as ready', () => {
    const summary = getEngineStatusSummary({
      status: 'idle',
      requestedBackend: 'webgpu',
      activeBackend: 'webgpu',
      modelLabel: 'kata1-b18',
      modelUrl: '/models/kata1-b18.bin.gz',
    });

    expect(summary.compactLabel).toBe('Ready · WebGPU');
    expect(summary.title).toContain('State: Ready');
    expect(summary.title).toContain('Activity: Idle');
    expect(summary.dotClass).toBe('bg-green-400');
  });

  it('shows a configured model as ready before the active backend is reported', () => {
    const summary = getEngineStatusSummary({
      status: 'idle',
      requestedBackend: 'webgpu',
      modelLabel: 'kata1-b18',
      modelUrl: '/models/kata1-b18.bin.gz',
    });

    // The requested backend is not named as if it ran: the engine may yet
    // start on WASM.
    expect(summary.compactLabel).toBe('Ready');
    expect(summary.backendKnown).toBe(false);
    expect(summary.title).toContain('Backend: not started yet (WebGPU requested)');
    expect(summary.title).toContain('State: Ready');
    expect(summary.title).toContain('Activity: Idle');
    expect(summary.dotClass).toBe('bg-green-400');
  });

  it('keeps an idle engine without a loaded backend or model distinct from ready', () => {
    const summary = getEngineStatusSummary({
      status: 'idle',
      requestedBackend: 'webgpu',
    });

    expect(summary.compactLabel).toBe('Idle');
    expect(summary.title).toContain('State: Idle');
    expect(summary.title).not.toContain('Activity: Idle');
    expect(summary.reasonLabel).toBe('Analysis engine will start when analysis runs.');
    expect(summary.dotClass).toBe('bg-slate-500');
  });

  it('keeps fallback and error states visible at the same time', () => {
    const summary = getEngineStatusSummary({
      status: 'error',
      error: 'WebGPU unavailable',
      requestedBackend: 'webgpu',
      activeBackend: 'wasm',
      modelLabel: 'Uploaded weights',
      modelUrl: 'blob:https://app.local/model',
    });

    expect(summary.compactLabel).toBe('Error fallback · CPU (WASM)');
    expect(summary.isFallback).toBe(true);
    expect(summary.title).toContain('Requested: WebGPU');
    expect(summary.reasonLabel).toBe('WebGPU failed; CPU (WASM) is the active fallback.');
    expect(summary.title).toContain('Error: WebGPU unavailable');
    expect(summary.dotClass).toBe('bg-red-500');
    expect(summary.tone).toBe('error');
  });

  it('says why the engine fell back when the worker recorded a reason', () => {
    const summary = getEngineStatusSummary({
      status: 'ready',
      requestedBackend: 'webgpu',
      activeBackend: 'wasm',
      backendNote: "WebGPU backend failed (tf.setBackend('webgpu') returned false); trying WASM",
      modelLabel: 'Bundled model',
      modelUrl: 'models/katago-small.bin.gz',
    });

    expect(summary.isFallback).toBe(true);
    expect(summary.reasonLabel).toBe(
      "WebGPU backend failed (tf.setBackend('webgpu') returned false); trying WASM."
    );
    expect(summary.title).toContain('Reason: WebGPU backend failed');
  });

  it('keeps the generic fallback wording when no reason was recorded', () => {
    const summary = getEngineStatusSummary({
      status: 'ready',
      requestedBackend: 'webgpu',
      activeBackend: 'wasm',
      backendNote: null,
    });

    expect(summary.reasonLabel).toBe('WebGPU was requested; CPU (WASM) is running.');
  });

  it('names the backend once the engine reports it, even when it fell back', () => {
    const loading = getEngineStatusSummary({ status: 'loading', requestedBackend: 'webgpu', modelLabel: 'kata1-b18' });
    expect(loading.compactLabel).toBe('Loading');
    expect(loading.reasonLabel).toBe('Starting the analysis engine (WebGPU requested).');

    const running = getEngineStatusSummary({ status: 'ready', requestedBackend: 'webgpu', activeBackend: 'wasm', modelLabel: 'kata1-b18' });
    expect(running.backendKnown).toBe(true);
    expect(running.compactLabel).toBe('Ready fallback · CPU (WASM)');
  });
});

describe('the engine status line in a translated locale', () => {
  it('says the state, the tooltip and the pill in the chosen language, names left as reported', async () => {
    await loadLocaleCatalog('ja');
    const summary = getEngineStatusSummary({
      status: 'ready',
      requestedBackend: 'webgpu',
      activeBackend: 'wasm',
      modelLabel: 'kata1-b18',
      modelUrl: '/models/kata1-b18.bin.gz',
      locale: 'ja',
    });

    expect(summary.compactLabel).toBe('準備完了（代替） · CPU (WASM)');
    expect(summary.title).toContain('状態：準備完了');
    expect(summary.title).toContain('モデル：kata1-b18');
    expect(summary.title).toContain('入手元：同梱');
    // The id the components compare against stays English.
    expect(summary.stateLabel).toBe('Ready');
    const pill = getEngineActivityPresentation({
      status: 'ready',
      isAiThinking: false,
      isGameAnalysisRunning: true,
      isContinuousAnalysis: false,
      isAnalysisMode: false,
      locale: 'ja',
    });
    expect(pill.label).toBe('解析中…');
    // The engine popover's Source row.
    expect(formatEngineModelSource('Bundled', 'ja')).toBe('同梱');
    expect(formatEngineModelSource('Uploaded')).toBe('Uploaded');
  });
});
