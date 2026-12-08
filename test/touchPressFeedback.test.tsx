// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibraryItem, saveLibrary } from '../src/utils/library';
import { declaredStyle, installAppStylesheets } from './helpers/installedStylesheets';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

let removeSheets: () => void = () => undefined;
afterEach(() => {
  cleanup();
  removeSheets();
});
// Back to a desktop window with no touch screen.
afterAll(() => installAppStylesheets()());

const controls = () => {
  render(
    <div>
      <button type="button">Plain</button>
      <button type="button" disabled>Off</button>
      <div role="button" tabIndex={0}>Row</div>
      <div role="button" tabIndex={0} aria-disabled="true">Dead row</div>
      <div role="tab" tabIndex={0}>Tab</div>
      <div role="menuitem" tabIndex={-1}>Item</div>
    </div>
  );
  const by = (name: string) => screen.getByText(name);
  return { live: ['Plain', 'Row', 'Tab', 'Item'].map(by), off: ['Off', 'Dead row'].map(by) };
};

describe('touch press feedback', () => {
  it('turns off the browser tap highlight', () => {
    // The default highlight is a square-cornered rectangle, so it overhangs
    // every rounded control here and paints over the board on a tap.
    removeSheets = installAppStylesheets({ touch: true });
    expect(declaredStyle(document.documentElement, '-webkit-tap-highlight-color')).toBe('transparent');
  });

  it('replaces it with a press state on devices that cannot hover', () => {
    // Tailwind v4 compiles `hover:` to `@media (hover: hover)`, and the
    // hand-written :hover rules never match a finger, so without this a phone
    // would acknowledge a tap with nothing at all.
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    const { live, off } = controls();
    for (const control of live) expect(declaredStyle(control, 'opacity', ':active'), control.textContent!).toBe('0.62');
    for (const control of off) expect(declaredStyle(control, 'opacity', ':active'), control.textContent!).toBe('');
  });

  it('leaves a mouse to the hover states', () => {
    removeSheets = installAppStylesheets({ touch: false });
    const { live } = controls();
    for (const control of live) expect(declaredStyle(control, 'opacity', ':active'), control.textContent!).toBe('');
  });

  describe('fades rather than scales, so a menu measured mid-press lands right', () => {
    beforeAll(preloadLayout, 60_000);
    beforeEach(() => {
      vi.stubGlobal('indexedDB', createFakeIdb().factory);
      localStorage.clear();
    });
    afterEach(() => vi.unstubAllGlobals());

    it('keeps the box of a pressed control where it was', () => {
      removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
      const { live } = controls();
      for (const control of live) {
        expect(declaredStyle(control, 'transform', ':active'), control.textContent!).toBe('');
        expect(declaredStyle(control, 'scale', ':active'), control.textContent!).toBe('');
      }
    });

    it('places the Library row menu from the box of the button pressed', async () => {
      // LibraryPanel reads getBoundingClientRect() during the click that opens
      // the menu; a transform on :active would move the box it measures.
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
      const more = row.querySelector<HTMLButtonElement>('button.library-tree-node-more')!;
      vi.spyOn(more, 'getBoundingClientRect').mockReturnValue({
        left: 280, top: 200, right: 320, bottom: 240, width: 40, height: 40, x: 280, y: 200, toJSON: () => ({}),
      } as DOMRect);
      act(() => {
        fireEvent.click(more);
      });
      const menu = await screen.findByRole('menu', { name: 'Library actions' });
      expect(menu.style.left).toBe('90px');
      expect(menu.style.top).toBe('244px');
    }, 30_000);
  });
});
