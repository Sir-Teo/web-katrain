import { useGameStore } from '../../src/store/gameStore';
import type { GameNode } from '../../src/types';
import { parseSgf } from '../../src/utils/sgf';
import { reviewedTwelveMoveGame } from './reviewedGame';

const sgfPoint = (x: number, y: number) => String.fromCharCode(97 + x) + String.fromCharCode(97 + y);

/**
 * The shared twelve-move reviewed game, loaded through the real store, with
 * every node carrying the fixture's analysis as if the engine had already
 * searched it. Returns the main line, root first; the store is left where
 * loading a game leaves it, at the start.
 */
export const loadReviewedGameIntoStore = (): GameNode[] => {
  const fixture = reviewedTwelveMoveGame();
  const moves = fixture.nodes
    .map((node) => `;${node.move!.player === 'black' ? 'B' : 'W'}[${sgfPoint(node.move!.x, node.move!.y)}]`)
    .join('');
  const store = useGameStore.getState();
  store.loadGame(parseSgf(`(;GM[1]SZ[19]PB[Student]PW[Rival]RE[W+1.5]${moves})`));
  const line: GameNode[] = [useGameStore.getState().rootNode];
  while (line[line.length - 1]!.children[0]) line.push(line[line.length - 1]!.children[0]!);
  line[0]!.analysis = fixture.root.analysis;
  fixture.nodes.forEach((node, index) => {
    line[index + 1]!.analysis = node.analysis;
  });
  // The board reads the tree through its version; analysis written straight
  // onto nodes needs the bump an engine result would have made.
  useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 }));
  return line;
};
