import { describe, expect, it } from 'vitest';
import { buildReportGraphGeometry } from '../src/components/ReportPrintGraph';
import type { BoardState, GameNode } from '../src/types';
import { collectReportGraphPoints, getEntryContinuation } from '../src/utils/gameReport';
import { buildContinuationDiagram, CONTINUATION_DIAGRAM_MOVES } from '../src/utils/kifuDiagrams';

const emptyBoard = (size = 9): BoardState => Array.from({ length: size }, () => Array.from({ length: size }, () => null));

describe('the suggested line on a printed mistake diagram', () => {
  it('numbers the moves on the position, alternating from the player to move', () => {
    const diagram = buildContinuationDiagram({ board: emptyBoard(), firstPlayer: 'white', moves: ['C3', 'G7', 'pass', 'D4'] });

    expect(diagram.markers).toEqual([
      { x: 2, y: 6, text: '1', player: 'white' },
      { x: 6, y: 2, text: '2', player: 'black' },
      { x: 3, y: 5, text: '4', player: 'black' },
    ]);
    expect(diagram.board[6]![2]).toBe('white');
    expect(diagram.board[5]![3]).toBe('black');
    expect(diagram.passes).toEqual([3]);
    expect(diagram.shown).toBe(4);
  });

  it('notes a move onto a numbered point or a stone of the position instead of stacking stones', () => {
    const board = emptyBoard();
    board[4]![4] = 'black'; // E5, captured in the line and retaken
    const diagram = buildContinuationDiagram({ board, firstPlayer: 'black', moves: ['C3', 'E5', 'C3'] });

    expect(diagram.markers.map((marker) => marker.text)).toEqual(['1']);
    expect(diagram.repeats).toEqual([
      { move: 2, at: 'E5' },
      { move: 3, at: 1 },
    ]);
  });

  it('leaves the original board alone and stops at the first move it cannot read', () => {
    const board = emptyBoard();
    const diagram = buildContinuationDiagram({ board, firstPlayer: 'black', moves: ['A1', 'Z9', 'B2'] });

    expect(board.flat().every((cell) => cell === null)).toBe(true);
    expect(diagram.markers).toHaveLength(1);
    expect(diagram.shown).toBe(1);
  });

  it('numbers a long line only as far as a diagram can be read', () => {
    const moves = Array.from({ length: 30 }, (_, i) => `${'ABCDEFGHJ'[i % 9]}${Math.floor(i / 9) + 1}`);
    const diagram = buildContinuationDiagram({ board: emptyBoard(), firstPlayer: 'black', moves });

    expect(diagram.shown).toBe(CONTINUATION_DIAGRAM_MOVES);
    expect(diagram.markers).toHaveLength(CONTINUATION_DIAGRAM_MOVES);
  });

  it('starts the line with the engine choice when the PV does not', () => {
    expect(getEntryContinuation({ topMove: 'D4', pv: ['D4', 'C3'] })).toEqual(['D4', 'C3']);
    expect(getEntryContinuation({ topMove: 'D4', pv: ['C3', 'E5'] })).toEqual(['D4', 'C3', 'E5']);
    expect(getEntryContinuation({ topMove: 'D4', pv: undefined })).toEqual(['D4']);
    expect(getEntryContinuation({ topMove: undefined, pv: ['C3'] })).toEqual(['C3']);
  });
});

/** Just enough of a node for the graph: its move number and root values. */
const graphNode = (moveNumber: number, winRate?: number, scoreLead?: number): GameNode =>
  ({
    gameState: { moveHistory: Array.from({ length: moveNumber }) },
    analysis: winRate === undefined ? null : { rootWinRate: winRate, rootScoreLead: scoreLead },
  }) as unknown as GameNode;

describe('the printed win-rate and score graph', () => {
  it('keeps one point per move, with gaps where a position has no analysis', () => {
    const points = collectReportGraphPoints([
      graphNode(0, 0.5, 0),
      graphNode(1, 0.55, 1.5),
      graphNode(1, 0.6, 2), // a comment node after move 1: the later values win
      graphNode(2),
      graphNode(3, 0.3, -4),
    ]);

    expect(points).toEqual([
      { moveNumber: 0, winRate: 0.5, scoreLead: 0 },
      { moveNumber: 1, winRate: 0.6, scoreLead: 2 },
      { moveNumber: 2, winRate: null, scoreLead: null },
      { moveNumber: 3, winRate: 0.3, scoreLead: -4 },
    ]);
    expect(collectReportGraphPoints([graphNode(0, 0.5, 0), graphNode(1, 0.5, 0), graphNode(2, 0.5, 0)], { start: 1, end: 1 })).toEqual([
      { moveNumber: 1, winRate: 0.5, scoreLead: 0 },
    ]);
  });

  it('draws both lines, breaking each where analysis is missing', () => {
    const geometry = buildReportGraphGeometry([
      { moveNumber: 0, winRate: 0.5, scoreLead: 0 },
      { moveNumber: 1, winRate: 0.7, scoreLead: 3 },
      { moveNumber: 2, winRate: null, scoreLead: null },
      { moveNumber: 3, winRate: 0.2, scoreLead: -12 },
      { moveNumber: 4, winRate: 0.1, scoreLead: -14 },
    ]);

    expect(geometry.winPath.match(/M/g)).toHaveLength(2);
    expect(geometry.scorePath.match(/M/g)).toHaveLength(2);
    // The score axis rounds up to a multiple of five around the largest lead.
    expect(geometry.scoreScale).toBe(15);
    // Black ahead is up on both scales, and an even game sits in the middle.
    expect(geometry.yOfWin(1)).toBe(geometry.plot.top);
    expect(geometry.yOfWin(0)).toBe(geometry.plot.bottom);
    expect(geometry.yOfScore(0)).toBe(geometry.yOfWin(0.5));
  });

  it('stacks the numbers of mistakes played close together instead of overprinting them', () => {
    const points = Array.from({ length: 201 }, (_, moveNumber) => ({ moveNumber, winRate: 0.5, scoreLead: 0 }));
    const geometry = buildReportGraphGeometry(
      points,
      [
        { moveNumber: 100, label: '100' },
        { moveNumber: 101, label: '101' },
        { moveNumber: 150, label: '150' },
        { moveNumber: 400, label: '400' },
      ],
      [{ moveNumber: 50, label: 'Middle game' }]
    );

    expect(geometry.markers.map((marker) => [marker.label, marker.row])).toEqual([
      ['100', 0],
      ['101', 1],
      ['150', 0],
    ]);
    expect(geometry.boundaries.map((boundary) => boundary.label)).toEqual(['Middle game']);
    expect(geometry.xTicks.map((tick) => tick.label)).toEqual(['0', '20', '40', '60', '80', '100', '120', '140', '160', '180', '200']);
  });
});
