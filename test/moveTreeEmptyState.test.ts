// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { useGameStore } from '../src/store/gameStore';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

let removeStylesheets: (() => void) | null = null;
beforeEach(() => {
  window.localStorage.clear();
  act(() => useGameStore.getState().resetGame());
});
afterEach(() => {
  cleanup();
  removeStylesheets?.();
  removeStylesheets = null;
  resetViewport();
});

const emptyState = (root: ParentNode) => root.querySelector<HTMLElement>('[data-move-tree-empty-state="true"]');
const buttonNamed = (root: ParentNode, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === text);

describe('move tree empty state', () => {
  it('explains an empty tree and hands the first move back to its caller', () => {
    const onSelectNode = vi.fn();
    const view = render(createElement(MoveTree, { onSelectNode }));
    const empty = emptyState(view.container)!;
    expect(empty.textContent).toContain('No moves yet');
    expect(empty.textContent).toContain('Play on the board to start the game tree.');
    expect(view.container.textContent).not.toContain('Back to board');
    fireEvent.click(buttonNamed(empty, 'Play first move')!);
    expect(onSelectNode).toHaveBeenCalledWith(useGameStore.getState().rootNode);

    // A caller with nowhere to go gets the explanation alone.
    view.rerender(createElement(MoveTree));
    expect(buttonNamed(emptyState(view.container)!, 'Play first move')).toBeUndefined();

    // One move and it is a tree.
    act(() => useGameStore.getState().playMove(3, 3));
    expect(emptyState(view.container)).toBeNull();
  });

  it('offers the phone move list a way back to the board, sized for a finger', async () => {
    setViewport(390, 844);
    removeStylesheets = applyAppStylesheets();
    const { container } = await renderLayout();
    await act(async () => {
      fireEvent.click(container.querySelector('[role="tab"][aria-label="Tree"]')!);
    });
    await flushFrames();
    const empty = emptyState(document)!;
    expect(empty, 'the phone opens on the move list').not.toBeNull();
    const action = buttonNamed(empty, 'Play first move')!;
    expect(action.classList.contains('move-tree-empty-state-action')).toBe(true);
    const minHeight = getComputedStyle(action).minHeight;
    expect(minHeight.endsWith('rem') ? Number.parseFloat(minHeight) * 16 : Number.parseFloat(minHeight)).toBe(44);

    await act(async () => {
      fireEvent.click(action);
    });
    await flushFrames();
    expect(container.querySelector('[role="tab"][aria-label="Board"]')!.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('main')!.inert).toBe(false);
  }, 30_000);

  it('shows its icon on a phone in portrait only, where there is room for it', () => {
    const iconDisplay = (width: number, height: number) => {
      setViewport(width, height);
      removeStylesheets = applyAppStylesheets();
      const view = render(createElement(MoveTree));
      const display = getComputedStyle(emptyState(view.container)!.querySelector('.move-tree-empty-state-content > svg')!).display;
      view.unmount();
      removeStylesheets();
      removeStylesheets = null;
      return display;
    };
    expect(iconDisplay(1280, 800)).toBe('none');
    expect(iconDisplay(390, 844)).toBe('block');
    expect(iconDisplay(844, 390)).toBe('none');
  });
});
