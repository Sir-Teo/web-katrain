// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import {
  SETTINGS_STORAGE_KEY,
  defaultSettings,
  loadStoredSettings,
  normalizeStoredSettings,
} from '../src/store/settingsPersistence';
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT, freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

afterEach(async () => {
  cleanup();
  useGameStore.getState().updateSettings({ analysisExperience: 'coach' });
  await freshTab();
});

const detail = () => screen.getByRole('group', { name: 'Analysis detail' });
const pressed = () =>
  within(detail()).getAllByRole('button').find((button) => button.getAttribute('aria-pressed') === 'true')?.textContent;

describe('analysis experience disclosure', () => {
  it('shares one persisted Coach and Pro choice across desktop and mobile shells', async () => {
    expect(defaultSettings.analysisExperience).toBe('coach');
    await freshTab();
    await renderApp(DESKTOP_VIEWPORT);
    expect(pressed()).toBe('Coach');

    await act(async () => {
      fireEvent.click(within(detail()).getByRole('button', { name: 'Pro' }));
    });
    expect(useGameStore.getState().settings.analysisExperience).toBe('pro');
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}').analysisExperience).toBe('pro');
    expect(pressed()).toBe('Pro');
    cleanup();

    // The phone shows the same control in its Review tab, already on Pro.
    await renderApp(PHONE_VIEWPORT);
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Review' }));
    });
    expect(pressed()).toBe('Pro');
    await act(async () => {
      fireEvent.click(within(detail()).getByRole('button', { name: 'Coach' }));
    });
    expect(useGameStore.getState().settings.analysisExperience).toBe('coach');
  }, 30_000);

  it('rejects corrupt stored disclosure values', () => {
    expect(normalizeStoredSettings({ analysisExperience: 'expert' })).not.toHaveProperty('analysisExperience');
    expect(normalizeStoredSettings({ analysisExperience: 'pro' })).toHaveProperty('analysisExperience', 'pro');

    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...defaultSettings, analysisExperience: 42 }));
    expect(loadStoredSettings()).not.toHaveProperty('analysisExperience');
  });
});
