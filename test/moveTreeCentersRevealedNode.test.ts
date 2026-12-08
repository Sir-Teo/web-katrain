// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { useGameStore } from '../src/store/gameStore';
import type { GameNode } from '../src/types';
import { computeMoveTreeLayout, flattenMoveTree } from '../src/utils/moveTreeLayout';
import { parseSgf } from '../src/utils/sgf';
import { holdLayoutWorker, longGameSgf, type HeldLayoutWorker } from './helpers/moveTreeDom';

let worker: HeldLayoutWorker;
beforeEach(() => {
  worker = holdLayoutWorker();
});
afterEach(() => {
  cleanup();
  worker.restore();
  vi.restoreAllMocks();
  act(() => useGameStore.getState().resetGame());
});

const mainLine = (root: GameNode, moves: number) => {
  let node = root;
  for (let i = 0; i < moves; i += 1) node = node.children[0]!;
  return node;
};

describe('move tree centring', () => {
  it('centres a move revealed from a folded branch once the layout holding it arrives', () => {
    // A large tree keeps its old worker layout on screen while the next is
    // computed. A move revealed from a folded branch is not in the old one, so
    // centring could not happen yet -- and marking it done anyway meant the
    // new layout never scrolled to it.
    act(() => useGameStore.getState().loadGame(parseSgf(longGameSgf(250, [{ at: 10, length: 6 }]))));
    const { rootNode } = useGameStore.getState();
    const head = mainLine(rootNode, 9).children[1]!;
    act(() => {
      useGameStore.getState().jumpToNode(rootNode);
      useGameStore.getState().toggleBranchCollapse(head.id);
    });
    expect(head.collapsed).toBe(true);

    const scrollTo = vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(() => undefined);
    render(createElement(MoveTree));
    worker.reply();
    expect(scrollTo).toHaveBeenCalled();

    // Into the folded branch: the tree asks for a layout that unfolds it.
    const hidden = head.children[0]!.children[0]!;
    scrollTo.mockClear();
    const asked = worker.requests.length;
    act(() => useGameStore.getState().jumpToNode(hidden));
    expect(worker.requests.length).toBe(asked + 1);
    expect(scrollTo, 'nothing to centre on until the layout holds the move').not.toHaveBeenCalled();

    worker.reply();
    const target = computeMoveTreeLayout(flattenMoveTree(rootNode, new Set([head.id]))).nodes.find((node) => node.id === hidden.id)!;
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo.mock.calls[0]![0]).toMatchObject({ left: target.x, top: target.y });
  });
});
