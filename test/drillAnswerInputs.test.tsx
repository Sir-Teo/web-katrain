// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import type { AnalysisResult, CandidateMove } from '../src/types';
import { recordCanvas, renderBoard, stubLayout, type RenderedBoard } from './helpers/renderBoard';

vi.mock('../src/engine/katago/client', async (importOriginal) =>
  (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal<object>()));

const s = () => useGameStore.getState();

const candidate = (x: number, y: number, pointsLost: number, order: number, scoreLead: number): CandidateMove => ({
  x, y, winRate: 0.5, scoreLead, visits: 200, pointsLost, order,
});
const analysis = (rootScoreLead: number, moves: CandidateMove[]): AnalysisResult => ({
  rootWinRate: 0.5, rootScoreLead, moves, territory: [],
});

/** Black played K10 where the review wanted Q4; the drill asks for a better move. */
const startDrill = () => {
  s().resetGame();
  s().clearNotification();
  const parent = s().currentNode;
  parent.analysis = analysis(0.8, [candidate(15, 15, 0, 0, 1), candidate(3, 15, 0.5, 1, 0.5)]);
  s().playMove(9, 9);
  s().currentNode.analysis = analysis(-5.2, [candidate(3, 3, 0, 0, -5.2)]);
  s().startMistakeDrill('both');
  expect(s().mistakeDrill?.phase).toBe('asking');
  expect(s().currentNode).toBe(parent);
  return parent;
};

/** The drill took the answer, and the guess did not go into the game. */
const expectAnswered = (parent: ReturnType<typeof startDrill>) => {
  const drill = s().mistakeDrill!;
  expect(drill.phase === 'answered' || drill.pendingGuess != null).toBe(true);
  expect(s().currentNode).toBe(parent);
  expect(parent.children).toHaveLength(1);
};

let board: RenderedBoard;

beforeEach(() => {
  stubLayout();
  recordCanvas();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  s().stopMistakeDrill?.();
});

describe('answering a drill or punish quiz on the board', () => {
  // Held in the click handler alone, a tap on a phone -- whose touchend
  // cancels the click -- played the guess as a move while the drill kept
  // asking.
  it('takes a click as the answer', () => {
    const parent = startDrill();
    board = renderBoard({ uiMode: 'analyze' });

    fireEvent.pointerDown(board.surface, { ...board.at(15, 15), button: 0, pointerType: 'mouse' });
    fireEvent.click(board.surface, { ...board.at(15, 15), button: 0 });

    expectAnswered(parent);
  });

  it('takes a tap as the answer', () => {
    // In play mode the board handles the tap itself and cancels the click
    // that would follow, so the click handler never sees it.
    const parent = startDrill();
    board = renderBoard({ uiMode: 'play' });
    const point = board.at(15, 15);
    const touch = { identifier: 1, clientX: point.clientX, clientY: point.clientY, target: board.surface };
    const touches = (...list: (typeof touch)[]) => Object.assign(list, { item: (index: number) => list[index] ?? null });

    act(() => {
      fireEvent.touchStart(board.surface, { touches: touches(touch), changedTouches: touches(touch) });
      fireEvent.touchEnd(board.surface, { touches: touches(), changedTouches: touches(touch) });
    });

    expectAnswered(parent);
  });

  it('takes Enter on the keyboard cursor as the answer', () => {
    const parent = startDrill();
    board = renderBoard({ uiMode: 'analyze' });

    fireEvent.keyDown(document.body, { key: 'Tab' });
    act(() => board.surface.focus());
    fireEvent.keyDown(board.surface, { key: 'ArrowRight' });
    fireEvent.keyDown(board.surface, { key: 'Enter' });

    expectAnswered(parent);
  });
});
