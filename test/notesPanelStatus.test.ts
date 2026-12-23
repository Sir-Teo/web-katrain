// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesPanel } from '../src/components/NotesPanel';
import { useGameStore } from '../src/store/gameStore';
import type { AnalysisResult } from '../src/types';
import { ENGINE_LOADING_LABEL, getEngineActivityPresentation } from '../src/utils/engineStatusSummary';
import { describeHumanProfile } from '../src/utils/humanProfileLabel';
import { parseSgf } from '../src/utils/sgf';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

const store = () => useGameStore.getState();
const originalSettings = store().settings;

beforeEach(() => {
  act(() => store().loadGame(parseSgf('(;GM[1]FF[4]SZ[9];B[ee];W[cc])')));
  act(() => store().navigateToMove(1));
});

afterEach(() => {
  cleanup();
  delete (window.navigator as { maxTouchPoints?: number }).maxTouchPoints;
  act(() => {
    store().updateSettings(originalSettings);
    useGameStore.setState({ isAnalysisMode: false, engineStatus: 'idle', engineError: null });
  });
});

/** The panel's info block: the move line and the analysis status under it. */
function renderInfo(): () => string {
  const { container } = render(createElement(NotesPanel, { showInfo: true, detailed: true, showNotes: false, showShapeCoach: false }));
  return () => container.querySelector('.font-mono')?.textContent ?? '';
}

function analysis(extra: Partial<AnalysisResult> = {}): AnalysisResult {
  return { rootWinRate: 0.5, rootScoreLead: 0, moves: [], territory: [], ...extra };
}

describe('NotesPanel analysis status line', () => {
  it('says the engine is loading rather than claiming to analyze', () => {
    // Turning analysis on before the engine is up used to say "Analyzing
    // move..." while a ~30MB model was still downloading and compiling. The
    // loading branch existed but returned the same string as the ready one.
    // ...and it said so in a third wording. The header pill's "Loading model"
    // and this line's "Loading engine..." were on screen together whenever
    // analysis was switched on cold. Both read the same constant now.
    act(() => useGameStore.setState({ isAnalysisMode: true, engineStatus: 'loading' }));
    const info = renderInfo();

    expect(info()).toBe(`Move 1: B E5\n${ENGINE_LOADING_LABEL}…`);
    expect(info()).not.toContain('Analyzing');
    expect(info()).not.toContain('Loading engine...');
    const loadingPill = getEngineActivityPresentation({
      status: 'loading',
      isAiThinking: false,
      isGameAnalysisRunning: false,
      isContinuousAnalysis: false,
      isAnalysisMode: true,
    });
    expect(loadingPill.label).toBe(ENGINE_LOADING_LABEL);

    // Only a ready engine is said to be analyzing.
    act(() => useGameStore.setState({ engineStatus: 'ready' }));
    expect(info()).toBe('Move 1: B E5\nAnalyzing move...');
    act(() => useGameStore.setState({ engineStatus: 'error', engineError: 'no WebGPU' }));
    expect(info()).toBe('Move 1: B E5\nEngine error: no WebGPU');
  });

  it('puts the same loading words in the header pill', async () => {
    // An engine worker that never answers, so the engine stays loading.
    vi.stubGlobal('Worker', class {
      onmessage = null;
      onerror = null;
      postMessage() {}
      terminate() {}
      addEventListener() {}
      removeEventListener() {}
    });
    setViewport(1440, 900);
    try {
      await renderLayout();
      act(() => store().toggleAnalysisMode());
      await flushFrames();

      expect(store().engineStatus).toBe('loading');
      expect(document.getElementById('wk-engine-pill-label')?.textContent).toBe(ENGINE_LOADING_LABEL);
    } finally {
      act(() => store().toggleAnalysisMode());
      cleanup();
      resetViewport();
      vi.unstubAllGlobals();
    }
  }, 30_000);

  it('drops the key hint where there is no keyboard to press it', () => {
    // "(Shift+A to enable)" is an instruction a touch-only device cannot follow,
    // so the hint is dropped there and the state still named.
    const keyboard = renderInfo();
    expect(keyboard()).toBe('Move 1: B E5\nAnalysis off (Shift+A to enable)');
    cleanup();

    Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    const touch = renderInfo();
    expect(touch()).toBe('Move 1: B E5\nAnalysis off');
  });

  it('names the move even when there is no analysis to report on it', () => {
    // The move line is derived from the played move, not from the engine, but
    // it used to sit behind the analysis check — so with analysis off the block
    // showed only a status string, under a panel that already said as much.
    const info = renderInfo();
    expect(info().split('\n')[0]).toBe('Move 1: B E5');

    act(() => store().navigateForward());
    expect(info().split('\n')[0]).toBe('Move 2: W C7');
  });
});

describe('NotesPanel human policy line', () => {
  /** A human policy for the root position: C7 is the human pick, and E5 (played) is second. */
  function humanPolicy(): Float32Array {
    const policy = new Float32Array(9 * 9 + 1).fill(-1);
    policy[2 * 9 + 2] = 0.4;
    policy[4 * 9 + 4] = 0.25;
    policy[6 * 9 + 6] = 0.1;
    return policy;
  }

  it('reports how often a player of the configured rank plays the move', () => {
    // KataGo's human network answers the question a reviewer actually has: was
    // this a normal move at my level, or an unusual one? The line only appears
    // when that network produced a policy for the parent position.
    act(() => store().updateSettings({ analysisExperience: 'pro', humanSlProfile: 'rank_5k' }));
    const root = store().rootNode;
    root.analysis = analysis({ humanPolicy: humanPolicy() });
    store().currentNode.analysis = analysis();
    const info = renderInfo();

    const profile = describeHumanProfile('rank_5k');
    expect(info()).toContain(`Human ${profile} #2: 25.00%\n`);
    expect(info()).toContain('Human pick: C7 (40.00%)\n');
  });

  it('names no human pick when the move was the human pick', () => {
    act(() => store().updateSettings({ analysisExperience: 'pro', humanSlProfile: 'rank_5k' }));
    const policy = humanPolicy();
    policy[4 * 9 + 4] = 0.6;
    store().rootNode.analysis = analysis({ humanPolicy: policy });
    store().currentNode.analysis = analysis();
    const info = renderInfo();

    expect(info()).toContain(`Human ${describeHumanProfile('rank_5k')} #1: 60.00%\n`);
    expect(info()).not.toContain('Human pick');
  });

  it('has no human line without a human policy, or outside the pro view', () => {
    act(() => store().updateSettings({ analysisExperience: 'pro' }));
    store().rootNode.analysis = analysis();
    store().currentNode.analysis = analysis();
    const withoutPolicy = renderInfo();
    expect(withoutPolicy()).toContain('Move 1: B E5');
    expect(withoutPolicy()).not.toContain('Human');
    cleanup();

    store().rootNode.analysis = analysis({ humanPolicy: humanPolicy() });
    act(() => store().updateSettings({ analysisExperience: 'coach' }));
    const coach = renderInfo();
    expect(coach()).toContain('Move 1: B E5');
    expect(coach()).not.toContain('Human');
  });
});
