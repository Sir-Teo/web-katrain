// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { renderGoBoard } from './helpers/goBoardDom';
import { flushFrames, renderLayout, resetViewport, setViewport } from './helpers/layoutDom';

const classesOf = (element: Element | null) => [...(element?.classList ?? [])];

beforeEach(() => {
  window.localStorage.clear();
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({ isEditMode: false, isAnalysisMode: false });
  });
});
afterEach(() => {
  cleanup();
  resetViewport();
});

describe('mobile board alignment', () => {
  it('centers the board within its full-height wrapper at every breakpoint', () => {
    const { container } = renderGoBoard();
    const wrapper = container.querySelector('[data-board-container="true"]');
    expect(classesOf(wrapper)).toEqual(expect.arrayContaining(['go-board-container', 'flex', 'items-center', 'justify-center']));
    expect(classesOf(wrapper).some((name) => name.includes('items-start'))).toBe(false);
  });

  it('leaves the canvas alignment alone and places the board with padding', async () => {
    // The shell takes the canvas's content box exactly, so align-items has no
    // free space to distribute: measured in board, edit and scoring portrait,
    // flex-start and center put the board on the same pixel. Shrinking the box
    // is what lifts the board clear of the edit and scoring strips.
    setViewport(390, 844);
    const { container } = await renderLayout();
    const canvas = () => container.querySelector('.mobile-board-canvas');
    const noStartAlignment = () => expect(classesOf(canvas()).some((name) => name.includes('items-start'))).toBe(false);

    noStartAlignment();
    expect(classesOf(canvas())).toEqual(expect.arrayContaining(['items-center']));
    expect(classesOf(canvas()).some((name) => /^portrait:py-/.test(name))).toBe(true);

    act(() => useGameStore.setState({ isEditMode: true }));
    await flushFrames();
    noStartAlignment();
    expect(classesOf(canvas())).toEqual(expect.arrayContaining(['mobile-board-canvas--edit', 'portrait:pb-44']));

    act(() => useGameStore.setState({ isEditMode: false }));
    await flushFrames();
    const score = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => /^Score position/.test(button.title));
    expect(score, 'the phone offers scoring').toBeDefined();
    fireEvent.click(score!);
    await flushFrames();
    noStartAlignment();
    expect(classesOf(canvas())).toEqual(expect.arrayContaining(['mobile-board-canvas--scoring', 'portrait:pb-52']));
  }, 30_000);

  it('does not reserve an empty analysis-bar gap above the mobile board', async () => {
    setViewport(390, 844);
    const { container } = await renderLayout();
    const slot = () => container.querySelector('.analysis-command-bar-slot');
    expect(useGameStore.getState().settings.showAnalysisBar).toBe(true);
    // Nothing to show yet: no bar, and no space held for one.
    expect(container.querySelector('.analysis-command-bar')).toBeNull();
    expect(slot()?.classList.contains('analysis-command-bar-slot--reserve') ?? false).toBe(false);

    act(() => useGameStore.setState({ isAnalysisMode: true }));
    await flushFrames();
    expect(slot()?.classList.contains('analysis-command-bar-slot--reserve')).toBe(true);
  }, 30_000);
});
