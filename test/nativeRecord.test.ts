import { describe, expect, it } from 'vitest';
import { blankNativeRecord, nativeRecord } from '../src/utils/nativeRecord';
import { RULES_OPTIONS } from '../src/utils/goRules';

describe('rectangular study board', () => {
  it.each(RULES_OPTIONS)('round trips a tall board under $label rules', ({id}) => {
    const game = blankNativeRecord(3, 11, id).play(0, 2, 10).play(1, -1, -1);
    const sgf = game.exportLine(2);
    expect(sgf).toContain('SZ[3:11]');
    expect(sgf).toContain(';B[ck];W[]');
    expect(nativeRecord(sgf, 'japanese').at(2)).toEqual(game.at(2));
    expect(game.at(2).rules).toBe(id);
  });

  it('branches without altering the original and retains setup and raw komi', () => {
    const game = nativeRecord('(;SZ[9:5]HA[2]PL[W]KM[0.5]RU[AGA]AB[aa][ie];W[ec];B[])','chinese');
    const branch = game.play(1, 4, 1);
    expect(game.at(2).board[1]![4]).toBeNull();
    expect(branch.at(2).board[1]![4]).toBe('black');
    expect(branch.at(2).komi).toBe(1.5);
    expect(nativeRecord(branch.exportLine(2), 'japanese').at(2)).toEqual(branch.at(2));
    expect(nativeRecord(branch.exportLine(0), 'japanese').at(0)).toEqual(game.at(0));
    expect(branch.exportLine(1)).toContain(';W[ec])');
  });

  it('checks edges, occupied points, captures, suicide and passes', () => {
    const game = blankNativeRecord(5, 3, 'japanese').play(0, 0, 1).play(1, 0, 0);
    expect(() => game.play(2, 0, 0)).toThrow(/occupied/);
    expect(() => game.play(2, 1, 3)).toThrow(/outside/);
    const capture = game.play(2, 1, 0);
    expect(capture.at(3).board[0]![0]).toBeNull();
    expect(() => capture.play(3, 0, 0)).toThrow(/suicide/);
    expect(capture.play(3, -1, -1).at(4).currentPlayer).toBe('black');
  });

  it.each(['japanese','aga','tromp-taylor'] as const)('prevents immediate recapture under %s', rules => {
    const capture = nativeRecord('(;SZ[5:4]AB[ab][ba][bc]AW[bb][ca][cc][db]PL[B])',rules).play(0,2,1);
    expect(capture.at(1).board[1]![1]).toBeNull();
    expect(() => capture.play(1,1,1)).toThrow(/ko/);
    const afterPasses = capture.play(1,-1,-1).play(2,-1,-1);
    if (rules === 'japanese') expect(afterPasses.play(3,1,1).at(4).board[1]![1]).toBe('white');
    else expect(() => afterPasses.play(3,1,1)).toThrow(/ko/);
  });
});

describe('study timeline checkpoints', () => {
  it('preserves both previous boards and the player across jumps, pass runs and branches', () => {
    const passes = ';W[];B[]'.repeat(230);
    const game = nativeRecord('(;SZ[9:6]AB[cc]PL[W];W[aa];B[ba]' + passes + ';W[ff];B[da])', 'japanese');
    for (const turn of [464, 463, 462, 4, 3, 2, 1, 0, 201, 411, 464]) {
      const fresh = nativeRecord(game.exportLine(turn), 'japanese');
      expect(game.at(turn)).toEqual(fresh.at(turn));
    }
    const branch = game.play(462, 7, 0);
    expect(branch.at(463).board[0]![7]).toBe('white');
    expect(game.at(463).board[0]![7]).toBeNull();
    expect(game.at(463).board[5]![5]).toBe('white');
  });
});
