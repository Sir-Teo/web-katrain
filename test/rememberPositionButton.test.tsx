// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RememberPositionButton } from '../src/components/RememberPositionButton';
import { useGameStore } from '../src/store/gameStore';
import type { CandidateMove } from '../src/types';

/**
 * The Remember position button is icon-only, so its tooltip is all a sighted
 * user reads, and what a voice-control user will say to press it. Its
 * accessible name has to carry the same words.
 */
const renderButton = (): HTMLButtonElement => {
  const { container } = render(<RememberPositionButton variant="panel" />);
  return container.querySelector<HTMLButtonElement>('button[data-remember-position]')!;
};

const withAnalysis = () => {
  const node = useGameStore.getState().currentNode;
  const move = { x: 3, y: 3, winRate: 0.5, scoreLead: 0.5, visits: 10, order: 0, pointsLost: 0 } as unknown as CandidateMove;
  node.analysis = { rootWinRate: 0.5, rootScoreLead: 0.5, moves: [move] } as unknown as typeof node.analysis;
  // Analysis lands in place; a fresh state object lets the store's readers see it.
  useGameStore.setState({ currentNode: node });
};

afterEach(() => {
  cleanup();
  useGameStore.getState().resetGame();
});

describe('the Remember position button', () => {
  it('is named with the tooltip it shows once the position has analysis', () => {
    useGameStore.getState().resetGame();
    withAnalysis();
    const button = renderButton();
    expect(button.disabled).toBe(false);
    expect(button.title).toBe('Remember this position — save it to Practice');
    expect(button.getAttribute('aria-label')).toBe(button.title);
  });

  it('keeps its short name while it is off and the tooltip gives the reason', () => {
    useGameStore.getState().resetGame();
    const button = renderButton();
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Remember this position');
    expect(button.title).toBe('Analyze this position first to save it for practice');
  });
});
