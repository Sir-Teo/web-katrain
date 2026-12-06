import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { normalizeStoredSettings } from '../src/store/settingsPersistence';
import { layoutSource } from './helpers/sourceFiles';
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
  it('has every shell read the one table instead of its own copy', () => {
    const dashboard = readFileSync('src/components/dashboard/DesktopDashboard.tsx', 'utf8');
    const rightPanel = readFileSync('src/components/layout/RightPanel.tsx', 'utf8');
    const layout = layoutSource();

    expect(dashboard).toContain('getLayoutSurfaces(settings.layoutPreset)');
    expect(dashboard).toContain('surfaces.navSkipButtons');
    expect(dashboard).toContain('surfaces.navRotate');
    // A chip comes back while its mode is on, so Simple never hides the way out.
    expect(dashboard).toContain('(surfaces.boardToolChips || isSelectingRegionOfInterest)');
    expect(dashboard).toContain('(surfaces.boardToolChips || isInsertMode)');
    expect(rightPanel).toContain('getLayoutSurfaces(state.settings.layoutPreset)');
    expect(layout).toContain('modeActionsInline={getLayoutSurfaces(settings.layoutPreset).inlineModeActions}');
  });

  it('puts the switch in Settings and in the command palette', () => {
    const settingsModal = readFileSync('src/components/SettingsModal.tsx', 'utf8');
    const layout = layoutSource();

    expect(settingsModal).toContain('htmlFor="settings-layout-preset"');
    expect(settingsModal).toContain('id="settings-layout-preset"');
    expect(layout).toContain("id: 'toggle-layout-preset'");
  });
});
