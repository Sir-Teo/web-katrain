// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AnalysisCommandBar } from '../src/components/AnalysisCommandBar';
import { CommandPaletteModal, type CommandPaletteCommand } from '../src/components/CommandPaletteModal';
import { defaultUiState } from '../src/components/layout/types';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';

// The viewport sweep's own configuration, not the app's source: these say
// which dialogs the browser check opens.
const sweep = readFileSync('scripts/check-viewports.mjs', 'utf8');

/**
 * The sweep's modal smoke list is what proves a dialog opens, carries a close
 * control and clears the touch floor. It held five of the app's dialogs, so
 * the rest of them had never been measured at any viewport. Adding two found
 * a 20px slider and eighteen 38px rows on the first run.
 */
describe('the sweep smoke-tests the dialogs behind the two commonest shortcuts', () => {
  it('opens the command palette and the re-analysis dialog', () => {
    for (const [name, selector, closeLabel] of [
      ['command palette', 'command-palette-title', 'Close command palette'],
      ['game re-analysis', 'game-analysis-title', 'Close game analysis'],
    ]) {
      expect(sweep, name).toContain(`name: '${name}',`);
      expect(sweep, name).toContain(`selector: '[aria-labelledby="${selector}"]',`);
      expect(sweep, name).toContain(`closeLabel: '${closeLabel}',`);
    }
  });

  it('opens each one the way a user does', () => {
    expect(sweep).toContain("dispatchShortcut('k', { ctrlKey: true });");
    expect(sweep).toContain("dispatchShortcut('F2');");
  });

  it('leaves out the one shortcut that would change the board', () => {
    // A smoke pass runs at eight viewports on a live game. New game asks a
    // question about the game on the board, so it stays out of this list.
    expect(sweep).not.toContain("name: 'new game',");
  });
});

describe('the targets those two dialogs put under a finger', () => {
  const touch = (on: boolean) => {
    if (on) Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    else delete (window.navigator as { maxTouchPoints?: number }).maxTouchPoints;
  };
  let removeStylesheets: (() => void) | null = null;
  afterEach(() => {
    cleanup();
    removeStylesheets?.();
    removeStylesheets = null;
    touch(false);
  });

  /** The rendered depth slider's height, in px. */
  const sliderHeight = (onTouchScreen: boolean) => {
    touch(onTouchScreen);
    removeStylesheets = applyAppStylesheets();
    const view = render(createElement(AnalysisCommandBar, commandBarProps));
    fireEvent.click(view.container.querySelector('[data-analysis-live-depth="true"]')!);
    const slider = document.querySelector<HTMLInputElement>('.analysis-command-bar__depth-slider');
    expect(slider, 'the depth popover holds the slider').not.toBeNull();
    const height = getComputedStyle(slider!).height;
    cleanup();
    removeStylesheets();
    removeStylesheets = null;
    touch(false);
    return height.endsWith('rem') ? Number.parseFloat(height) * 16 : Number.parseFloat(height);
  };

  it('gives the analysis depth slider a box a pointer can hit', () => {
    // The track is 4px and the thumb 14px, both drawn by their own rules; the
    // input's own height is the whole hit area. 1.25rem was 20px, under the
    // 24px of WCAG 2.2 SC 2.5.8.
    expect(sliderHeight(false)).toBeGreaterThanOrEqual(24);
  });

  it('raises it to the touch floor where a finger drags it', () => {
    expect(sliderHeight(true)).toBe(44);
  });

  it('floors the command palette rows at 44px on a touch screen', () => {
    // px-3 py-2 around one line of label measured 38px at 768x1024. The floor
    // keys off the attribute the palette writes on each row.
    const rowHeights = (onTouchScreen: boolean) => {
      touch(onTouchScreen);
      removeStylesheets = applyAppStylesheets();
      render(createElement(CommandPaletteModal, { commands: COMMANDS, onClose: () => undefined }));
      const rows = [...document.querySelectorAll('[role="listbox"] [role="option"]')];
      expect(rows.length, 'the palette lists the commands').toBe(COMMANDS.length);
      const heights = rows.map((row) => getComputedStyle(row).minHeight);
      cleanup();
      removeStylesheets();
      removeStylesheets = null;
      touch(false);
      return heights;
    };
    expect(rowHeights(true).every((height) => height === '44px')).toBe(true);
    expect(rowHeights(false).some((height) => height === '44px')).toBe(false);
  });
});

const noop = () => undefined;
const commandBarProps = {
  mode: 'analyze' as const, isAnalysisMode: true, statusText: 'Ready', engineDot: 'bg-green-400',
  engineStatus: 'ready' as const, engineError: null, engineBackend: 'webgpu', engineModelLabel: 'kata1-b18',
  requestedBackend: 'webgpu', modelUrl: '/models/kata1-b18.bin.gz', winRate: null, scoreLead: null, pointsLost: null,
  analysisControls: defaultUiState().analysisControls.analyze, updateControls: noop, toggleAnalysisMode: noop,
  isGameAnalysisRunning: false, gameAnalysisType: null, gameAnalysisDone: 0, gameAnalysisTotal: 0,
  startFastGameAnalysis: noop, stopGameAnalysis: noop, onOpenGameReport: noop,
  analysisExperienceOverride: 'pro' as const,
};
const COMMANDS: CommandPaletteCommand[] = [
  { id: 'open-settings', label: 'Open settings', category: 'App', run: noop },
  { id: 'rotate-board', label: 'Rotate board', category: 'Board', run: noop },
];
