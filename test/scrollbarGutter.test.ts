// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { computed, installAppStylesheets } from './helpers/installedStylesheets';
import { preloadLayout, renderLayout } from './helpers/renderLayout';

/**
 * A panel that gains a scrollbar loses its width to it, and gives it back when
 * the content shrinks -- so everything inside moves sideways each time the
 * content crosses the overflow threshold. Measured in headless Chrome: 9px on
 * the desktop sidebar at 1280x800, 8px on the library tree at 844x390, and 0
 * on the other side of the threshold in both.
 */
describe('a panel does not move sideways when it gains a scrollbar', () => {
  let removeSheets: () => void = () => undefined;
  beforeAll(preloadLayout, 60_000);
  afterEach(() => {
    cleanup();
    removeSheets();
  });
  // Back to a desktop window with no touch screen.
  afterAll(() => installAppStylesheets()());

  const find = (selector: string) =>
    waitFor(() => {
      const found = document.querySelector<HTMLElement>(selector);
      expect(found, selector).not.toBeNull();
      return found!;
    }, { timeout: 10_000 });

  const openPhoneTab = async (name: string) => {
    removeSheets = installAppStylesheets({ viewport: { width: 390, height: 844 }, touch: true });
    await renderLayout();
    await act(async () => {
      fireEvent.click(await screen.findByRole('tab', { name }, { timeout: 10_000 }));
    });
  };

  it('reserves the gutter on the analysis sidebar', async () => {
    // Its content changes size constantly: analysis fills the candidate list,
    // sections open and close, the tree grows.
    removeSheets = installAppStylesheets({ viewport: { width: 1280, height: 800 } });
    await renderLayout();
    const sidebar = await find('.wk-dashboard .sidebar-scroll');
    expect(computed(sidebar, 'scrollbar-gutter')).toBe('stable');
  }, 30_000);

  it('reserves it on the panel scroll regions, which are what scroll', async () => {
    await openPhoneTab('Tree');
    const region = await find('.panel-scroll-region');
    expect(computed(region, 'overflow')).toBe('auto');
    expect(computed(region, 'scrollbar-gutter')).toBe('stable');
    // .panel-section-content never gets an overflow of its own, which is why
    // scrollbar rules naming it would do nothing.
    const contents = document.querySelectorAll('.panel-section-content');
    expect(contents.length).toBeGreaterThan(0);
    for (const content of contents) {
      expect(content.className).not.toMatch(/overflow-y-auto/);
      expect(`${computed(content, 'overflow')} ${computed(content, 'overflow-y')}`).not.toMatch(/auto|scroll/);
    }
  }, 30_000);

  it('keeps the library tree’s scrollbar in place whatever its length', async () => {
    await openPhoneTab('Library');
    const tree = await find('.library-tree');
    // Its own gutter widened the rows past the visible area in WebKit, so it
    // keeps the scrollbar always instead: the width never changes either way.
    expect(computed(tree, 'overflow-y')).toBe('scroll');
  }, 30_000);
});
