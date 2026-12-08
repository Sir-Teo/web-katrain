// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

let removeStylesheets: (() => void) | null = null;
afterEach(() => {
  cleanup();
  removeStylesheets?.();
  removeStylesheets = null;
  resetViewport();
  act(() => useGameStore.getState().resetGame());
});

describe('the phone move list columns', () => {
  it('places moves by colour, so a White-first game keeps Black on the left', async () => {
    // A handicap game opens with White. Counting children put the divider on
    // the outer edge and White on the left.
    window.localStorage.clear();
    setViewport(390, 844);
    removeStylesheets = applyAppStylesheets();
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[9]HA[2]AB[cc][gg]PL[W];W[ee];B[ce];W[ec];B[gc])')));
    const { container } = await renderLayout();
    await act(async () => {
      fireEvent.click(container.querySelector('[role="tab"][aria-label="Tree"]')!);
    });
    await flushFrames();

    const list = document.querySelector('.move-tree-list-split')!;
    expect(list, 'the phone opens the tree tab on the move list').not.toBeNull();
    const rows = [...list.children]
      .filter((row) => /move-tree-list-split-(black|white)/.test(row.className))
      .map((row) => {
        const style = getComputedStyle(row);
        return {
          colour: row.className.includes('move-tree-list-split-black') ? 'black' : 'white',
          column: style.gridColumn || style.gridColumnStart,
          divider: style.borderRightWidth || '0px',
        };
      });
    expect(rows.map((row) => row.colour)).toEqual(['white', 'black', 'white', 'black']);
    for (const row of rows) {
      expect(row.column, row.colour).toBe(row.colour === 'black' ? '1' : '2');
      // The divider sits between the columns: on the right of Black's.
      expect(row.divider, row.colour).toBe(row.colour === 'black' ? '1px' : '0px');
    }
  }, 30_000);
});
