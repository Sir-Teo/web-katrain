// @vitest-environment happy-dom
import { useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reviewedTwelveMoveGame } from './helpers/reviewedGame';

// The list reads a slice of the store; a controllable one keeps the test to
// what a click on a row does.
const storeState: Record<string, unknown> = {};
vi.mock('../src/store/gameStore', () => ({
  useGameStore: Object.assign(
    (selector: (state: Record<string, unknown>) => unknown) => selector(storeState),
    { getState: () => storeState, subscribe: () => () => undefined },
  ),
}));

const { CandidateMoveList } = await import('../src/components/CandidateMoveList');
const actualStore = await vi.importActual<typeof import('../src/store/gameStore')>('../src/store/gameStore');

const playMove = vi.fn();
const position = () => reviewedTwelveMoveGame().nodes[3]!;

beforeEach(() => {
  playMove.mockReset();
  for (const key of Object.keys(storeState)) delete storeState[key];
  Object.assign(storeState, {
    currentNode: position(),
    rootNode: reviewedTwelveMoveGame().root,
    komi: 6.5,
    settings: actualStore.useGameStore.getState().settings,
    mistakeDrill: null,
    punishQuizArmedNodeId: null,
    readFirst: null,
    isAnalysisMode: true,
    playMove,
    passTurn: vi.fn(),
    addPvVariation: vi.fn(),
  });
});

afterEach(cleanup);

/** The list as the panels use it: the parent keeps which row is on the board. */
const Harness = () => {
  const [hovered, setHovered] = useState<string | null>(null);
  return <CandidateMoveList hoveredKey={hovered} onHover={(move) => setHovered(move ? `${move.x},${move.y}` : null)} />;
};

const firstRow = (container: HTMLElement) => {
  const button = container.querySelector<HTMLButtonElement>('.candidate-row');
  if (!button) throw new Error('no candidate row');
  return { button, group: button.closest('.candidate-row-group')! };
};

describe('clicking a candidate row', () => {
  it('plays the move when a mouse click lands before the hover is drawn', () => {
    const { container } = render(<Harness />);
    const { button, group } = firstRow(container);
    // One act: React draws nothing between the pointer's arrival and the
    // click, as on a slow machine. The click used to read the row as unhovered.
    act(() => {
      fireEvent.pointerEnter(group, { pointerType: 'mouse' });
      fireEvent.click(button);
    });
    expect(playMove).toHaveBeenCalledTimes(1);
  });

  it('plays with a mouse once the hover is drawn', () => {
    const { container } = render(<Harness />);
    const { button, group } = firstRow(container);
    fireEvent.pointerEnter(group, { pointerType: 'mouse' });
    expect(button.className).toContain('is-active');
    fireEvent.click(button);
    expect(playMove).toHaveBeenCalledTimes(1);
  });

  it('plays for a mouse already resting on a redrawn list, which sends no enter', () => {
    const { container } = render(<Harness />);
    const { button } = firstRow(container);
    fireEvent.pointerDown(button, { pointerType: 'mouse' });
    fireEvent.click(button);
    expect(playMove).toHaveBeenCalledTimes(1);
  });

  it('previews on the first tap and plays on the second', () => {
    const { container } = render(<Harness />);
    const { button, group } = firstRow(container);
    fireEvent.pointerEnter(group, { pointerType: 'touch' });
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    fireEvent.click(button);
    expect(playMove).not.toHaveBeenCalled();
    expect(button.className).toContain('is-active');
    fireEvent.click(button);
    expect(playMove).toHaveBeenCalledTimes(1);
  });

  it('previews again after the pointer has left and the move was played', () => {
    const { container } = render(<Harness />);
    const { button, group } = firstRow(container);
    fireEvent.pointerEnter(group, { pointerType: 'mouse' });
    fireEvent.click(button);
    fireEvent.pointerLeave(group, { pointerType: 'mouse' });
    // A tap with no hover first: a preview, not a second move.
    fireEvent.click(button);
    expect(playMove).toHaveBeenCalledTimes(1);
  });
});
