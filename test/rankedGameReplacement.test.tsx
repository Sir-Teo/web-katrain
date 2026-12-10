// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDialog } from '../src/store/dialogStore';
import { useGameStore } from '../src/store/gameStore';
import { useTournamentStore } from '../src/store/tournamentStore';
import { createFakeIdb } from './helpers/fakeIndexedDb';
import { preloadLayout, renderLayout, settle } from './helpers/renderLayout';

beforeAll(preloadLayout, 60_000);

beforeEach(() => {
  vi.stubGlobal('indexedDB', createFakeIdb().factory);
  localStorage.clear();
  useTournamentStore.getState().reset();
  useTournamentStore.getState().resetGauntlet();
  useGameStore.getState().resetGame();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const stonesOnBoard = () => useGameStore.getState().board.flat().filter(Boolean).length;

/** Choose an SGF in the app's open picker. */
async function openFile(container: HTMLElement, name: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const sgf = '(;GM[1]FF[4]SZ[19];B[pd])';
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File([sgf], name, { type: 'application/x-go-sgf' })] } });
  });
}

/**
 * Open a named SGF from disk and add a move to it: a game linked to a file,
 * with work that is not in that file yet.
 */
async function openFileAndPlayAMove() {
  const app = await renderLayout();
  await openFile(app.container, 'club-final.sgf');
  // Opened at the start, with the game's one move ahead of it.
  await waitFor(() => expect(document.title).toMatch(/^club-final/));
  expect(useGameStore.getState().currentNode.children).toHaveLength(1);
  act(() => {
    useGameStore.getState().playMove(15, 15);
  });
  expect(stonesOnBoard()).toBe(1);
  await waitFor(() => expect(document.title).toMatch(/^• club-final/));
  return app;
}

async function playFromTournamentDialog(button: RegExp) {
  act(() => {
    openDialog('tournament');
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole('button', { name: button }, { timeout: 10_000 }));
  });
}

const unsavedDialog = () => screen.queryByRole('dialog', { name: 'Unsaved changes' });

describe('starting a ladder or gauntlet game', () => {
  // Without either, the ladder replaced an unsaved game silently, and the
  // next Save wrote the new 9x9 over the game still named in the title.
  it('asks before replacing unsaved work, and Cancel keeps the game on the board', async () => {
    await openFileAndPlayAMove();
    useTournamentStore.getState().startLadder({ boardSize: 9, userColor: 'black', komi: 6.5, handicap: 0, startKyu: 15 });

    await playFromTournamentDialog(/^Play vs /);
    await waitFor(() => expect(unsavedDialog()).not.toBeNull());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    await settle();

    expect(unsavedDialog()).toBeNull();
    expect(useGameStore.getState().board.length).toBe(19);
    expect(stonesOnBoard()).toBe(1);
    expect(document.title).toMatch(/^• club-final/);
    expect(useTournamentStore.getState().ladder?.awaitingResult).toBe(false);
  });

  it.each([
    {
      kind: 'ladder',
      start: () => useTournamentStore.getState().startLadder({ boardSize: 9, userColor: 'black', komi: 6.5, handicap: 0, startKyu: 15 }),
      button: /^Play vs /,
      underway: () => useTournamentStore.getState().ladder?.awaitingResult,
    },
    {
      kind: 'gauntlet',
      start: () =>
        useTournamentStore.getState().startGauntlet({ boardSize: 9, userColor: 'black', komi: 6.5, handicap: 0, baseKyu: 15, preset: 'match' }),
      button: /^Play game 1 vs /,
      underway: () => useTournamentStore.getState().gauntlet?.awaitingResult,
    },
  ])('a $kind game, once the old one is discarded, is a clean game unlinked from the file', async ({ start, button, underway }) => {
    const app = await openFileAndPlayAMove();
    start();

    await playFromTournamentDialog(button);
    await waitFor(() => expect(unsavedDialog()).not.toBeNull());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    });
    await settle();

    expect(unsavedDialog()).toBeNull();
    expect(useGameStore.getState().board.length).toBe(9);
    expect(stonesOnBoard()).toBe(0);
    // Unlinked: the title no longer names the file a Save would overwrite.
    await waitFor(() => expect(document.title).not.toContain('club-final'));
    // And the bot game is under way, the opponent's side handed to the engine.
    expect(underway()).toBe(true);
    expect(useGameStore.getState().isAiPlaying).toBe(true);
    expect(useGameStore.getState().aiColor).toBe('white');

    // The fresh game starts clean: opening another file replaces it without
    // asking about unsaved changes.
    await openFile(app.container, 'next-game.sgf');
    await settle();
    expect(unsavedDialog()).toBeNull();
    await waitFor(() => expect(document.title).toMatch(/^next-game/));
  });
});
