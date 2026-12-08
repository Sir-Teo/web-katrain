// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shallow } from 'zustand/shallow';
import { useGameStore } from '../src/store/gameStore';
import {
  selectBranchInfo,
  selectEndResult,
  selectHasAnalysisMetrics,
  selectHasAnyAnalysis,
  selectHasEvaluation,
  selectHasMoveTimes,
  selectHasScoringOwnership,
  selectIsOnMainLine,
  selectLinePosition,
  selectLiveEvaluation,
  selectMistakeNavigation,
  selectNoteCount,
} from '../src/store/derivedSelectors';
import { analysisQueue } from '../src/utils/analysisQueue';
import { parseSgf } from '../src/utils/sgf';
import { freshTab, renderApp } from './helpers/renderApp';
import type { KataGoAnalysisPayload } from '../src/engine/katago/types';
import type { getKataGoEngineClient } from '../src/engine/katago/client';

type KataGoAnalyzeArgs = Parameters<ReturnType<typeof getKataGoEngineClient>['analyze']>[0];

const analyzeMock = vi.fn();
const shell = vi.hoisted(() => ({ renders: 0 }));
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'test-model', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

// The app shell is the only caller of the gamepad hook, once per render: its
// calls count the shell's renders.
vi.mock('../src/hooks/useGamepadNavigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useGamepadNavigation')>();
  return {
    ...actual,
    useGamepadNavigation: (...args: Parameters<typeof actual.useGamepadNavigation>) => {
      shell.renders += 1;
      return actual.useGamepadNavigation(...args);
    },
  };
});

const state = useGameStore.getState;
const payload = (visits: number, score: number, winRate: number): KataGoAnalysisPayload => ({
  rootWinRate: winRate, rootScoreLead: score, rootScoreSelfplay: score, rootScoreStdev: 0,
  rootVisits: visits, ownership: new Float32Array(81), moves: [],
  ownershipStdev: new Float32Array(81), policy: new Float32Array(82),
});
const held: Array<{ args: KataGoAnalyzeArgs; resolve: (value: KataGoAnalysisPayload) => void }> = [];

/**
 * Everything the app shell reads from the store besides its action and flag
 * object: the line position, the branch and mistake buttons, the note badge,
 * the result strip and the switches that decide which bars show.
 */
const shellSelections = (s: ReturnType<typeof state>) => ({
  linePosition: selectLinePosition(s),
  branchInfo: selectBranchInfo(s),
  mistakeNavigation: selectMistakeNavigation(s),
  noteCount: selectNoteCount(s),
  hasMoveTimes: selectHasMoveTimes(s),
  endResult: selectEndResult(s),
  hasScoringOwnership: selectHasScoringOwnership(s),
  hasEvaluation: selectHasEvaluation(s),
  hasAnyAnalysis: selectHasAnyAnalysis(s),
  onMainLine: selectIsOnMainLine(s),
  hasAnalysisMetrics: selectHasAnalysisMetrics(s),
});

beforeEach(() => {
  vi.useFakeTimers();
  state().stopAnalysis();
  analysisQueue.cancelWhere(() => true);
  analysisQueue.clearCache();
  useGameStore.setState({ isAnalysisMode: false, isTeachMode: false, isAiPlaying: false });
  state().updateSettings({ soundEnabled: false, katagoVisits: 100, katagoFastVisits: 25, katagoOwnershipMode: 'root' });
  state().loadGame(parseSgf('(;GM[1]SZ[9];B[cc];W[gg];B[cg](;W[gc])(;W[ee]))'));
  state().navigateToMove(2);
  useGameStore.setState({ isAnalysisMode: true });
  held.length = 0;
  analyzeMock.mockReset().mockImplementation((args: KataGoAnalyzeArgs) => new Promise<KataGoAnalysisPayload>((resolve) => {
    held.push({ args, resolve });
  }));
});

afterEach(async () => {
  state().stopAnalysis();
  analysisQueue.cancelWhere(() => true);
  useGameStore.setState({ isAnalysisMode: false });
  for (const request of held) request.resolve(payload(100, 0, 0.5));
  for (let i = 0; i < 12; i++) await Promise.resolve();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('an analysis update', () => {
  it('changes the figures without changing anything the shell renders from', async () => {
    const run = state().runAnalysis({ reportEveryMs: 10 });
    expect(held).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    held[0]!.args.onProgress?.(payload(20, 1.5, 0.55));
    expect(state().analysisData?.rootVisits).toBe(20);
    const before = shellSelections(state());
    const figuresBefore = selectLiveEvaluation(state());

    // Further progress on the same position: what a continuous search sends
    // twice a second.
    for (const [visits, score, winRate] of [[40, 2.5, 0.6], [80, 3.5, 0.62]] as const) {
      await vi.advanceTimersByTimeAsync(600);
      held[0]!.args.onProgress?.(payload(visits, score, winRate));
      expect(state().analysisData?.rootVisits).toBe(visits);
      const after = shellSelections(state());
      for (const key of Object.keys(before) as Array<keyof typeof before>) {
        // Each is compared the way the shell's subscription compares it.
        expect(shallow(after[key], before[key]), key).toBe(true);
      }
    }

    // While the figures themselves did move, for the surfaces that show them.
    expect(selectLiveEvaluation(state()).scoreLead).not.toBe(figuresBefore.scoreLead);
    held[0]!.resolve(payload(100, 4, 0.63));
    await run;
  });

  it('leaves the tree version alone until the search settles', async () => {
    const version = state().treeVersion;
    const node = state().currentNode;
    const run = state().runAnalysis({ reportEveryMs: 10 });
    for (const [visits, score] of [[20, 1.5], [40, 2.5], [80, 3.5]] as const) {
      await vi.advanceTimersByTimeAsync(600);
      held[0]!.args.onProgress?.(payload(visits, score, 0.6));
      // The live result is on screen and on the node...
      expect(state().analysisData?.rootVisits).toBe(visits);
      expect(node.analysis?.rootScoreLead).toBe(score);
      // ...but the tree, the panels that walk it and the autosave that writes
      // it out wait for the settled result.
      expect(state().treeVersion).toBe(version);
    }
    held[0]!.resolve(payload(100, 4, 0.63));
    await run;
    expect(state().treeVersion).toBe(version + 1);
    expect(node.analysis?.rootScoreLead).toBe(4);
  });

  it('does not re-render the app shell for an analysis tick', async () => {
    // Either analysisData or treeVersion in the shell's subscription
    // re-rendered the whole app for every analysis update: 82 components a
    // tick on the desktop shell.
    vi.useRealTimers();
    await freshTab();
    await renderApp();
    // A search reporting every 10ms, as in the tests above.
    let run: Promise<unknown> = Promise.resolve();
    await act(async () => {
      run = state().runAnalysis({ force: true, reportEveryMs: 10 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const search = held[held.length - 1]!;
    const tick = async (visits: number, score: number, winRate: number) => {
      // What a continuous search sends twice a second.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        search.args.onProgress?.(payload(visits, score, winRate));
      });
      expect(state().analysisData?.rootVisits).toBe(visits);
    };
    // The first result changes what the shell shows (there is analysis now).
    await tick(20, 1.5, 0.55);
    const rendersBefore = shell.renders;

    // Further progress on the same position changes only the figures.
    await tick(40, 2.5, 0.6);
    await tick(80, 3.5, 0.62);
    expect(shell.renders).toBe(rendersBefore);
    await act(async () => {
      search.resolve(payload(100, 4, 0.63));
      await run;
    });
    cleanup();
    await freshTab();
  }, 20_000);
});
