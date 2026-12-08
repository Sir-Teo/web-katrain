// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { MoveTree } from '../src/components/MoveTree';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';

afterEach(() => {
  cleanup();
  act(() => useGameStore.getState().resetGame());
});

describe('move tree root node', () => {
  it('fills transparent so its whole disc is clickable', () => {
    act(() => useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[9];B[ee];W[cc];B[gg])')));
    act(() => useGameStore.getState().navigateForward());
    const { container } = render(createElement(MoveTree));
    const root = container.querySelector<SVGGElement>('[data-move-tree-node-label="Root"]')!;
    // The node's own disc is the circle that carries its title.
    const disc = [...root.querySelectorAll('circle')].find((circle) => circle.querySelector('title'))!;

    // SVG shapes filled 'none' do not hit-test their interior, so a root drawn
    // that way answered clicks only on its 1px ring -- the edge polyline behind
    // it swallowed the rest, and jumping back to move 0 from the tree missed.
    // 'transparent' paints nothing and still takes the click.
    expect(disc.getAttribute('fill')).toBe('transparent');

    expect(useGameStore.getState().currentNode.parent).not.toBeNull();
    fireEvent.click(disc);
    expect(useGameStore.getState().currentNode).toBe(useGameStore.getState().rootNode);
  });
});
