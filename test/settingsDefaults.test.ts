import { describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { DEFAULT_KATAGO_VISITS, normalizeStoredSettings } from '../src/store/settingsPersistence';

describe('settings defaults', () => {
  it('defaults full-strength KataGo visits to 5000', () => {
    expect(DEFAULT_KATAGO_VISITS).toBe(5000);
    expect(useGameStore.getState().settings.katagoVisits).toBe(5000);
  });

  it('enables gamepad review navigation by default', () => {
    expect(useGameStore.getState().settings.gamepadNavigation).toBe(true);
  });

  it('enables touch haptics by default when the browser supports them', () => {
    expect(useGameStore.getState().settings.hapticFeedback).toBe(true);
  });

  it('enables fuzzy stone placement by default', () => {
    expect(useGameStore.getState().settings.fuzzyStonePlacement).toBe(true);
  });
});

describe('stored settings', () => {
  it('drops stored values of the wrong type instead of crashing the UI on them', () => {
    const settings = normalizeStoredSettings({
      humanSlProfile: null,
      humanSlBotStyle: 7,
      aiStrategy: 'nope',
      analysisPolicySource: 3,
      teachNumUndoPrompts: 'abc',
      showCoordinates: 'yes',
      katagoVisits: 800,
    });
    expect(settings).toEqual({ katagoVisits: 800 });
  });
});

