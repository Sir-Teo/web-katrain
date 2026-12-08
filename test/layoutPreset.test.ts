// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SettingsModal } from '../src/components/SettingsModal';
import { useDialogStore } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { normalizeStoredSettings } from '../src/store/settingsPersistence';
import { renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import {
  DEFAULT_LAYOUT_PRESET,
  getLayoutSurfaces,
  isLayoutPreset,
  LAYOUT_PRESETS,
} from '../src/utils/layoutPreset';

describe('layout presets', () => {
  it('defaults to Pro, for existing players and for anyone who skips the question', () => {
    expect(DEFAULT_LAYOUT_PRESET).toBe('pro');
    expect(useGameStore.getState().settings.layoutPreset).toBe('pro');
    expect(LAYOUT_PRESETS).toEqual(['simple', 'pro']);
  });

  it('keeps Pro exactly the layout the app had before presets existed', () => {
    expect(getLayoutSurfaces('pro')).toEqual({
      // The desktop sidebar's long-standing defaults: game info closed,
      // everything else open.
      dashboardSections: { gameinfo: false, tree: true, analysis: true, candidates: true, notes: true },
      navSkipButtons: true,
      navRotate: true,
      boardToolChips: true,
      inlineModeActions: true,
      reviewDetailSections: true,
      analysisShortcuts: true,
      headerPowerTools: true,
      advancedOverlayToggles: true,
    });
  });

  it('has Simple tuck away the dense surfaces but keep the coach’s panel open', () => {
    const simple = getLayoutSurfaces('simple');

    expect(simple.dashboardSections).toEqual({
      gameinfo: false,
      tree: false,
      analysis: true,
      candidates: false,
      notes: false,
    });
    expect(simple.navSkipButtons).toBe(false);
    expect(simple.navRotate).toBe(false);
    expect(simple.boardToolChips).toBe(false);
    // "Review game" is Simple's one way into analysis.
    expect(simple.analysisShortcuts).toBe(false);
    expect(simple.inlineModeActions).toBe(false);
    expect(simple.reviewDetailSections).toBe(false);
    // Simple and Pro had the same top bar and the same overlay chips.
    expect(simple.headerPowerTools).toBe(false);
    expect(simple.advancedOverlayToggles).toBe(false);
  });

  it('falls back to Pro for anything it does not recognise, so a bad value never hides tools', () => {
    for (const value of [undefined, null, '', 'SIMPLE', 'beginner', 1, {}]) {
      expect(getLayoutSurfaces(value)).toBe(getLayoutSurfaces('pro'));
      expect(isLayoutPreset(value)).toBe(false);
    }
    expect(isLayoutPreset('simple')).toBe(true);
    expect(isLayoutPreset('pro')).toBe(true);
  });

  it('returns the same frozen object each time, so store selectors stay stable', () => {
    expect(getLayoutSurfaces('simple')).toBe(getLayoutSurfaces('simple'));
    expect(getLayoutSurfaces('pro')).toBe(getLayoutSurfaces('pro'));
    expect(Object.isFrozen(getLayoutSurfaces('simple'))).toBe(true);
    expect(Object.isFrozen(getLayoutSurfaces('pro').dashboardSections)).toBe(true);
  });
});

describe('stored layout preset', () => {
  it('keeps a valid stored preset', () => {
    expect(normalizeStoredSettings({ layoutPreset: 'simple' })?.layoutPreset).toBe('simple');
    expect(normalizeStoredSettings({ layoutPreset: 'pro' })?.layoutPreset).toBe('pro');
  });

  it('drops an invalid one so the default takes over', () => {
    for (const layoutPreset of ['beginner', 3, null, ['simple']]) {
      const settings = normalizeStoredSettings({ layoutPreset, soundEnabled: false });
      expect(settings).not.toBeNull();
      expect(settings).not.toHaveProperty('layoutPreset');
      expect(settings?.soundEnabled).toBe(false);
    }
  });

  it('leaves settings saved before presets existed without one, so they load as Pro', () => {
    const settings = normalizeStoredSettings({ soundEnabled: false, analysisExperience: 'coach' });
    expect(settings).not.toHaveProperty('layoutPreset');
    expect({ ...useGameStore.getState().settings, ...settings }.layoutPreset).toBe('pro');
  });
});

describe('layout preset wiring', () => {
  const setPreset = (layoutPreset: 'simple' | 'pro') => act(() => useGameStore.getState().updateSettings({ layoutPreset }));
  const button = (name: string) => screen.queryByRole('button', { name });

  beforeEach(() => {
    window.localStorage.clear();
    act(() => {
      useGameStore.getState().resetGame();
      useGameStore.setState({ isAnalysisMode: false, isSelectingRegionOfInterest: false, isInsertMode: false });
    });
    setPreset('pro');
  });
  afterEach(() => {
    cleanup();
    act(() => useDialogStore.setState({ stack: [] }));
    resetViewport();
  });

  it('has the desktop shell follow the table', async () => {
    setViewport(1280, 800);
    await renderLayout();
    expect(button('Back 10')).not.toBe(null);
    expect(button('Forward 10')).not.toBe(null);
    expect(button('Rotate board')).not.toBe(null);
    expect(screen.queryByTitle('Select a board region to analyze')).not.toBe(null);

    setPreset('simple');
    expect(button('Back 10')).toBe(null);
    expect(button('Forward 10')).toBe(null);
    expect(button('Rotate board')).toBe(null);
    expect(screen.queryByTitle('Select a board region to analyze')).toBe(null);

    // A chip comes back while its mode is on, so Simple never hides the way out.
    act(() => useGameStore.getState().startSelectRegionOfInterest());
    expect(screen.queryByTitle('Select a board region to analyze')).not.toBe(null);
  }, 30_000);

  it('has the phone shell follow the table', async () => {
    setViewport(390, 844);
    const { container } = await renderLayout();
    // Pro keeps Edit and Score on the strip; Simple keeps them in the More sheet.
    expect(container.querySelector('.mobile-bottom-mode-actions')).not.toBe(null);
    setPreset('simple');
    expect(container.querySelector('.mobile-bottom-mode-actions')).toBe(null);
    fireEvent.click(screen.getByRole('button', { name: /More controls/ }));
    expect(container.querySelector('.mobile-bottom-overflow-mode-actions--shown')).not.toBe(null);
  }, 30_000);

  it('has the phone review panel follow the table', async () => {
    setViewport(390, 844);
    await renderLayout();
    fireEvent.click(screen.getByRole('tab', { name: /Review/ }));
    // "Review game" is Simple's one way into analysis; Pro keeps the shortcuts.
    expect(screen.queryByTitle('Run a quick policy graph pass')).not.toBe(null);
    setPreset('simple');
    expect(screen.queryByTitle('Run a quick policy graph pass')).toBe(null);
  }, 30_000);

  it('puts the switch in Settings', () => {
    render(createElement(SettingsModal, { onClose: () => undefined }));
    const select = screen.getByLabelText('Layout') as HTMLSelectElement;
    expect(select.value).toBe('pro');
    fireEvent.change(select, { target: { value: 'simple' } });
    expect(useGameStore.getState().settings.layoutPreset).toBe('simple');
  });

  it('puts the switch in the command palette', async () => {
    setViewport(1280, 800);
    await renderLayout();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const item = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-command-palette-item="toggle-layout-preset"]');
      if (!found) throw new Error('the palette has no layout switch');
      return found;
    }, { timeout: 10_000 });
    expect(item.textContent).toContain('Switch to the Simple layout');
    fireEvent.click(item);
    expect(useGameStore.getState().settings.layoutPreset).toBe('simple');
  }, 30_000);
});
