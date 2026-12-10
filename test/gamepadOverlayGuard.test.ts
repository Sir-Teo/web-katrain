// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDialogStore } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { renderLayout, resetViewport, setViewport } from './helpers/layoutDom';
import { loadReviewedGameIntoStore } from './helpers/storeGame';

// The whole shell mounts for each test; a loaded machine needs longer than the default.
vi.setConfig({ testTimeout: 30_000 });

/** A pad holding the D-pad's right: "forward", repeated while held. */
const pad = {
  id: 'Test pad',
  index: 0,
  connected: true,
  timestamp: 1,
  mapping: 'standard',
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: index === 15, touched: false, value: index === 15 ? 1 : 0 })),
};

const moveNumber = () => useGameStore.getState().currentNode.gameState.moveHistory.length;

/** Rewind, give the pad a few of its repeats, and say whether it moved the board. */
const padMovesTheBoard = async () => {
  act(() => useGameStore.getState().navigateStart());
  try {
    await waitFor(() => expect(moveNumber()).toBeGreaterThan(0), { timeout: 800 });
    return true;
  } catch {
    return false;
  }
};

beforeEach(() => {
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  act(() => {
    useGameStore.getState().resetGame();
    useGameStore.setState({ isAnalysisMode: false });
    loadReviewedGameIntoStore();
  });
});

afterEach(() => {
  cleanup();
  act(() => useDialogStore.setState({ stack: [] }));
  resetViewport();
});

describe('gamepad overlay guard', () => {
  it('steps through the game when nothing covers the board', async () => {
    await renderLayout();
    act(() => {
      window.dispatchEvent(new Event('gamepadconnected'));
    });
    expect(await padMovesTheBoard()).toBe(true);
  });

  it('cannot navigate the board behind a dialog', async () => {
    await renderLayout();
    window.dispatchEvent(new Event('gamepadconnected'));
    // Every dialog is on the dialog stack, so one flag covers them all; that
    // each one counts is checked against the store in dialogStore.test.ts.
    act(() => useDialogStore.getState().openDialog('keyboardHelp'));
    expect(await padMovesTheBoard()).toBe(false);

    act(() => useDialogStore.getState().closeDialog('keyboardHelp'));
    window.dispatchEvent(new Event('gamepadconnected'));
    expect(await padMovesTheBoard()).toBe(true);
  });

  it('cannot navigate behind the phone menu', async () => {
    setViewport(390, 844);
    await renderLayout();
    window.dispatchEvent(new Event('gamepadconnected'));
    expect(await padMovesTheBoard()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(await padMovesTheBoard()).toBe(false);
  });

  it('cannot navigate behind the phone tools menu', async () => {
    setViewport(390, 844);
    await renderLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    window.dispatchEvent(new Event('gamepadconnected'));
    expect(await padMovesTheBoard()).toBe(false);
  });

  it('cannot navigate behind the phone library', async () => {
    setViewport(390, 844);
    await renderLayout();
    fireEvent.click(screen.getByRole('tab', { name: /Library/ }));
    window.dispatchEvent(new Event('gamepadconnected'));
    expect(await padMovesTheBoard()).toBe(false);
  });
});

describe('the shell keeps no dialog flag of its own', () => {
  it('code rule: Layout leaves no dialog flag outside the stack for the guard to miss', () => {
    // The guard reads one "any dialog open" flag from the dialog stack. A
    // dialog given its own useState in Layout instead would be invisible to it,
    // as these were when the guard listed them by hand.
    const source = readFileSync('src/components/Layout.tsx', 'utf8');
    const stray = [...source.matchAll(
      /const \[(is\w+Open|saveToLibraryDialog|pendingResignPlayer|autoSaveRecovery|firstRunChooser|photoBoardInitialFile|newGamePreset)\b/g,
    )].map((match) => match[1]);
    expect(stray).toEqual([]);
  });
});
