// @vitest-environment happy-dom
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { appStylesheet, DESKTOP } from './helpers/appStylesheet';
import { analyzeCurrentPosition, freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();

describe('command bar metric qualifiers', () => {
  let qualifier: HTMLElement;

  beforeAll(async () => {
    await freshTab();
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[19];B[pd])')));
    await analyzeCurrentPosition();
    await renderApp();
    // "White favored" and the like, under the win-rate figure.
    qualifier = await waitFor(() => {
      const sub = document.querySelector<HTMLElement>('.wk-dashboard .cb-metric .sub');
      if (!sub) throw new Error('the command bar shows no qualifier');
      return sub;
    });
  });
  afterAll(cleanup);

  it('shows them while the board column is wide', () => {
    expect(document.querySelector<HTMLElement>('.wk-dashboard')?.dataset.layout).toBe('wide');
    expect(sheet.value(qualifier, 'display', { ...DESKTOP, containers: { boardcol: 1100 } })).not.toBe('none');
  });

  it('sheds on a narrow board column, not just a narrow viewport', () => {
    // There was already a rule dropping these at data-layout="compact", but
    // layout mode reads the viewport: opening the library at 1440px squeezed the
    // column to 802px and truncated "White favored" to "White f...".
    expect(sheet.value(qualifier, 'display', { ...DESKTOP, containers: { boardcol: 1000 } })).toBe('none');
    expect(sheet.value(qualifier, 'display', { ...DESKTOP, containers: { boardcol: 802 } })).toBe('none');
  });

  it('keeps the viewport-based rule as well', () => {
    // The two cover different things: one a small screen, one a squeezed column.
    const dashboard = document.querySelector<HTMLElement>('.wk-dashboard')!;
    dashboard.dataset.layout = 'compact';
    try {
      expect(sheet.value(qualifier, 'display', { ...DESKTOP, width: 1024, containers: { boardcol: 1100 } })).toBe('none');
    } finally {
      dashboard.dataset.layout = 'wide';
    }
  });
});
