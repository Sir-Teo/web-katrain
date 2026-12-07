// @vitest-environment happy-dom
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { recordCanvas, renderBoard, stubLayout } from './helpers/renderBoard';

const s = () => useGameStore.getState();

beforeEach(() => {
  stubLayout();
  recordCanvas();
  s().startNewGame({ komi: 6.5, rules: 'japanese', boardSize: 9, handicap: 0 });
  if (s().isEditMode) s().toggleEditMode();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the board click-suppression flag', () => {
  it('is cleared by every new press, before any button check', () => {
    // A right-click or a cancelled touchend set it with no click to follow,
    // and it swallowed the next real click: a right-click mark, then a left
    // click that placed no stone.
    const board = renderBoard();

    fireEvent.pointerDown(board.surface, { ...board.at(2, 2), button: 2, pointerType: 'mouse' });
    fireEvent.contextMenu(board.surface, { ...board.at(2, 2), button: 2 });
    expect(s().currentNode.properties?.MA).toEqual(['cc']);
    expect(s().currentNode.gameState.moveHistory).toHaveLength(0);

    fireEvent.pointerDown(board.surface, { ...board.at(4, 4), button: 0, pointerType: 'mouse' });
    fireEvent.pointerUp(board.surface, { ...board.at(4, 4), button: 0, pointerType: 'mouse' });
    fireEvent.click(board.surface, { ...board.at(4, 4), button: 0 });

    expect(s().currentNode.gameState.moveHistory).toHaveLength(1);
    expect(s().board[4]![4]).toBe('black');
  });

  it('still swallows a click that follows the press that marked a point', () => {
    // A long press on a touch screen opens the context menu -- which marks
    // the point -- and a click can still arrive when the finger lifts.
    const board = renderBoard();

    fireEvent.pointerDown(board.surface, { ...board.at(2, 2), button: 0, pointerType: 'touch' });
    fireEvent.contextMenu(board.surface, { ...board.at(2, 2), button: 0 });
    fireEvent.click(board.surface, { ...board.at(2, 2), button: 0 });

    expect(s().currentNode.properties?.MA).toEqual(['cc']);

    expect(s().currentNode.gameState.moveHistory).toHaveLength(0);
  });
});
