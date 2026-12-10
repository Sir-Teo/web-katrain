import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_MAX_VISITS } from '../src/engine/katago/limits';
import { useGameStore } from '../src/store/gameStore';
import { loadLocaleCatalog } from '../src/i18n/translate';
import {
  ANALYSIS_VISIT_PRESETS,
  ANALYSIS_VISIT_SLIDER_MAX,
  ANALYSIS_VISIT_SLIDER_MIN,
  clampAnalysisVisits,
  formatVisitCount,
  mergeVisitPresets,
  sliderValueToVisitCount,
  snapVisitCount,
  visitCountToSliderValue,
  visitPresetDescription,
  visitPresetLabel,
  visitSliderFillPercent,
} from '../src/utils/visitPresets';

// An engine that searches exactly what it is asked for, at once, and records
// the visit count of every request.
const engine = vi.hoisted(() => ({ requests: [] as number[] }));
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({
    analyze: async (request: { visits: number }) => {
      engine.requests.push(request.visits);
      return {
        rootWinRate: 0.5,
        rootScoreLead: 0,
        rootVisits: request.visits,
        moves: [
          { x: 15, y: 15, winRate: 0.5, scoreLead: 0, visits: request.visits, pointsLost: 0, order: 0, prior: 0.5, pv: [] },
          { x: 3, y: 15, winRate: 0.5, scoreLead: 0, visits: request.visits, pointsLost: 0, order: 1, prior: 0.3, pv: [] },
        ],
        ownership: new Array(361).fill(0),
      };
    },
    getEngineInfo: () => ({ backend: 'wasm', modelName: 'm', backendNote: null }),
  }),
  isKataGoCanceledError: () => false,
}));

describe('visit preset utilities', () => {
  it('clamps analysis visits to the browser engine range', () => {
    expect(clampAnalysisVisits(1)).toBe(16);
    expect(clampAnalysisVisits(999999)).toBe(50000);
    expect(clampAnalysisVisits(250.9)).toBe(250);
  });

  it('merges the current custom value into sorted presets', () => {
    expect(mergeVisitPresets(ANALYSIS_VISIT_PRESETS, 750)).toEqual([16, 250, 750, 1000, 5000]);
    expect(mergeVisitPresets(ANALYSIS_VISIT_PRESETS, 5000)).toEqual([16, 250, 1000, 5000]);
  });

  it('labels default and depth bands', () => {
    expect(visitPresetLabel(5000, 5000)).toBe('Default');
    expect(visitPresetLabel(16, 5000)).toBe('Fast');
    expect(visitPresetLabel(250, 5000)).toBe('Balanced');
    expect(visitPresetLabel(1000, 5000)).toBe('Deep');
    expect(visitPresetLabel(5000)).toBe('Thorough');
  });

  it('labels the bands in the reader\'s language', async () => {
    await loadLocaleCatalog('zh-TW');
    expect(visitPresetLabel(5000, 5000, 'zh-TW')).toBe('預設');
    expect(visitPresetLabel(250, undefined, 'zh-TW')).toBe('均衡');
  });

  it('describes preset depth tradeoffs for the live selector', () => {
    expect(visitPresetDescription(16)).toMatch(/minimal waiting/i);
    expect(visitPresetDescription(250)).toMatch(/steady feedback/i);
    expect(visitPresetDescription(1000)).toMatch(/deeper reading/i);
    expect(visitPresetDescription(5000)).toMatch(/slower/i);
  });

  it('formats visit counts for compact controls', () => {
    expect(formatVisitCount(250)).toBe('250');
    expect(formatVisitCount(1000)).toBe('1k');
    expect(formatVisitCount(2500)).toBe('2.5k');
    expect(formatVisitCount(5000)).toBe('5k');
    expect(formatVisitCount(50000)).toBe('50k');
  });

  it('maps visit counts to a log slider with readable snapping', () => {
    expect(snapVisitCount(236)).toBe(240);
    expect(snapVisitCount(1260)).toBe(1300);
    expect(sliderValueToVisitCount(visitCountToSliderValue(250))).toBe(250);
    expect(sliderValueToVisitCount(Number.NaN)).toBe(16);
    expect(sliderValueToVisitCount(ANALYSIS_VISIT_SLIDER_MIN - 1)).toBe(16);
    expect(sliderValueToVisitCount(ANALYSIS_VISIT_SLIDER_MAX + 1)).toBe(50000);
    expect(visitSliderFillPercent(16)).toBeCloseTo(0);
    expect(visitSliderFillPercent(50000)).toBeCloseTo(100);
  });
});

describe('the store keeps every visit count it asks for in range', () => {
  /**
   * `Math.max(16, Math.min(x, ENGINE_MAX_VISITS))` was written out by hand
   * fourteen times in the store, and the copy driving live analysis had lost
   * its `Math.min`.
   *
   * That one mattered: `runAnalysis` caps what it will request at
   * ENGINE_MAX_VISITS, so the achieved visit count can never pass 50,000. With
   * an unbounded target -- reachable by typing a larger number into Settings,
   * whose `max` attribute only governs the spinner -- `normalizedVisits <
   * target` stayed true forever, the "settled" branch was unreachable, and the
   * loop re-ran a full search every 50ms for as long as the tab stayed open.
   */
  const s = () => useGameStore.getState();
  const tooMany = { katagoVisits: 999_999, katagoFastVisits: 999_999 };
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(() => {
    engine.requests = [];
    s().resetGame();
    s().updateSettings(tooMany);
    s().playMove(3, 3);
  });

  afterEach(() => {
    if (s().isContinuousAnalysis) s().toggleContinuousAnalysis(true);
    s().stopAnalysis();
    s().resetGame();
  });

  it('asks the engine for no more than it will search', async () => {
    useGameStore.setState({ isAnalysisMode: true });
    await s().runAnalysis({ force: true });
    expect(engine.requests).toEqual([ENGINE_MAX_VISITS]);
  });

  it('escalates live analysis toward a bounded target, and then settles', async () => {
    s().toggleContinuousAnalysis(true);
    // Doubling from the fast count reaches the engine's maximum in about a
    // dozen searches, 50ms apart.
    for (let i = 0; i < 60 && engine.requests.at(-1) !== ENGINE_MAX_VISITS; i += 1) await wait(50);
    expect(engine.requests.at(-1)).toBe(ENGINE_MAX_VISITS);
    expect(Math.max(...engine.requests)).toBe(ENGINE_MAX_VISITS);

    // Reached: nothing more to ask for.
    const settled = engine.requests.length;
    await wait(600);
    expect(engine.requests).toHaveLength(settled);
  });

  it.each(['extra', 'equalize', 'sweep', 'without-top', 'alternative'] as const)(
    'bounds what "%s" analysis asks for and says',
    async (mode) => {
      useGameStore.setState({ isAnalysisMode: true });
      await s().runAnalysis({ force: true });
      engine.requests = [];
      s().analyzeExtra(mode);
      await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
      expect(engine.requests[0]).toBeLessThanOrEqual(ENGINE_MAX_VISITS);
      const said = Number(/(\d+) visits/.exec(s().notification?.message ?? '')?.[1]);
      expect(said).toBe(engine.requests[0]);
    }
  );
});
