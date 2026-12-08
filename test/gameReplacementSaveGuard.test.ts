// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { freshTab, renderApp, runPaletteCommand } from './helpers/renderApp';
// Loaded up front, so the palette's lazy chunk is ready when a test opens it.
import '../src/components/CommandPaletteModal';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

/**
 * Quick new game replaces the board after one question about the unsaved
 * game. Choosing Save used to replace it whether or not the save worked: the
 * failure reached only a toast. Reproduced in the browser by making
 * `URL.createObjectURL` throw, which is how a browser that blocks blob
 * downloads behaves: three moves on the board became zero.
 */
const movesOnBoard = () => {
  let count = 0;
  for (let node = useGameStore.getState().rootNode; node.children[0]; node = node.children[0]) count += 1;
  return count;
};

const answerUnsavedChanges = async (button: RegExp) => {
  const dialog = await screen.findByRole('dialog', { name: /unsaved/i });
  await act(async () => {
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => button.test((b.textContent ?? '').trim()))!);
  });
};

describe('a save that failed is not consent to replace the game', () => {
  beforeEach(async () => {
    await freshTab();
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9])')));
    await renderApp();
    act(() => {
      const store = useGameStore.getState();
      store.playMove(2, 2);
      store.playMove(6, 6);
      store.playMove(2, 6);
    });
    // The unsaved flag is checked on a trailing timer.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps the game when Save is chosen and the download is refused', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('Blob downloads are blocked.');
    });
    await runPaletteCommand('Quick new game');
    await answerUnsavedChanges(/^Save/);

    await waitFor(() => expect(screen.queryByRole('dialog', { name: /unsaved/i })).toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(movesOnBoard()).toBe(3);
  });

  it('replaces the game once the save went through', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:saved');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await runPaletteCommand('Quick new game');
    await answerUnsavedChanges(/^Save/);

    await waitFor(() => expect(movesOnBoard()).toBe(0));
  });

  it('keeps the game on Cancel and replaces it on Discard', async () => {
    await runPaletteCommand('Quick new game');
    await answerUnsavedChanges(/^Cancel/);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(movesOnBoard()).toBe(3);

    // Discard is how someone says they meant to lose the game.
    await runPaletteCommand('Quick new game');
    await answerUnsavedChanges(/^Discard/);
    await waitFor(() => expect(movesOnBoard()).toBe(0));
  });
});
