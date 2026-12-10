// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibraryItem, saveLibrary } from '../src/utils/library';
import { computed, declaredStyle, installAppStylesheets, pseudoElementStyle } from './helpers/installedStylesheets';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { findBoardSurface, preloadLayout, renderLayout } from './helpers/renderLayout';

let removeSheets: () => void = () => undefined;
beforeAll(preloadLayout, 60_000);
afterEach(() => {
  cleanup();
  removeSheets();
});
// Back to a desktop window with no touch screen.
afterAll(() => installAppStylesheets()());

describe('text selection is themed everywhere, not just the dashboard', () => {
  it('states the highlight once, for the whole app', async () => {
    // It used to be .wk-dashboard-scoped, so the mobile shell, every dialog
    // and the whole review side selected in the browser's own blue over four
    // palettes that have nothing blue in them.
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    const app = await renderLayout();
    const phoneShell = app.container.firstElementChild!;
    expect(phoneShell.closest('.wk-dashboard')).toBeNull();
    for (const element of [phoneShell, document.body]) {
      expect(pseudoElementStyle(element, '::selection', 'background')).toBe('var(--ui-accent-soft)');
      expect(pseudoElementStyle(element, '::selection', 'color')).toBe('var(--ui-text)');
    }
  }, 30_000);
});

describe('a long press does not select what it is acting on', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', createFakeIdb().factory);
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('leaves library rows unselectable, as the board already is', async () => {
    // Both surfaces answer a long press with their own menu or markup; a
    // selection started by the same press leaves a highlight behind it.
    await saveLibrary([createLibraryItem('Club game', '(;GM[1]FF[4]SZ[19];B[pd])', null)]);
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    const app = await renderLayout();
    const { surface } = await findBoardSurface(app.container);
    expect(surface.closest('[data-board-snapshot="true"]')!.className.split(' ')).toContain('select-none');

    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Library' }, { timeout: 10_000 }));
    });
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('.library-tree-node[data-library-row-name="Club game"]');
      expect(found).not.toBeNull();
      return found!;
    }, { timeout: 10_000 });
    expect(computed(row, 'user-select')).toBe('none');
    expect(declaredStyle(row, '-webkit-touch-callout')).toBe('none');
  }, 30_000);

  it('costs nothing, because those rows are draggable and own their menu', async () => {
    // Neither pointer could have selected this text: a drag reorders the row
    // and a right-click opens the app's menu.
    await saveLibrary([createLibraryItem('Club game', '(;GM[1]FF[4]SZ[19];B[pd])', null)]);
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    await renderLayout();
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name: 'Library' }, { timeout: 10_000 }));
    });
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-library-row-name="Club game"]');
      expect(found).not.toBeNull();
      return found!;
    }, { timeout: 10_000 });
    expect(row.getAttribute('draggable')).toBe('true');
    expect(fireEvent.contextMenu(row)).toBe(false);
    expect(await screen.findByRole('menu', { name: 'Library actions' })).toBeTruthy();
  }, 30_000);
});
