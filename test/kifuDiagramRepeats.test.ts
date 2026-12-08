// @vitest-environment happy-dom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { KifuPrintModal } from '../src/components/KifuPrintModal';
import { useGameStore } from '../src/store/gameStore';
import { buildKifuDiagrams } from '../src/utils/kifuDiagrams';
import { parseSgf } from '../src/utils/sgf';
import { setMediaType } from './helpers/viewport';
import type { GameNode, Player } from '../src/types';

/** Just enough of a node for the builder, which reads `move` and the board. */
const node = (x: number, y: number, player: Player): GameNode =>
  ({ move: { x, y, player }, gameState: { board: [] } } as unknown as GameNode);

const play = (points: Array<[number, number]>): GameNode[] =>
  points.map(([x, y], i) => node(x, y, i % 2 === 0 ? 'black' : 'white'));

describe('a point played twice in one diagram', () => {
  it('keeps the first number and notes the second underneath', () => {
    // A stone captured and the point taken again, which happens in any game
    // with a fight in it. Drawing both put two numbers on one intersection:
    // measured on a 296-move game at 100 to a diagram, 102 pairs of labels
    // overlapped, the worst by 35.7px of a 37px cell.
    const [diagram] = buildKifuDiagrams(play([[3, 3], [4, 4], [3, 3]]), 'all');

    expect(diagram!.markers.map((m) => m.text)).toEqual(['1', '2']);
    expect(diagram!.repeats).toEqual([{ move: 3, at: 1 }]);
  });

  it('records every later move on the point, against the first', () => {
    const [diagram] = buildKifuDiagrams(play([[3, 3], [4, 4], [3, 3], [3, 3]]), 'all');

    expect(diagram!.markers).toHaveLength(2);
    expect(diagram!.repeats).toEqual([{ move: 3, at: 1 }, { move: 4, at: 1 }]);
  });

  it('says nothing when every point is played once', () => {
    const [diagram] = buildKifuDiagrams(play([[3, 3], [4, 4], [5, 5]]), 'all');

    expect(diagram!.markers).toHaveLength(3);
    expect(diagram!.repeats).toEqual([]);
  });

  it('starts fresh in each diagram, because each numbers only its own range', () => {
    // The same point in two chunks is two numbers on two boards, not a repeat:
    // move 1 and move 11 are both at 3,3, either side of a ten-move split.
    const points: Array<[number, number]> = [[3, 3]];
    for (let i = 1; i < 10; i += 1) points.push([i, 9]);
    points.push([3, 3]);
    const diagrams = buildKifuDiagrams(play(points), 10);

    expect(diagrams).toHaveLength(2);
    expect(diagrams[0]!.repeats).toEqual([]);
    expect(diagrams[1]!.repeats).toEqual([]);
    expect(diagrams[1]!.markers.map((m) => m.text)).toEqual(['11']);
  });

  it('does not treat two passes as the same point', () => {
    // A pass is x/y of -1 and is skipped before any of this.
    const [diagram] = buildKifuDiagrams(play([[-1, -1], [3, 3], [-1, -1]]), 'all');

    expect(diagram!.markers.map((m) => m.text)).toEqual(['2']);
    expect(diagram!.repeats).toEqual([]);
  });
});

describe('the diagram carries its note to the page', () => {
  /** Six moves on 9x9, the last retaking the corner Black 1 was captured from. */
  const renderPrintModal = () => {
    act(() => {
      useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[9];B[aa];W[ba];B[ii];W[ab];B[hh];W[aa])'));
      useGameStore.getState().navigateEnd();
    });
    render(createElement(KifuPrintModal, { onClose: () => undefined }));
    return document.querySelector<HTMLElement>('.kifu-diagram-repeats');
  };

  afterEach(() => {
    cleanup();
    setMediaType('screen');
  });

  it('prints them under the board, as a kifu does', () => {
    const note = renderPrintModal();
    expect(note?.textContent).toBe('6 at 1');
    // Under its own board, after the figure.
    const board = note!.parentElement!.querySelector('svg')!;
    expect(board.compareDocumentPosition(note!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('gives the note the same ink as the caption when printed', () => {
    // Without this it prints in a muted theme colour meant for a screen.
    const note = renderPrintModal()!;
    setMediaType('print');
    const caption = note.parentElement!.querySelector('.kifu-diagram-caption')!;
    expect(getComputedStyle(note).color).toBe('#334155');
    expect(getComputedStyle(note).color).toBe(getComputedStyle(caption).color);
  });

  it('draws a numbered stone as the move it numbers, not what holds the point at the end', () => {
    // Black 1 was captured and White 4 took the point: the final board shows
    // white there, and the black "1" sat on a white stone in white ink.
    const size = 9;
    const finalBoard = Array.from({ length: size }, () => Array<Player | null>(size).fill(null));
    finalBoard[0]![0] = 'white';
    const moves = play([[0, 0], [0, 1], [8, 8], [0, 0]]);
    for (const move of moves) (move as { gameState: { board: unknown } }).gameState.board = finalBoard;

    const [diagram] = buildKifuDiagrams(moves, 'all');
    expect(diagram!.markers.find((m) => m.text === '1')).toMatchObject({ x: 0, y: 0, player: 'black' });
    expect(diagram!.board[0]![0]).toBe('black');
    expect(diagram!.repeats).toEqual([{ move: 4, at: 1 }]);
    expect(finalBoard[0]![0]).toBe('white');
  });
});
