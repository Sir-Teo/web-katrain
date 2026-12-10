// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnalysisPanel } from '../src/components/AnalysisPanel';
import { CandidatePvTiles } from '../src/components/CandidatePvTiles';
import { defaultUiState } from '../src/components/layout/types';
import { useGameStore } from '../src/store/gameStore';
import {
  evalColorToCss,
  getKaTrainEvalColors,
  KATRAIN_EVAL_COLORS_BY_THEME,
} from '../src/utils/katrainTheme';
import { loadReviewedGameIntoStore } from './helpers/storeGame';

const noop = () => undefined;
const analysisPanelProps = {
  analysisControls: defaultUiState().analysisControls.analyze,
  updateControls: noop,
  statusText: 'Ready',
  engineDot: 'bg-green-400',
  engineMeta: 'Ready · WebGPU',
  engineMetaTitle: 'Ready',
  engineStatus: 'ready' as const,
  engineError: null,
  engineBackend: 'webgpu',
  engineModelLabel: 'kata1-b18',
  requestedBackend: 'webgpu',
  modelUrl: '/models/kata1-b18.bin.gz',
  isGameAnalysisRunning: false,
  gameAnalysisType: null,
  gameAnalysisDone: 0,
  gameAnalysisTotal: 0,
  startQuickGameAnalysis: noop,
  startFastGameAnalysis: noop,
  stopGameAnalysis: noop,
  clearAnalysisCache: noop,
  analysisCacheSize: 0,
  onOpenGameAnalysis: noop,
  onOpenGameReport: noop,
  currentMoveNumber: 0,
  winRate: null,
  scoreLead: null,
  pointsLost: null,
  analysisExperienceOverride: 'pro' as const,
};

describe('move-quality colours', () => {
  it('are KaTrain 0..1 channels, which CSS cannot read directly', () => {
    for (const table of Object.values(KATRAIN_EVAL_COLORS_BY_THEME)) {
      for (const colour of table) {
        for (const channel of colour) {
          expect(channel).toBeGreaterThanOrEqual(0);
          expect(channel).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('convert to a CSS colour on the 0..255 scale', () => {
    const [blunder] = getKaTrainEvalColors('theme:normal');

    // Read straight into `rgb()` these channels round to nothing: the blunder
    // colour rendered as pure black, and so did every other one. That is what
    // the candidate PV tiles were drawing before this helper existed.
    expect(evalColorToCss(blunder!)).toBe('rgba(114, 33, 107, 1)');
    expect(evalColorToCss(blunder!, 0.5)).toBe('rgba(114, 33, 107, 0.5)');
  });

});

describe('the components that draw them', () => {
  // Read straight into `rgb()` the 0..1 channels round to nothing, and every
  // colour drew as black; each place that draws one goes through the helper.
  const blunderRgb = /114,\s*33,\s*107/;

  beforeEach(() => {
    act(() => {
      useGameStore.getState().resetGame();
      useGameStore.setState((state) => ({ isAnalysisMode: false, settings: { ...state.settings, trainerTheme: 'theme:normal' } }));
      loadReviewedGameIntoStore();
      // A position whose candidates span the scale: the engine's move and a blunder.
      const node = useGameStore.getState().currentNode;
      const moves = node.analysis!.moves;
      node.analysis = { ...node.analysis!, moves: [{ ...moves[0]!, pointsLost: 0 }, { ...moves[0]!, x: 3, y: 3, order: 1, pointsLost: 20 }] };
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
    });
  });
  afterEach(cleanup);

  it('colour the candidate tiles on the scale', () => {
    const { container } = render(createElement(CandidatePvTiles, { pinnedKey: null, onPin: () => undefined }));
    const dots = [...container.querySelectorAll<HTMLElement>('.candidate-pv-tile span[aria-hidden="true"]')];
    expect(dots).toHaveLength(2);
    expect(dots[1]!.style.backgroundColor).toMatch(blunderRgb);
    for (const dot of dots) expect(dot.style.backgroundColor).not.toMatch(/^rgba?\(0,\s*0,\s*0\b/);
  });

  it('colour the analysis legend on the scale', () => {
    const { container } = render(createElement(AnalysisPanel, analysisPanelProps));
    fireEvent.click(container.querySelector('[aria-label="Show analysis legend"]')!);
    const legend = container.querySelector('#analysis-quality-legend')!;
    const swatches = [...legend.querySelectorAll<HTMLElement>('[style]')].map((el) => el.style.background);
    expect(swatches[0]).toMatch(blunderRgb);
    expect(new Set(swatches).size).toBeGreaterThanOrEqual(6);
    for (const swatch of swatches) expect(swatch).not.toMatch(/^rgba?\(0,\s*0,\s*0\b/);
  });
});
