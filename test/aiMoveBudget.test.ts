import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aiMoveBudget,
  automaticAiThinkTimeMs,
  isPolicyOnlyAiStrategy,
  resolveAiThinkTimeMs,
} from '../src/utils/aiMoveBudget';
import { normalizeStoredSettings } from '../src/store/settingsPersistence';
import { searchAvailableSettings } from '../src/utils/settingsSearch';
import type { GameSettings } from '../src/types';

const analyzeMock = vi.fn();

vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: analyzeMock,
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'test-model' }),
  }),
  isKataGoCanceledError: () => false,
}));

const browserWasm = { engineSource: 'browser' as const, backend: 'wasm' };

describe('the AI move budget', () => {
  it('gives the policy bots one evaluation, whatever the analysis budget', () => {
    for (const aiStrategy of ['rank', 'policy', 'weighted', 'pick', 'local', 'tenuki', 'influence', 'territory'] as const) {
      expect(isPolicyOnlyAiStrategy(aiStrategy)).toBe(true);
      const budget = aiMoveBudget({ aiStrategy, aiThinkTimeMs: 10000, katagoVisits: 5000 }, browserWasm);
      expect(budget).toEqual({ visits: 1, maxTimeMs: 2000, policyOnly: true });
    }
  });

  it('gives the searching bots the AI think time, capped by the visits setting', () => {
    for (const aiStrategy of ['default', 'human', 'handicap', 'antimirror', 'scoreloss', 'jigo', 'simple', 'settle'] as const) {
      expect(isPolicyOnlyAiStrategy(aiStrategy)).toBe(false);
      expect(aiMoveBudget({ aiStrategy, aiThinkTimeMs: 0, katagoVisits: 5000 }, browserWasm))
        .toEqual({ visits: 5000, maxTimeMs: 1500, policyOnly: false });
    }
    expect(aiMoveBudget({ aiStrategy: 'default', aiThinkTimeMs: 5000, katagoVisits: 800 }, browserWasm))
      .toEqual({ visits: 800, maxTimeMs: 5000, policyOnly: false });
  });

  it('thinks longer automatically where the engine is fast', () => {
    expect(automaticAiThinkTimeMs({ engineSource: 'browser', backend: 'wasm' })).toBe(1500);
    expect(automaticAiThinkTimeMs({ engineSource: 'browser', backend: 'cpu' })).toBe(1500);
    expect(automaticAiThinkTimeMs({ engineSource: 'browser', backend: null })).toBe(1500);
    expect(automaticAiThinkTimeMs({ engineSource: 'browser', backend: 'webgpu' })).toBe(3000);
    expect(automaticAiThinkTimeMs({ engineSource: 'local', backend: 'wasm' })).toBe(3000);
  });

  it('reads an unusable stored think time as Automatic', () => {
    expect(resolveAiThinkTimeMs({ aiThinkTimeMs: Number.NaN }, browserWasm)).toBe(1500);
    expect(resolveAiThinkTimeMs({ aiThinkTimeMs: -5 }, browserWasm)).toBe(1500);
    expect(resolveAiThinkTimeMs({ aiThinkTimeMs: 1e9 }, browserWasm)).toBe(120_000);
    expect(normalizeStoredSettings({ aiThinkTimeMs: 'fast' })).not.toHaveProperty('aiThinkTimeMs');
    expect(normalizeStoredSettings({ aiThinkTimeMs: '3000' })).toMatchObject({ aiThinkTimeMs: 3000 });
  });

  it('offers the think time in the settings search only for a searching bot', () => {
    expect(searchAvailableSettings('think time', 'default').map((entry) => entry.id)).toContain('settings-ai-think-time');
    expect(searchAvailableSettings('think time', 'rank').map((entry) => entry.id)).not.toContain('settings-ai-think-time');
  });
});

describe('makeAiMove asks the engine for its own budget', () => {
  beforeEach(() => {
    analyzeMock.mockReset();
    analyzeMock.mockResolvedValue({
      rootWinRate: 0.5,
      rootScoreLead: 0,
      rootScoreSelfplay: 0,
      rootScoreStdev: 0,
      rootVisits: 16,
      moves: [],
      ownership: new Float32Array(19 * 19),
      ownershipStdev: new Float32Array(19 * 19),
      policy: new Float32Array(19 * 19 + 1),
    });
  });

  const requestFor = async (patch: Partial<GameSettings>) => {
    const { useGameStore } = await import('../src/store/gameStore');
    const { analysisQueue } = await import('../src/utils/analysisQueue');
    analysisQueue.clearCache();
    useGameStore.getState().resetGame();
    useGameStore.setState((state) => ({
      engineBackend: 'wasm',
      settings: { ...state.settings, katagoVisits: 5000, katagoMaxTimeMs: 8000, ...patch },
    }));
    analyzeMock.mockClear();
    useGameStore.getState().makeAiMove({ force: true });
    expect(analyzeMock).toHaveBeenCalledTimes(1);
    return analyzeMock.mock.calls[0]![0] as { visits: number; maxTimeMs: number };
  };

  it('does not spend the 8 s analysis budget on a policy bot', async () => {
    const request = await requestFor({ aiStrategy: 'rank', aiRankKyu: 18 });
    expect(request.visits).toBe(1);
    expect(request.maxTimeMs).toBe(2000);
  });

  it('gives a searching bot the think time instead of the analysis time', async () => {
    expect(await requestFor({ aiStrategy: 'default', aiThinkTimeMs: 0 })).toMatchObject({ visits: 5000, maxTimeMs: 1500 });
    expect(await requestFor({ aiStrategy: 'scoreloss', aiThinkTimeMs: 3000 })).toMatchObject({ visits: 5000, maxTimeMs: 3000 });
  });
});
