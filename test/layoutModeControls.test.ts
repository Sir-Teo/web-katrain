// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultUiState } from '../src/components/layout/types';
import { useGameStore } from '../src/store/gameStore';
import { renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

vi.setConfig({ testTimeout: 30_000 });

const settings = () => useGameStore.getState().settings;
const modeTab = (name: 'Play' | 'Review') => screen.getByRole('button', { name });

beforeEach(() => {
  window.localStorage.clear();
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({ isAnalysisMode: false });
  });
  setViewport(1280, 800);
});
afterEach(() => {
  cleanup();
  resetViewport();
});

describe('layout mode controls', () => {
  it('applies each mode its own analysis overlays, and remembers a change made in one', async () => {
    await renderLayout();
    const defaults = defaultUiState().analysisControls;

    fireEvent.click(modeTab('Play'));
    expect(settings().analysisShowHints).toBe(defaults.play.analysisShowHints);
    expect(settings().analysisShowOwnership).toBe(defaults.play.analysisShowOwnership);

    fireEvent.click(modeTab('Review'));
    expect(settings().analysisShowHints).toBe(defaults.analyze.analysisShowHints);
    expect(settings().analysisShowOwnership).toBe(defaults.analyze.analysisShowOwnership);

    // A change made while reviewing stays put: applying the mode's controls is
    // for the switch, not for every render after it.
    act(() => useGameStore.getState().updateSettings({ analysisShowOwnership: !defaults.analyze.analysisShowOwnership }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(settings().analysisShowOwnership).toBe(!defaults.analyze.analysisShowOwnership);

    // Play gets its own back, and Review returns with the change.
    fireEvent.click(modeTab('Play'));
    expect(settings().analysisShowOwnership).toBe(defaults.play.analysisShowOwnership);
    fireEvent.click(modeTab('Review'));
    expect(settings().analysisShowOwnership).toBe(!defaults.analyze.analysisShowOwnership);
  });
});
