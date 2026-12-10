// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

/*
 * The phone shell's board screen sits in <main>. The Tree and Review tabs
 * cover it with a full-viewport panel and scrim, and Library with its own
 * drawer. Without inert, controls the user cannot see stayed focusable and
 * were announced by screen readers as if they were on the page.
 */

const openTab = async (container: HTMLElement, label: string) => {
  await act(async () => {
    fireEvent.click(container.querySelector(`[role="tab"][aria-label="${label}"]`)!);
  });
  await flushFrames();
};

const main = (container: HTMLElement) => container.querySelector('main')!;

beforeEach(() => {
  window.localStorage.clear();
  act(() => useGameStore.getState().resetGame());
  setViewport(390, 844);
});
afterEach(() => {
  cleanup();
  resetViewport();
});

describe('mobile board screen behind a tab panel', () => {
  it('goes inert under the Tree and Review panels, and comes back with Board', async () => {
    const { container } = await renderLayout();
    expect(main(container).inert).toBe(false);

    for (const tab of ['Tree', 'Review']) {
      await openTab(container, tab);
      expect(main(container).inert, tab).toBe(true);
      await openTab(container, 'Board');
      expect(main(container).inert, `Board after ${tab}`).toBe(false);
    }
  }, 30_000);

  it('still lets the panel close from its own scrim, which stays outside the inert board', async () => {
    const { container } = await renderLayout();
    await openTab(container, 'Tree');
    // The scrim is the panel's sibling, behind it and over the board.
    const scrim = [...container.querySelectorAll<HTMLElement>('div.fixed.inset-0')]
      .find((element) => element.classList.contains('bg-black/60'));
    expect(scrim, 'the tree panel puts a scrim over the board').toBeDefined();
    expect(scrim!.closest('[inert]')).toBeNull();
    // The scrim belongs to the phone shell, which also runs wide windows too
    // short for the desktop layout: desktop-shell:, not lg:.
    expect(scrim!.classList.contains('desktop-shell:hidden')).toBe(true);

    await act(async () => {
      fireEvent.click(scrim!);
    });
    await flushFrames();
    expect(main(container).inert).toBe(false);
    expect(container.querySelector('[role="tab"][aria-label="Board"]')!.getAttribute('aria-selected')).toBe('true');
  }, 30_000);

  it('covers the library drawer too, which is not the tab panel', async () => {
    const { container } = await renderLayout();
    // The library is mounted only while it is open, so its bundle stays off
    // the first load.
    expect(container.querySelector('.library-panel')).toBeNull();

    await openTab(container, 'Library');
    await waitFor(() => {
      if (!container.querySelector('.library-panel')) throw new Error('the library has not opened');
    });
    expect(main(container).inert).toBe(true);

    // Focus mode hides the library, and with it the reason to leave the board.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'F', shiftKey: true });
    });
    await flushFrames();
    expect(container.querySelector('.library-panel')).toBeNull();
    expect(main(container).inert).toBe(false);

    await act(async () => {
      fireEvent.keyDown(window, { key: 'F', shiftKey: true });
    });
    await flushFrames();
    await waitFor(() => {
      if (!container.querySelector('.library-panel')) throw new Error('the library has not come back');
    });
    expect(main(container).inert).toBe(true);
  }, 30_000);

  it('code rule: the mobile-only <main> does not re-add an isMobile guard', () => {
    const layout = readFileSync('src/components/Layout.tsx', 'utf8');
    const shell = layout.slice(layout.indexOf('<main'), layout.indexOf('<h1 className="sr-only"'));
    // <main> renders only under {!isDesktop && ...}. Combining both flags is
    // what made the panel toggles, the resize handles and the status bar
    // unreachable, so the attributes here stay free of them.
    expect(shell).toContain('inert=');
    expect(shell).not.toContain('isMobile &&');
    expect(shell).not.toContain('!isDesktop &&');
  });
});
