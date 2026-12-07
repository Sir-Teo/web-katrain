// @vitest-environment happy-dom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { appStylesheet, DESKTOP, PHONE, type StyleQuery } from './helpers/appStylesheet';
import { freshTab, PHONE_VIEWPORT, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const sheet = await appStylesheet();

const SPIN_BUTTONS = ['::-webkit-outer-spin-button', '::-webkit-inner-spin-button'];

/** Whether the field shows the browser's up/down arrows. */
const showsSteppers = (input: Element, media: StyleQuery) =>
  SPIN_BUTTONS.some((pseudo) => sheet.value(input, '-webkit-appearance', { ...media, pseudo }) !== 'none')
  || sheet.value(input, 'appearance', media) !== 'textfield';

const find = async (selector: string) =>
  waitFor(() => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`no ${selector}`);
    return element;
  });

describe('compact numeric editors', () => {
  beforeEach(async () => {
    await freshTab();
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9];B[cc](;W[gg];B[cg])(;W[ee]))')));
    act(() => useGameStore.getState().navigateToMove(3));
  });
  afterEach(cleanup);

  it('hides the steppers on the desktop move counter', async () => {
    await renderApp();
    const input = await find('.wk-dashboard .move-counter input');
    expect(input.getAttribute('type')).toBe('number');
    expect(showsSteppers(input, DESKTOP)).toBe(false);
  });

  it('hides them on the phone move and branch editors', async () => {
    await renderApp(PHONE_VIEWPORT);

    fireEvent.click(await find('button[aria-label^="Move 3 of 3"]'));
    expect(showsSteppers(await find('input[type="number"][aria-label="Move number"]'), PHONE)).toBe(false);

    fireEvent.click(await find('#mobile-tab-tree'));
    fireEvent.click(await find('.panel-toolbar button[title^="Set branch number"]'));
    expect(showsSteppers(await find('.panel-toolbar input[aria-label="Branch number"]'), PHONE)).toBe(false);
  });

  it('leaves every other number field its steppers', () => {
    // A global rule took them from the fields where a value is nudged, such
    // as komi or visits.
    document.body.insertAdjacentHTML('beforeend', '<div class="ui-panel"><input type="number" aria-label="Komi"></div>');
    expect(showsSteppers(document.querySelector('input[aria-label="Komi"]')!, DESKTOP)).toBe(true);
  });
});
