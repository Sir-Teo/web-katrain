import { expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';

it('Back to main branch makes Forward and End follow the main line again', () => {
  const state = useGameStore.getState;
  state().resetGame();
  state().loadGame(parseSgf('(;GM[1]SZ[9];B[dd](;W[ee](;B[ff])(;B[gg]))(;W[cc];B[bb]))'));
  const fork = state().rootNode.children[0]!;
  const main = fork.children[0]!;
  // Remember a variation at each fork. Both preferences would divert End.
  state().jumpToNode(main.children[1]!);
  state().jumpToNode(fork.children[1]!.children[0]!);
  state().undoToMainBranch();

  expect(state().currentNode).toBe(fork);
  state().navigateForward();
  expect(state().currentNode).toBe(main);
  state().navigateEnd();
  expect(state().currentNode).toBe(main.children[0]);
});
