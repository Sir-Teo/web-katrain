// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { useGameStore } from '../src/store/gameStore';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { loadReviewedGameIntoStore } from './helpers/storeGame';

const srgb = (channel: number) => {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return 0.2126 * srgb(r!) + 0.7152 * srgb(g!) + 0.0722 * srgb(b!);
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

const MARKS = ['--tree-edge', '--tree-current', '--tree-best'] as const;
const THEMES = ['noir', 'kaya', 'studio', 'light'] as const;

let removeStyles: () => void;
beforeEach(() => {
  removeStyles = applyAppStylesheets();
});
afterEach(() => {
  cleanup();
  removeStyles();
  delete document.documentElement.dataset.uiTheme;
  act(() => useGameStore.getState().resetGame());
});

/** The custom properties the cascade gives the page in `theme`. */
const tokensIn = (theme: (typeof THEMES)[number]) => {
  document.documentElement.dataset.uiTheme = theme;
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    [...MARKS, '--ui-panel'].map((token) => [token, style.getPropertyValue(token).trim()]),
  ) as Record<(typeof MARKS)[number] | '--ui-panel', string>;
};

describe('the move tree marks read on every theme', () => {
  it('defines each mark on the base and overrides it for light', () => {
    // Kaya and Studio inherit the base values: they are dark panels too, and
    // the originals measured 6.7 to 11.2 against them.
    const [noir, kaya, studio, light] = THEMES.map(tokensIn);
    for (const token of MARKS) {
      expect(noir![token], token).toMatch(/^#[0-9a-f]{3,6}$/i);
      expect(light![token], token).toMatch(/^#[0-9a-f]{3,6}$/i);
      expect(light![token], token).not.toBe(noir![token]);
      expect(kaya![token], token).toBe(noir![token]);
      expect(studio![token], token).toBe(noir![token]);
    }
  });

  it('clears the 3:1 a graphic needs, on its own theme panel', () => {
    for (const theme of THEMES) {
      const tokens = tokensIn(theme);
      for (const token of MARKS) {
        expect(contrast(tokens[token], tokens['--ui-panel']), `${token} on ${theme}`).toBeGreaterThan(3);
      }
    }
  });

  it('is what the marks are actually drawn with', () => {
    const line = loadReviewedGameIntoStore();
    // Make the first move the engine's own, so it carries the best-move marks.
    const [best] = line[0]!.analysis!.moves;
    Object.assign(best!, { x: line[1]!.move!.x, y: line[1]!.move!.y });
    act(() => {
      useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
      useGameStore.getState().jumpToNode(line[3]!);
    });
    const { container } = render(createElement(MoveTree));
    const strokeOf = (selector: string) => {
      const element = container.querySelector(selector);
      expect(element, selector).not.toBeNull();
      return getComputedStyle(element!).stroke;
    };
    for (const theme of ['noir', 'light'] as const) {
      const tokens = tokensIn(theme);
      const drawn = (value: string) => (value.startsWith('var(') ? tokens[value.slice(4, -1).trim() as (typeof MARKS)[number]] : value);
      expect(drawn(strokeOf('.move-tree-edge')), `edges on ${theme}`).toBe(tokens['--tree-edge']);
      expect(drawn(strokeOf('.move-tree-node-ring-current')), `current ring on ${theme}`).toBe(tokens['--tree-current']);
      expect(drawn(strokeOf('.move-tree-node-halo-best')), `best halo on ${theme}`).toBe(tokens['--tree-best']);
      expect(drawn(getComputedStyle(container.querySelector('.move-tree-node-marker.best')!).fill), `best dot on ${theme}`).toBe(tokens['--tree-best']);
    }
    // The two that were fixed hexes in the component are gone from it.
    expect(container.innerHTML.toUpperCase()).not.toContain('#9CA3AF');
    expect(container.innerHTML.toUpperCase()).not.toContain('#FACC15');
  });

  it('leaves the marks that already passed everywhere', () => {
    // #EF4444 3.76 on light, #dc2626 4.83, #a855f7 3.96 -- measured, not missed.
    const panels = THEMES.map((theme) => tokensIn(theme)['--ui-panel']);
    for (const hex of ['#EF4444', '#dc2626', '#a855f7']) {
      for (const panel of panels) {
        expect(contrast(hex, panel), `${hex} on ${panel}`).toBeGreaterThan(3);
      }
    }
  });
});
