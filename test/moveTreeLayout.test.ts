// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { holdLayoutWorker, longGameSgf, type HeldLayoutWorker } from './helpers/moveTreeDom';
import type { GameNode, GameState } from '../src/types';
import {
  computeMoveTreeLayout,
  flattenMoveTree,
  getMoveTreeMinimapKeyboardScroll,
  getMoveTreeMinimapViewportRect,
  getMoveTreeMinimapTransform,
  getVisibleMoveTreeItems,
  shouldShowMoveTreeMinimap,
  type MoveTreeLayoutItem,
} from '../src/utils/moveTreeLayout';

const item = (id: string, parentId: string | null, player: 'black' | 'white' | null = null): MoveTreeLayoutItem => ({
  id,
  parentId,
  label: id,
  player,
  isRoot: parentId === null,
  autoUndo: false,
  collapsedCount: 0,
});

const makeState = (): GameState => ({
  board: [[null]],
  currentPlayer: 'black',
  moveHistory: [],
  capturedBlack: 0,
  capturedWhite: 0,
  komi: 6.5,
});

const makeNode = (id: string, parent: GameNode | null): GameNode => {
  const node: GameNode = {
    id,
    parent,
    children: [],
    move: null,
    gameState: makeState(),
    properties: {},
  };
  parent?.children.push(node);
  return node;
};

describe('move tree layout', () => {
  it('lays out mainline and branches with stable parent-before-child positions', () => {
    const items = [
      item('root', null),
      item('a', 'root', 'black'),
      item('b', 'a', 'white'),
      item('branch', 'a', 'white'),
      item('branch-child', 'branch', 'black'),
    ];
    const layout = computeMoveTreeLayout(items);

    const root = layout.nodes.find((node) => node.id === 'root');
    const a = layout.nodes.find((node) => node.id === 'a');
    const b = layout.nodes.find((node) => node.id === 'b');
    const branch = layout.nodes.find((node) => node.id === 'branch');

    expect(root?.gridX).toBe(0);
    expect(a?.gridX).toBe(1);
    expect(b?.gridX).toBe(2);
    expect(branch?.gridX).toBe(2);
    expect(branch?.gridY).toBeGreaterThanOrEqual(b?.gridY ?? 0);
    expect(layout.edges.map((edge) => edge.id)).toContain('a->branch');
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);

    const vertical = computeMoveTreeLayout(items, 'vertical');
    const verticalRoot = vertical.nodes.find((node) => node.id === 'root');
    const verticalA = vertical.nodes.find((node) => node.id === 'a');
    const verticalB = vertical.nodes.find((node) => node.id === 'b');
    const verticalBranch = vertical.nodes.find((node) => node.id === 'branch');

    expect(verticalA?.x).toBe(verticalRoot?.x);
    expect(verticalA?.y).toBeGreaterThan(verticalRoot?.y ?? 0);
    expect(verticalBranch?.x).toBeGreaterThan(verticalB?.x ?? 0);
    expect(vertical.height).toBeGreaterThan(vertical.width);
    expect(vertical.edges.find((edge) => edge.id === 'a->branch')?.points).toBe(
      `${verticalA?.x},${verticalA?.y} ${verticalBranch?.x},${verticalA?.y} ${verticalBranch?.x},${verticalBranch?.y}`
    );
  });

  it('labels setup-only child nodes without marking them as root', () => {
    const root = makeNode('root', null);
    const setup = makeNode('setup', root);
    setup.properties = { AB: ['aa'], AW: ['bb'] };

    expect(flattenMoveTree(root)).toEqual([
      expect.objectContaining({ id: 'root', label: 'Root', isRoot: true }),
      expect.objectContaining({ id: 'setup', label: 'Setup 2', isRoot: false, player: null }),
    ]);
  });

  it('filters nodes and elbow edges to the visible viewport with overscan', () => {
    const items: MoveTreeLayoutItem[] = [item('root', null)];
    for (let i = 1; i <= 80; i++) {
      items.push(item(`m${i}`, i === 1 ? 'root' : `m${i - 1}`, i % 2 === 0 ? 'white' : 'black'));
    }

    const layout = computeMoveTreeLayout(items);
    const visible = getVisibleMoveTreeItems(layout, { left: 0, top: 0, width: 120, height: 80 }, 0);

    expect(visible.nodes.length).toBeLessThan(layout.nodes.length);
    expect(visible.nodes.some((node) => node.id === 'root')).toBe(true);
    expect(visible.edges.length).toBeLessThan(layout.edges.length);
  });

  it('maps the scrolled viewport onto a bounded minimap rect', () => {
    expect(getMoveTreeMinimapTransform({ width: 1000, height: 250 }, { width: 200, height: 100 })).toEqual({
      scale: 0.2,
      renderedWidth: 200,
      renderedHeight: 50,
      offsetX: 0,
      offsetY: 25,
    });

    const rect = getMoveTreeMinimapViewportRect(
      { width: 1000, height: 500 },
      { left: 250, top: 125, width: 500, height: 250 },
      { width: 200, height: 100 }
    );

    expect(rect).toEqual({ x: 50, y: 25, width: 100, height: 50 });

    const clamped = getMoveTreeMinimapViewportRect(
      { width: 1000, height: 500 },
      { left: 900, top: 450, width: 500, height: 250 },
      { width: 200, height: 100 }
    );

    expect(clamped.x + clamped.width).toBeLessThanOrEqual(200);
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(100);
  });

  it('only shows the minimap for scrollable trees with enough viewport room', () => {
    const minimap = { width: 156, height: 88 };

    expect(shouldShowMoveTreeMinimap({ width: 60, height: 44 }, { left: 0, top: 0, width: 280, height: 44 }, minimap)).toBe(false);
    expect(shouldShowMoveTreeMinimap({ width: 1000, height: 500 }, { left: 0, top: 0, width: 280, height: 44 }, minimap)).toBe(false);
    expect(shouldShowMoveTreeMinimap({ width: 1000, height: 500 }, { left: 0, top: 0, width: 280, height: 180 }, minimap)).toBe(true);
  });

  it('maps minimap keyboard panning to clamped scroll positions', () => {
    const layout = { width: 1000, height: 500 };
    const viewport = { left: 250, top: 100, width: 200, height: 100 };

    expect(getMoveTreeMinimapKeyboardScroll(layout, viewport, 'ArrowRight')).toEqual({ left: 394, top: 100 });
    expect(getMoveTreeMinimapKeyboardScroll(layout, viewport, 'ArrowLeft')).toEqual({ left: 106, top: 100 });
    expect(getMoveTreeMinimapKeyboardScroll(layout, viewport, 'ArrowDown')).toEqual({ left: 250, top: 172 });
    expect(getMoveTreeMinimapKeyboardScroll(layout, viewport, 'ArrowUp')).toEqual({ left: 250, top: 28 });
    expect(getMoveTreeMinimapKeyboardScroll(layout, viewport, 'Home')).toEqual({ left: 0, top: 0 });
    expect(getMoveTreeMinimapKeyboardScroll(layout, viewport, 'End')).toEqual({ left: 800, top: 400 });
    expect(getMoveTreeMinimapKeyboardScroll(layout, { left: 760, top: 390, width: 200, height: 100 }, 'ArrowRight')).toEqual({ left: 800, top: 390 });
    expect(getMoveTreeMinimapKeyboardScroll(layout, viewport, 'Enter')).toBeNull();
  });
});

