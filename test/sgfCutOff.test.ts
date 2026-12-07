import { beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/store/gameStore';
import { analysisQueue } from '../src/utils/analysisQueue';
import { parseSgf, SGF_TRUNCATED_WARNING } from '../src/utils/sgf';

/**
 * A file that stops before its closing `)` -- an interrupted download, a copy
 * cut short -- used to be refused whole with `Invalid SGF: expected ")"`. What
 * came before the break is a perfectly good game; it opens, with a warning.
 */
describe('a cut-off SGF file', () => {
  it('keeps every move before the break', () => {
    const result = parseSgf('(;GM[1]FF[4]SZ[19]PB[Ann];B[pd];W[dp];B[pp]');
    expect(result.moves.map(({ player }) => player)).toEqual(['black', 'white', 'black']);
    expect(result.tree.props.PB).toEqual(['Ann']);
    expect(result.truncated).toBe(true);
  });

  it('drops a move whose point the file cut off instead of playing a pass', () => {
    const result = parseSgf('(;GM[1]FF[4]SZ[19];B[pd];W[d');
    expect(result.moves).toEqual([{ x: 15, y: 3, player: 'black' }]);
    expect(result.tree.children[0]!.children[0]?.props.W).toBeUndefined();
    expect(result.truncated).toBe(true);
  });

  it('drops a comment cut off partway', () => {
    const result = parseSgf('(;GM[1]FF[4]SZ[19];B[pd]C[a long thought abou');
    expect(result.tree.children[0]!.props.C).toBeUndefined();
    expect(result.tree.children[0]!.props.B).toEqual(['pd']);
  });

  it('keeps the variations that closed before the break', () => {
    const result = parseSgf('(;GM[1]FF[4]SZ[19];B[pd](;W[dd];B[dp])(;W[dp];B[d');
    const afterFirst = result.tree.children[0]!;
    expect(afterFirst.children.map((child) => child.props.W?.[0])).toEqual(['dd', 'dp']);
    expect(afterFirst.children[0]!.children[0]!.props.B).toEqual(['dp']);
    expect(result.truncated).toBe(true);
  });

  it('is not flagged when the file is whole', () => {
    expect(parseSgf('(;GM[1]FF[4]SZ[19];B[pd])').truncated).toBeUndefined();
  });

  it('still refuses text that holds no game', () => {
    expect(() => parseSgf('(')).toThrow('Invalid SGF');
    expect(() => parseSgf('nothing here')).toThrow('Invalid SGF');
  });
});

describe('opening a cut-off file', () => {
  beforeEach(() => {
    analysisQueue.cancelWhere(() => true, 'test reset');
    analysisQueue.clearCache();
    useGameStore.getState().resetGame();
    useGameStore.setState({ notification: null, sgfLoadWarning: null });
  });

  it('warns that the game is incomplete', () => {
    useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[19];B[pd];W[dp]'));
    useGameStore.getState().navigateEnd();
    expect(useGameStore.getState().moveHistory).toHaveLength(2);
    expect(useGameStore.getState().sgfLoadWarning).toBe(SGF_TRUNCATED_WARNING);
  });

  it('says nothing about a whole file', () => {
    useGameStore.getState().loadGame(parseSgf('(;GM[1]FF[4]SZ[19];B[pd];W[dp])'));
    expect(useGameStore.getState().sgfLoadWarning).toBeNull();
  });
});

describe('a board larger than 19x19', () => {
  it('is refused with a reason that names the size, not the moves', () => {
    // Read as 19x19, this failed on the first stone past line 19 with
    // "B move ... is outside the 19x19 board", which blamed the file.
    expect(() => parseSgf('(;GM[1]FF[4]SZ[21];B[ss];W[tt];B[uu])')).toThrow(
      'Boards larger than 19×19 are not supported; this game is 21×21.',
    );
    expect(() => parseSgf('(;GM[1]FF[4]SZ[25])')).toThrow('this game is 25×25');
  });

  it('leaves the supported sizes alone', () => {
    for (const size of [5, 9, 13, 19]) {
      expect(parseSgf(`(;GM[1]FF[4]SZ[${size}];B[aa])`).moves).toHaveLength(1);
    }
  });
});
