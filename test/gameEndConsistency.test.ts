import { beforeEach, describe, expect, it } from 'vitest';
import { selectEndResult } from '../src/store/derivedSelectors';
import { useGameStore } from '../src/store/gameStore';
import { generateSgfFromTree, parseSgf } from '../src/utils/sgf';

const state = useGameStore.getState;

beforeEach(() => {
  state().resetGame();
});

describe('the result in the game strip', () => {
  it('waits for two ending passes after the AGA button is taken', () => {
    state().startNewGame({ boardSize: 9, rules: 'aga-button', komi: 7, handicap: 0 });
    state().passTurn();
    state().passTurn();
    expect(selectEndResult(state())).toBeNull();
    expect(state().recordCountedResult('W+6.5')).toBe(false);

    state().passTurn();
    expect(selectEndResult(state())).toBe('Game ended');
    expect(state().recordCountedResult('W+6.5')).toBe(true);
    expect(selectEndResult(state())).toBe('W+6.5');
  });

  it('recognizes ending passes even when a comment separates them', () => {
    state().loadGame(parseSgf('(;GM[1]SZ[9]RU[Japanese];B[];C[Black passes];W[])'));
    state().navigateEnd();
    expect(selectEndResult(state())).toBe('Game ended');
  });
});

describe('a recorded result and the local count', () => {
  it.each([['B+3.5', 'B+3.5'], ['0', 'Jigo'], ['Void', 'Void']])(
    'keeps RE[%s] when recounting or resigning a loaded game',
    (recorded, displayed) => {
      state().loadGame(parseSgf(`(;GM[1]SZ[9]RE[${recorded}];B[];W[])`));
      state().navigateEnd();
      const version = state().treeVersion;
      // A true return also announces the estimate and adjusts an adaptive opponent.
      expect(state().recordCountedResult('W+7.0')).toBe(false);
      state().resign('black');
      expect(state().treeVersion).toBe(version);
      expect(state().currentNode.endState).toBeFalsy();
      expect(selectEndResult(state())).toBe(displayed);
      expect(generateSgfFromTree(state().rootNode)).toContain(`RE[${recorded}]`);
    },
  );

  it('replaces an unknown result with the count on export', () => {
    state().loadGame(parseSgf('(;GM[1]SZ[9]RE[?];B[];W[])'));
    state().navigateEnd();
    expect(state().recordCountedResult('W+7.0')).toBe(true);
    expect(generateSgfFromTree(state().rootNode)).toContain('RE[W+7.0]');
  });

  it('honors corrections in Game Info even when made away from the counted node', () => {
    state().passTurn();
    state().passTurn();
    state().recordCountedResult('W+7.0');
    state().navigateStart();
    state().setRootProperty('RE', 'B+1.0');
    state().navigateEnd();
    expect(selectEndResult(state())).toBe('B+1.0');

    state().setRootProperty('RE', '');
    expect(selectEndResult(state())).toBe('Game ended');
    expect(state().recordCountedResult('Jigo')).toBe(true);
    expect(selectEndResult(state())).toBe('Jigo');
  });
});