describe('the layout is keyed on shape, not on identity', () => {
  let worker: HeldLayoutWorker;
  beforeEach(() => {
    worker = holdLayoutWorker();
    act(() => {
      useGameStore.getState().loadGame(parseSgf(longGameSgf(250, [{ at: 10, length: 6 }])));
      useGameStore.getState().jumpToNode(useGameStore.getState().rootNode);
    });
  });
  afterEach(() => {
    cleanup();
    worker.restore();
    act(() => useGameStore.getState().resetGame());
  });

  it('does not ask for a new layout on every navigation step', () => {
    /**
     * The reveal set used to be built from `currentNode`, so it was a fresh Set
     * on every step and the flat tree a fresh array with it. That put the
     * layout on the critical path of walking a game: measured on a 254-node
     * tree, 30 forward steps produced 30 worker round trips, and none of them
     * changed where a node sat.
     */
    render(createElement(MoveTree));
    worker.reply();
    const asked = worker.requests.length;
    for (let step = 0; step < 30; step += 1) act(() => useGameStore.getState().navigateForward());
    // Analysis results bump the tree version without changing its shape.
    act(() => useGameStore.setState((state) => ({ treeVersion: state.treeVersion + 1 })));
    expect(worker.requests.length).toBe(asked);
  });

  it('asks again when a step reveals a collapsed branch, and not while outside it', () => {
    // A reveal changes the flattened tree but not its structure, so the key
    // has to carry it or the layout would freeze when navigating into a
    // collapsed branch.
    const { rootNode } = useGameStore.getState();
    let fork = rootNode;
    for (let i = 0; i < 9; i += 1) fork = fork.children[0]!;
    const head = fork.children[1]!;
    act(() => useGameStore.getState().toggleBranchCollapse(head.id));
    render(createElement(MoveTree));
    worker.reply();
    const asked = worker.requests.length;
    const hidden = head.children[0]!.children[0]!;
    expect(worker.requests.at(-1)!.items.some((entry) => entry.id === hidden.id)).toBe(false);

    for (let step = 0; step < 20; step += 1) act(() => useGameStore.getState().navigateForward());
    expect(worker.requests.length, 'the main line reveals nothing').toBe(asked);

    act(() => useGameStore.getState().jumpToNode(hidden));
    expect(worker.requests.length).toBe(asked + 1);
    expect(worker.requests.at(-1)!.items.some((entry) => entry.id === hidden.id)).toBe(true);
  });
});
