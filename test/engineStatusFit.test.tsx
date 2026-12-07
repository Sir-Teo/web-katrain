// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AnalysisCommandBar } from '../src/components/AnalysisCommandBar';
import { defaultUiState } from '../src/components/layout/types';
import { getEngineStatusSummary } from '../src/utils/engineStatusSummary';
import { appStylesheet, DESKTOP, PHONE, type Media } from './helpers/appStylesheet';

const sheet = await appStylesheet();
const noop = () => undefined;

/** The bar as the phone shell slots it, while the engine is still loading. */
const renderLoadingBar = () => {
  const { container } = render(
    <div className="analysis-command-bar-slot">
      <AnalysisCommandBar
        mode="analyze"
        isAnalysisMode
        statusText="Loading"
        engineDot="bg-amber-400"
        engineStatus="loading"
        engineError={null}
        engineBackend="webgpu"
        engineModelLabel="kata1-b18"
        requestedBackend="webgpu"
        modelUrl="/models/kata1-b18.bin.gz"
        winRate={null}
        scoreLead={null}
        pointsLost={null}
        analysisControls={defaultUiState().analysisControls.analyze}
        updateControls={noop}
        toggleAnalysisMode={noop}
        isGameAnalysisRunning={false}
        gameAnalysisType={null}
        gameAnalysisDone={0}
        gameAnalysisTotal={0}
        startFastGameAnalysis={noop}
        stopGameAnalysis={noop}
        onOpenGameReport={noop}
      />
    </div>,
  );
  const bar = container.querySelector('.analysis-command-bar')!;
  const detail = container.querySelector('.analysis-command-bar__status-detail');
  expect(detail?.textContent).toContain('WebGPU');
  return { bar, detail: detail! };
};

/** The status column's track: a floor that grows with the word, or a guess. */
const statusTrack = (bar: Element, media: Media) =>
  sheet.value(bar, 'grid-template-columns', media)?.match(/^(minmax\([^)]*\)|\S+)/)?.[1];

/**
 * The engine pill shows one word, and truncating it -- "Load..." -- reads as
 * breakage rather than as density. `npm run test:viewport` measures the real
 * thing; these hold the shape of the fix, which is that the column holding
 * the word is a floor rather than a fixed width.
 */
describe('the engine status word fits its column', () => {
  afterEach(cleanup);

  it('has "Loading" as the longest word it must hold', () => {
    const state = (args: Parameters<typeof getEngineStatusSummary>[0]) =>
      getEngineStatusSummary(args).stateLabel;
    const words = [
      state({ status: 'loading', requestedBackend: 'webgpu' }),
      state({ status: 'ready', requestedBackend: 'webgpu' }),
      state({ status: 'idle', requestedBackend: 'webgpu' }),
      state({ status: 'error', error: 'boom', requestedBackend: 'webgpu' }),
    ];
    expect(words).toEqual(['Loading', 'Ready', 'Idle', 'Error']);
    expect([...words].sort((a, b) => b.length - a.length)[0]).toBe('Loading');
  });

  it('sizes the phone status column to that word instead of guessing a rem', () => {
    // Fixed at 4.75rem the track left 52px for a word needing 53.8px at 390px
    // and up -- every common phone width -- and 4rem left 44px for 49.3px at
    // 360px. A floor plus auto fits the word at whatever size the tier uses.
    const { bar } = renderLoadingBar();
    expect(statusTrack(bar, PHONE)).toBe('minmax(4.75rem, auto)');
    expect(statusTrack(bar, { ...PHONE, width: 360, height: 740 })).toBe('minmax(4rem, auto)');
  });

  it('matches the shape the desktop rule already used', () => {
    const { bar } = renderLoadingBar();
    expect(statusTrack(bar, DESKTOP)).toBe('minmax(7rem, auto)');
  });

  it('still drops the backend detail before the state word on a phone', () => {
    // The word is the point of the pill; "· WebGPU" is not.
    const { detail } = renderLoadingBar();
    expect(sheet.value(detail, 'display', PHONE)).toBe('none');
    expect(sheet.value(detail, 'display', { ...PHONE, width: 641, height: 900 })).not.toBe('none');
  });
});
