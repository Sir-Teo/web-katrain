// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { appStylesheet, DESKTOP } from './helpers/appStylesheet';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();

describe('desktop dashboard large density', () => {
  beforeAll(async () => {
    await freshTab();
    useGameStore.getState().updateSettings({ uiDensity: 'compact' });
    await renderApp();
  });
  afterAll(cleanup);

  const element = (selector: string) => {
    const found = document.querySelector(selector);
    if (!found) throw new Error(`no ${selector} on the dashboard`);
    return found;
  };
  const wide = { ...DESKTOP, containers: { boardcol: 1100 } };

  it('honors the large density preference without changing the default scale', () => {
    const dashboard = element('.wk-dashboard');
    const iconButton = element('.wk-dashboard .iconbtn');
    const navButton = element('.wk-dashboard .navbtn:not(.navbtn-pair)');
    expect(sheet.value(dashboard, 'font-size', wide)).not.toBe('15px');
    expect(sheet.value(iconButton, 'width', wide)).toBe('32px');

    act(() => useGameStore.getState().updateSettings({ uiDensity: 'large' }));
    expect(document.documentElement.dataset.uiDensity).toBe('large');

    expect(sheet.value(dashboard, 'font-size', wide)).toBe('15px');
    expect(sheet.value(iconButton, 'width', wide)).toBe('38px');
    expect(sheet.value(element('.wk-dashboard .tbtn'), 'min-height', wide)).toBe('38px');
    expect(sheet.value(element('.wk-dashboard .pbtn'), 'min-height', wide)).toBe('34px');
    expect(sheet.value(navButton, 'height', wide)).toBe('38px');
    expect(sheet.value(navButton, 'width', wide)).toBe('38px');
  });

  it('narrows the large nav buttons with the rail tier, raised to 880px', () => {
    // Kept in step with the nav-rail tier, raised to 880px after measuring
    // that the rail needs 865px once those rules stop applying.
    act(() => useGameStore.getState().updateSettings({ uiDensity: 'large' }));
    const navButton = element('.wk-dashboard .navbtn:not(.navbtn-pair)');
    expect(sheet.value(navButton, 'width', { ...DESKTOP, containers: { boardcol: 880 } })).toBe('30px');
    expect(sheet.value(navButton, 'width', { ...DESKTOP, containers: { boardcol: 881 } })).toBe('38px');
  });
});
