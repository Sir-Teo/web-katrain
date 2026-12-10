import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { analysisQueue } from '../src/utils/analysisQueue';
import type { GameNode, GameSettings } from '../src/types';
import { idleEngine, settledAnalysis } from './helpers/idleEngine';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

/**
 * A cached analysis must never come back from a run under different settings.
 *
 * Two mechanisms keep that true and neither covers everything on its own:
 * `updateSettings` clears the entire cache when certain settings change, and
 * each request names the rest in its own cache key. `aiStrategy` and
 * `katagoReuseTree` are held only by the second.
 *
 * The failure is silent -- a setting added to the request and to neither
 * returns a stale answer computed under the old value, with nothing to show
 * for it -- so this checks the invariant from the outside: for every engine
 * setting and every way the app asks the engine, change the setting and ask
 * again. Either the cache was cleared, or the engine was asked again, or the
 * request the engine would get is the same as before.
 */

const s = () => useGameStore.getState();
const requests: unknown[] = [];
const originalAnalyze = idleEngine.analyze;

/** A request as the engine sees it, minus the abort signal. */
const normalize = (value: unknown): string =>
  JSON.stringify(value, (key, item: unknown) => {
    if (key === 'signal' || typeof item === 'function') return undefined;
    if (ArrayBuffer.isView(item)) return Array.from(item as unknown as ArrayLike<number>);
    return item;
  });

const until = async (done: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** Drop what the tree remembers, so only the analysis cache can answer. */
const forgetNodeAnalysis = () => {
  const walk = (node: GameNode) => {
    node.analysis = null;
    node.children.forEach(walk);
  };
  walk(s().rootNode);
};

const analysisModeOff = () => {
  if (s().isAnalysisMode) s().toggleAnalysisMode();
};

const aiMove = async () => {
  const start = s().currentNode;
  s().makeAiMove({ force: true });
  await until(() => s().currentNode !== start);
  if (s().currentNode !== start) s().navigateBack();
};

/** One way the app asks the engine, from a fixed position. */
interface Entry {
  name: string;
  baseline: Partial<GameSettings>;
  prepare: () => void;
  setUp: () => void;
  run: () => Promise<void>;
}

const entries: Entry[] = [
  {
    name: 'position analysis',
    baseline: {},
    prepare: () => s().resetGame(),
    setUp: () => {
      if (!s().isAnalysisMode) s().toggleAnalysisMode();
    },
    run: async () => {
      if (!s().isAnalysisMode) s().toggleAnalysisMode();
      await s().runAnalysis();
      await until(() => false, 0);
    },
  },
  { name: 'AI move', baseline: {}, prepare: () => s().resetGame(), setUp: analysisModeOff, run: aiMove },
  {
    name: 'human-style AI move',
    baseline: { aiStrategy: 'human', humanSlEnabled: true },
    prepare: () => s().resetGame(),
    setUp: analysisModeOff,
    run: aiMove,
  },
  {
    name: 'fast review',
    baseline: {},
    prepare: () => {
      s().resetGame();
      s().playMove(3, 3);
      s().playMove(15, 15);
      s().playMove(3, 15);
    },
    setUp: analysisModeOff,
    run: async () => {
      s().startFastGameAnalysis();
      await until(() => !s().isGameAnalysisRunning);
    },
  },
];

const alternative = (key: string, value: unknown): unknown => {
  const choices: Record<string, unknown[]> = {
    katagoBackend: ['wasm', 'webgpu', 'cpu'],
    katagoOwnershipMode: ['root', 'tree'],
    humanSlBotStyle: ['imitate', 'search'],
    humanSlProfile: ['rank_5k', 'rank_1d'],
    aiStrategy: ['default', 'rank', 'human', 'scoreloss'],
  };
  if (choices[key]) return choices[key]!.find((choice) => choice !== value);
  if (typeof value === 'boolean') return !value;
  if (typeof value === 'number') return value === 0 ? 1 : value * 2;
  if (typeof value === 'string') return `${value}?changed`;
  return undefined;
};

/** How a setting change was handled: cache cleared, asked again, request unchanged, or a stale answer. */
type Verdict = 'cleared' | 'asked again' | 'unchanged' | 'stale';
const results = new Map<string, Map<string, { verdict: Verdict; reachesEngine: boolean; requests: number }>>();

beforeAll(async () => {
  idleEngine.analyze = async (args: unknown) => {
    requests.push(args);
    return settledAnalysis(19);
  };
  const defaults = { ...s().settings };
  const keys = (Object.keys(defaults) as Array<keyof GameSettings>)
    .filter((key) => /^(katago|humanSl)|^aiStrategy$/.test(key));

  for (const entry of entries) {
    const verdicts = new Map<string, { verdict: Verdict; reachesEngine: boolean; requests: number }>();
    results.set(entry.name, verdicts);
    const base: GameSettings = { ...defaults, ...entry.baseline };
    s().updateSettings(base);
    entry.prepare();
    for (const key of keys) {
      const changed = alternative(key, base[key]);
      if (changed === undefined) continue;
      s().updateSettings(base);
      s().clearAnalysisCache();
      entry.setUp();
      requests.length = 0;
      await entry.run();
      const before = requests.map(normalize).join('\n');
      const asked = requests.length;

      s().updateSettings({ [key]: changed } as Partial<GameSettings>);
      const cleared = analysisQueue.getCacheSize() === 0;
      forgetNodeAnalysis();
      requests.length = 0;
      await entry.run();
      const askedAgain = requests.length > 0;

      // What the engine is asked under the new value, with nothing cached.
      s().clearAnalysisCache();
      entry.setUp();
      requests.length = 0;
      await entry.run();
      const reachesEngine = requests.map(normalize).join('\n') !== before;

      const verdict: Verdict = cleared ? 'cleared' : askedAgain ? 'asked again' : reachesEngine ? 'stale' : 'unchanged';
      verdicts.set(key, { verdict, reachesEngine, requests: asked });
    }
  }
  s().updateSettings(defaults);
}, 120_000);

afterAll(() => {
  idleEngine.analyze = originalAnalyze;
  s().clearAnalysisCache();
});

describe('analysis cache keys cover what changes an answer', () => {
  it('asks the engine on every path and finds settings that change the request', () => {
    // If the harness stops reaching the engine, the check below passes on nothing.
    for (const [name, verdicts] of results) {
      const settings = [...verdicts.values()];
      expect(settings.every((entry) => entry.requests > 0), `${name} never asked the engine`).toBe(true);
      expect(settings.filter((entry) => entry.reachesEngine).length, name).toBeGreaterThanOrEqual(6);
    }
    expect(results.size).toBe(entries.length);
  });

  it.each(entries.map((entry) => entry.name))('never answers %s from a run under other settings', (name) => {
    const stale = [...results.get(name)!]
      .filter(([, entry]) => entry.verdict === 'stale')
      .map(([key]) => key);

    expect(
      stale,
      'these change the request but nothing clears the cache or keys on them, so a cached ' +
        'analysis outlives a change to them: clear the cache when they change, or put them ' +
        'in the cache key of every request that sends them',
    ).toEqual([]);
  });

  it('keys on the settings that do not clear the cache', () => {
    expect(results.get('AI move')!.get('aiStrategy')!.verdict).toBe('asked again');
    expect(results.get('position analysis')!.get('katagoReuseTree')!.verdict).toBe('asked again');
  });
});
