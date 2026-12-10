// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { freshTab, renderApp } from './helpers/renderApp';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();

/** Open the palette and find a command by its label. */
const command = async (label: string): Promise<HTMLButtonElement | undefined> => {
  if (!screen.queryByRole('combobox', { name: 'Search commands' })) {
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    });
  }
  const box = await screen.findByRole('combobox', { name: 'Search commands' }, { timeout: 5_000 });
  await act(async () => {
    fireEvent.change(box, { target: { value: label } });
  });
  return screen.queryAllByRole<HTMLButtonElement>('option')
    .find((option) => option.getAttribute('aria-label')?.startsWith(`${label},`));
};

const run = async (label: string) => {
  const option = await command(label);
  if (!option) throw new Error(`no palette command "${label}"`);
  await act(async () => {
    fireEvent.click(option);
  });
};

const closePalette = async () => {
  const box = screen.queryByRole('combobox', { name: 'Search commands' });
  if (box) {
    await act(async () => {
      fireEvent.keyDown(box, { key: 'Escape' });
    });
  }
};

/** A review game, standing after Black's second move, White to play. */
const reviewGame = async () => {
  await closePalette();
  await act(async () => {
    if (s().isAiPlaying) s().toggleAi(s().aiColor ?? 'white');
    s().loadGame(parseSgf('(;GM[1]SZ[19];B[pd];W[dp];B[pq];W[dd])'));
    s().navigateStart();
    s().navigateForward();
    s().navigateForward();
    s().navigateForward();
  });
  expect(s().currentNode.gameState.currentPlayer).toBe('white');
};

beforeAll(async () => {
  await freshTab();
  s().resetGame();
  // Rendering is itself a check: the palette list is handed every handler
  // as a value on each render, so one declared below it would be read in its
  // temporal dead zone and throw here.
  await renderApp();
}, 20_000);

afterEach(async () => {
  await closePalette();
  await act(async () => {
    if (s().isAiPlaying) s().toggleAi(s().aiColor ?? 'white');
    s().stopAnalysis();
  });
});

afterAll(async () => {
  cleanup();
  s().resetGame();
  await freshTab();
});

describe('command palette game actions', () => {
  it.each(['Pass', 'AI move', 'Rotate board', 'Resign'])('offers %s', async (label) => {
    await act(async () => s().resetGame());
    expect(await command(label)).toBeDefined();
  });

  it('offers to continue the current position against the engine', async () => {
    // Every other route to a bot game calls startNewGame first, so this is the
    // only one that keeps the position you are looking at.
    await reviewGame();
    const root = s().rootNode;
    const here = s().currentNode;

    await run('Play on from here against the engine');
    expect(s().isAiPlaying).toBe(true);
    // You play the side to move; the engine answers with the other.
    expect(s().aiColor).toBe('black');
    expect(s().rootNode).toBe(root);
    expect(s().currentNode === here || s().currentNode.parent === here).toBe(true);
  });

  it('reads the colour the engine already holds instead of the side to move', async () => {
    // While the engine is thinking it IS the side to move, so deriving the
    // colour from currentPlayer would hand it the human's stones mid-turn.
    await reviewGame();
    await act(async () => {
      s().toggleAi('white');
    });
    expect(s().isAiPlaying).toBe(true);
    expect(s().currentNode.gameState.currentPlayer).toBe('white');

    await run('Stop the engine playing White');
    expect(s().isAiPlaying).toBe(false);
  });

  it('does the same from the board control bar as from the palette', async () => {
    await reviewGame();
    // The control bar carries it in Review.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    });
    const playOn = screen.getByTitle(/^Play on from here against the engine/);
    expect(playOn.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      fireEvent.click(playOn);
    });
    expect(s().isAiPlaying).toBe(true);
    expect(s().aiColor).toBe('black');
    expect(screen.getByTitle('Stop the engine playing Black').getAttribute('aria-pressed')).toBe('true');

    // And the palette now offers to stop the same engine.
    expect(await command('Stop the engine playing Black')).toBeDefined();
  });

  it('reaches the handlers declared late in the layout', async () => {
    // handleResign and handlePlayFromHere are declared late in the layout;
    // both run from the palette.
    await reviewGame();
    await run('Resign');
    expect(await screen.findByRole('dialog', { name: /resign/i })).toBeTruthy();
  });
});
