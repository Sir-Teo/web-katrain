// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopControlBar } from '../src/components/layout/TopControlBar';
import { useGameStore } from '../src/store/gameStore';
import { describeInsertProgress } from '../src/utils/insertMode';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

/*
 * analyzeExtra('stop') halts running analysis and selfplay alike. Its only
 * caller used to be an analysis popover guarded by !isMobile inside a bar that
 * renders only on mobile, so it never appeared, and "Selfplay to end" ran with
 * no touch route to halt it. Stop, reset and clear cache now live in the phone's
 * Tools sheet.
 */

const noop = () => undefined;

const barProps = () => ({
  settings: useGameStore.getState().settings,
  updateControls: noop,
  updateSettings: noop,
  regionOfInterest: null,
  setRegionOfInterest: noop,
  isInsertMode: false,
  insertProgress: describeInsertProgress(0),
  isEditMode: false,
  isAnalysisMode: false,
  toggleAnalysisMode: noop,
  engineDot: 'bg-[var(--ui-success)]',
  viewMenuOpen: true,
  setViewMenuOpen: noop,
  analyzeExtra: vi.fn(),
  startSelectRegionOfInterest: noop,
  cancelSelectRegionOfInterest: noop,
  isSelectingRegionOfInterest: false,
  resetCurrentAnalysis: vi.fn(),
  clearAnalysisCache: vi.fn(),
  toggleInsertMode: noop,
  selfplayToEnd: vi.fn(),
  toggleContinuousAnalysis: noop,
  makeAiMove: noop,
  rotateBoard: noop,
  toggleTeachMode: noop,
  isTeachMode: false,
  isGameAnalysisRunning: false,
  gameAnalysisType: null,
  startQuickGameAnalysis: noop,
  startFastGameAnalysis: noop,
  stopGameAnalysis: noop,
  setIsGameAnalysisOpen: noop,
  setIsGameReportOpen: noop,
  onOpenTsumegoFrame: noop,
  onOpenMenu: noop,
  onQuickNewGame: noop,
  onNewGame: noop,
  onSaveSgf: noop,
  onSaveToLibrary: noop,
  onLoadSgf: noop,
  onCopySgf: noop,
  onPasteSgf: noop,
  onScanBoard: noop,
  onSettings: noop,
  onCommandPalette: noop,
  onKeyboardHelp: noop,
  onAbout: noop,
  isMobile: true,
});

/** The Game Control section's actions, by their visible name. */
const gameActions = (container: HTMLElement) => {
  const section = container.querySelector('[data-mobile-tools-section="game"]');
  expect(section, 'the Tools sheet has a Game Control section').not.toBeNull();
  return [...section!.querySelectorAll<HTMLButtonElement>('button')].map((button) => ({
    name: button.querySelector('.text-sm')?.textContent ?? '',
    button,
  }));
};

const action = (container: HTMLElement, name: string) => {
  const found = gameActions(container).find((entry) => entry.name === name);
  expect(found, name).toBeDefined();
  return found!.button;
};

beforeEach(() => {
  window.localStorage.clear();
  act(() => useGameStore.getState().resetGame());
});
afterEach(() => {
  cleanup();
  resetViewport();
});

describe('mobile analysis actions', () => {
  it('offers stop, reset and clear cache in the phone\'s Tools sheet, with selfplay just before stop', async () => {
    setViewport(390, 844);
    const { container } = await renderLayout();
    const tools = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.getAttribute('aria-label') === 'Tools');
    expect(tools, 'the phone header has a Tools button').toBeDefined();
    await act(async () => {
      fireEvent.click(tools!);
    });
    await flushFrames();

    const names = gameActions(container).map((entry) => entry.name);
    expect(names).toEqual(expect.arrayContaining(['Selfplay to end', 'Stop analysis', 'Reset analysis', 'Clear cache']));
    // Selfplay sits next to the control that stops it.
    expect(names.indexOf('Selfplay to end')).toBeLessThan(names.indexOf('Stop analysis'));

    // Nothing is running on a fresh board, so there is nothing to stop, reset or clear.
    expect(action(container, 'Stop analysis').disabled).toBe(true);
    expect(action(container, 'Stop analysis').title).toBe('No analysis is running');
    expect(action(container, 'Reset analysis').disabled).toBe(true);
    expect(action(container, 'Clear cache').disabled).toBe(true);

    // The analysis popover it replaced is gone.
    expect(container.querySelector('[data-top-actions-menu]')).toBeNull();
    expect(container.querySelector('[title="Analysis actions"]')).toBeNull();
  }, 30_000);

  it('stops analysis and selfplay alike', () => {
    const props = barProps();
    const { container, rerender } = render(createElement(TopControlBar, props));
    expect(action(container, 'Stop analysis').disabled).toBe(true);

    rerender(createElement(TopControlBar, { ...props, canStopAnalysis: true }));
    expect(action(container, 'Stop analysis').title).toBe('Stop the current analysis');
    fireEvent.click(action(container, 'Selfplay to end'));
    expect(props.selfplayToEnd).toHaveBeenCalledTimes(1);
    fireEvent.click(action(container, 'Stop analysis'));
    expect(props.analyzeExtra).toHaveBeenCalledWith('stop');
  });

  it('resets the position\'s analysis, the other action with no touch route', () => {
    const props = barProps();
    const { container, rerender } = render(createElement(TopControlBar, props));
    expect(action(container, 'Reset analysis').disabled).toBe(true);
    expect(action(container, 'Reset analysis').title).toBe('This position has no analysis');

    rerender(createElement(TopControlBar, { ...props, canResetAnalysis: true }));
    fireEvent.click(action(container, 'Reset analysis'));
    expect(props.resetCurrentAnalysis).toHaveBeenCalledTimes(1);
  });

  it('clears the cache, which had no touch route either', () => {
    const props = barProps();
    const { container, rerender } = render(createElement(TopControlBar, { ...props, isGameAnalysisRunning: true }));
    expect(action(container, 'Clear cache').disabled).toBe(true);
    expect(action(container, 'Clear cache').title).toBe('Stop game analysis before clearing the cache');

    rerender(createElement(TopControlBar, { ...props, canClearAnalysisCache: true }));
    fireEvent.click(action(container, 'Clear cache'));
    expect(props.clearAnalysisCache).toHaveBeenCalledTimes(1);
  });
});
