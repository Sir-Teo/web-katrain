// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScoreQuizModal } from '../src/components/ScoreQuizModal';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';

// Every position is Black by 3.5, so a guess of Black 5 is off by 1.5.
const evaluations = vi.hoisted(() => ({ count: 0 }));
vi.mock('../src/utils/positionEval', () => ({
  evaluateNode: async () => {
    evaluations.count += 1;
    return { blackScoreLead: 3.5 };
  },
}));

const reveal = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Reveal score' }));
  });
  await screen.findByRole('button', { name: 'Guess again' });
};

describe('score quiz rounds', () => {
  afterEach(() => {
    cleanup();
    act(() => {
      useGameStore.getState().resetGame();
    });
  });

  it('counts a position once, however often it is guessed again', async () => {
    // "Guess again" reveals the same position after its answer was shown, and
    // each reveal used to add a round, a leader hit and an error sample.
    act(() => {
      useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[9];B[cc];W[gg];B[cg];W[gc];B[ee])'));
      useGameStore.getState().navigateEnd();
    });
    render(<ScoreQuizModal onClose={() => undefined} />);

    await reveal();
    expect(screen.getByText('Rounds: 1')).toBeTruthy();
    expect(screen.getByText('Avg error: 1.5 pts')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Guess again' }));
    fireEvent.click(screen.getByRole('button', { name: 'White' }));
    await reveal();
    expect(evaluations.count).toBe(2);
    // The wrong leader, guessed knowing the answer, is practice.
    expect(screen.getByText('Rounds: 1')).toBeTruthy();
    expect(screen.getByText('Leader correct: 1/1')).toBeTruthy();
    expect(screen.getByText('Avg error: 1.5 pts')).toBeTruthy();

    // Another position is another round.
    act(() => {
      useGameStore.getState().navigateBack();
    });
    await reveal();
    expect(screen.getByText('Rounds: 2')).toBeTruthy();
    expect(screen.getByText('Leader correct: 1/2')).toBeTruthy();
  });
});
