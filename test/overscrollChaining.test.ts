// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LibraryFile } from '../src/utils/library';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { renderLibraryPanel } from './helpers/libraryDom';

let removeStylesheets: (() => void) | null = null;

afterEach(() => {
  cleanup();
  removeStylesheets?.();
  removeStylesheets = null;
  window.localStorage.clear();
});

describe('the shell does not chain its overscroll to the browser', () => {
  it('stops pull-to-refresh and the back gesture at the app edge', () => {
    // The layout is a fixed 100%-height shell that scrolls only on the inside,
    // so an overscroll at its edge has nothing to do but leave the app: a
    // reload on Android Chrome, or a history navigation sideways -- either one
    // discarding a loaded game and a warmed-up model to restart a PWA that has
    // its own update prompt. The board reads horizontal drags itself, so
    // overshooting one used to navigate away.
    removeStylesheets = applyAppStylesheets();
    expect(getComputedStyle(document.documentElement).overscrollBehavior).toBe('none');
    expect(getComputedStyle(document.body).overscrollBehavior).toBe('none');
  });

  it('leaves the inner scrollers their own containment', async () => {
    // Panels and sheets already stop their own chaining; the root rule is the
    // outermost of those, not a replacement for them.
    removeStylesheets = applyAppStylesheets();
    const AT = Date.UTC(2026, 0, 1);
    const game: LibraryFile = {
      id: 'g1', name: 'Game A', type: 'file', parentId: null, createdAt: AT, updatedAt: AT,
      sgf: '(;GM[1]FF[4]SZ[9];B[ee])', moveCount: 1, size: 24, metadata: {},
    };
    const { container } = await renderLibraryPanel([game]);
    act(() => {
      fireEvent.contextMenu(container.querySelector('[data-library-row-name="Game A"]')!);
    });

    const menu = document.querySelector('.library-context-menu');
    expect(menu).not.toBeNull();
    expect(getComputedStyle(menu!).overscrollBehavior).toBe('contain');
    expect(getComputedStyle(document.body).overscrollBehavior).toBe('none');
  });
});
