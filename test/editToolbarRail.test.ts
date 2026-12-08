// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { appStylesheet, DESKTOP } from './helpers/appStylesheet';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();
const wide = { ...DESKTOP, containers: { boardcol: 1100 } };

const find = (selector: string) =>
  waitFor(() => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`no ${selector}`);
    return element;
  });

describe('desktop edit palette rail', () => {
  beforeEach(async () => {
    await freshTab();
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[19])')));
    await renderApp();
    act(() => useGameStore.getState().toggleEditMode());
  });
  afterEach(cleanup);

  it('anchors the rail to the stage when the library column is collapsed', async () => {
    // --library-w is the library's width when showing, not the width it
    // occupies: the grid gives that column 0px while collapsed, but the
    // variable keeps its full value. Offsetting by it pushed the palette a
    // library's width right, over columns A-D -- 76 intersections that could
    // not be clicked in the one mode built for placing stones.
    expect((await find('.wk-dashboard')).dataset.library).toBe('closed');
    expect(sheet.value(await find('.edit-toolbar-panel--docked'), 'left', wide)).toBe('16px');
  });

  it('still offsets past the library while it is showing', async () => {
    fireEvent.click(await find('button[aria-label="Library"]'));
    await waitFor(() => expect(document.querySelector<HTMLElement>('.wk-dashboard')?.dataset.library).toBe('open'));
    expect(sheet.value(await find('.edit-toolbar-panel--docked'), 'left', wide)).toBe('calc(var(--library-w) + 16px)');
  });

  it('keeps the stage reserving a rail for it', async () => {
    const stage = await find('.wk-dashboard .board-stage');
    expect(sheet.value(stage, 'padding-left', wide)).toBe('calc(var(--stage-pad) + 184px)');

    act(() => useGameStore.getState().toggleEditMode());
    await waitFor(() => expect(document.querySelector('.edit-toolbar-docked--active')).toBeNull());
    expect(sheet.value(stage, 'padding-left', wide)).not.toContain('184px');
  });
});
