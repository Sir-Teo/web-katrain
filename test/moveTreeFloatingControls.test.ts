// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { flushFrames } from './helpers/layoutDom';
import { holdLayoutWorker, longGameSgf } from './helpers/moveTreeDom';
import { resetViewport, setViewport } from './helpers/viewport';

let removeStylesheets: (() => void) | null = null;
afterEach(() => {
  cleanup();
  removeStylesheets?.();
  removeStylesheets = null;
  resetViewport();
  act(() => useGameStore.getState().resetGame());
});

const VIEWPORTS: Array<[string, number, number]> = [
  ['desktop', 1280, 800],
  ['phone', 390, 844],
  ['phone landscape', 844, 390],
];

describe('move tree floating controls', () => {
  it.each(VIEWPORTS)('take their own band on the %s pane instead of sitting on the tree', (_name, width, height) => {
    // A mainline game is one row of nodes across the top of the pane, so the
    // zero-height bar covered a stretch of moves -- five of thirty-four in the
    // desktop sidebar, seven on a phone, where nothing hovers to reveal them.
    // Both panes are content-sized under a cap, so the bar can take up flow.
    setViewport(width, height);
    removeStylesheets = applyAppStylesheets();
    act(() => useGameStore.getState().loadGame(parseSgf(longGameSgf(34))));
    const { container } = render(createElement(MoveTree));
    const band = getComputedStyle(container.querySelector('.move-tree-floating-controls')!);
    expect(band.height).toBe('auto');
    expect(Number.parseFloat(band.paddingBottom)).toBeGreaterThan(0);
    expect([band.position, band.top]).toEqual(['sticky', '0px']);
  });

  it('hangs the controls, the map and the notice off the pane, not the scroller', async () => {
    // Sticky cannot hold anything against a horizontal scroll here: a block
    // child's containing block is exactly as wide as the scrollport, so there
    // is no room to offset and the element rides away with the tree. At move
    // 231 of a 231-move game -- the view the panel opens on -- the control
    // band, the map and the layout notice all sat ~3,700px off-screen.
    const worker = holdLayoutWorker();
    try {
      removeStylesheets = applyAppStylesheets();
      act(() => useGameStore.getState().loadGame(parseSgf(longGameSgf(250))));
      const { container } = render(createElement(MoveTree));
      worker.reply();
      await flushFrames();
      // A new branch keeps the old layout up with a notice while the next is worked out.
      act(() => useGameStore.getState().playMove(15, 15));

      const shell = container.querySelector<HTMLElement>('.move-tree-shell')!;
      const [band, scroller, strip] = [...shell.children] as HTMLElement[];
      expect(band!.classList.contains('move-tree-floating-controls')).toBe(true);
      expect(scroller!.classList.contains('overflow-auto')).toBe(true);
      expect(strip!.classList.contains('move-tree-overlay-strip')).toBe(true);
      expect(shell.children).toHaveLength(3);

      // The tree scrolls; the band, the map and the notice do not ride with it.
      expect(scroller!.querySelector('[data-move-tree="true"]')).not.toBeNull();
      expect(strip!.querySelector('[data-move-tree-minimap="true"]'), 'the map').not.toBeNull();
      expect(strip!.querySelector('.move-tree-layout-notice'), 'the notice').not.toBeNull();

      // Still sticky, because the pane itself scrolls in the vertical layout.
      const stripStyle = getComputedStyle(strip!);
      expect([stripStyle.position, stripStyle.bottom]).toEqual(['sticky', '8px']);
    } finally {
      worker.restore();
    }
  });
});
