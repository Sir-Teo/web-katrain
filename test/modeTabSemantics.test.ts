// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

/*
 * The desktop sidebar's Play / Review pair. Without aria-pressed the two were
 * plain buttons: the active mode showed only as the .active class's underline,
 * so assistive tech had no way to tell which was on.
 */

const modeTabs = (container: HTMLElement) => {
  const tabs = container.querySelector('.mode-tabs');
  expect(tabs, 'the desktop sidebar has its mode switcher').not.toBeNull();
  return [...tabs!.querySelectorAll<HTMLButtonElement>('button.mode-tab')].map((button) => ({
    name: button.textContent?.trim(),
    pressed: button.getAttribute('aria-pressed'),
    looksOn: button.classList.contains('active'),
    button,
  }));
};

beforeEach(() => {
  window.localStorage.clear();
  act(() => useGameStore.getState().resetGame());
  setViewport(1440, 900);
});
afterEach(() => {
  cleanup();
  resetViewport();
});

describe('desktop sidebar mode switcher', () => {
  it('says which mode is on, and says it from the same value as the styling', async () => {
    const { container } = await renderLayout();
    const state = () => modeTabs(container).map(({ name, pressed, looksOn }) => ({ name, pressed, looksOn }));
    const before = state();
    const on = before.find((tab) => tab.pressed === 'true')!;
    expect(before.filter((tab) => tab.pressed === 'true')).toHaveLength(1);
    expect(before.filter((tab) => tab.pressed === 'false')).toHaveLength(1);
    for (const tab of before) expect(tab.looksOn, tab.name).toBe(tab.pressed === 'true');

    // Switching moves the pressed state and the underline together.
    const other = modeTabs(container).find((tab) => tab.name !== on.name)!;
    await act(async () => {
      fireEvent.click(other.button);
    });
    await flushFrames();
    const after = state();
    expect(after.find((tab) => tab.name === other.name)).toEqual({ name: other.name, pressed: 'true', looksOn: true });
    expect(after.find((tab) => tab.name === on.name)).toEqual({ name: on.name, pressed: 'false', looksOn: false });
  }, 30_000);

  it('distinguishes the review workspace from the analysis controls inside it', async () => {
    const { container } = await renderLayout();
    expect(modeTabs(container).map((tab) => tab.name)).toEqual(['Play', 'Review']);
  }, 30_000);
});
