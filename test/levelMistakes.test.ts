import { describe, expect, it } from 'vitest';
import { levelProfiles, levelWeight, strongerRank } from '../src/utils/levelMistakes';
import { humanSlMetadataRow } from '../src/engine/katago/humanSlProfile';
import { STUDENT_LEVELS } from '../src/utils/studentLevel';

describe('level-aware mistakes', () => {
  it('compares the student with a player eight ranks stronger, across kyu and dan', () => {
    expect(levelProfiles('20k')).toEqual(['rank_20k', 'rank_12k']);
    expect(levelProfiles('2k')).toEqual(['rank_2k', 'rank_7d']);
    expect(levelProfiles('1d')).toEqual(['rank_1d', 'rank_9d']);
    expect(levelProfiles('5d')).toEqual(['rank_5d', 'rank_9d']);
    expect(strongerRank('10k')).toEqual({ count: 2, unit: 'kyu' });
    expect(strongerRank('5k')).toEqual({ count: 4, unit: 'dan' });
  });

  it('asks only for profiles the network knows', () => {
    for (const level of STUDENT_LEVELS) {
      for (const profile of levelProfiles(level)) {
        expect(humanSlMetadataRow({ profile, nextPlayer: 'black', boardArea: 361 }), profile).toBeTruthy();
      }
    }
  });

  it('weighs a mistake by how much less often the stronger player makes it, within bounds', () => {
    expect(levelWeight({ own: 0.2, stronger: 0.2 })).toBe(1);
    expect(levelWeight({ own: 0.1, stronger: 0.06 })).toBeCloseTo(1.5);
    expect(levelWeight({ own: 0.5, stronger: 0 })).toBe(2);
    expect(levelWeight({ own: 0, stronger: 0.5 })).toBe(0.5);
    // Two moves nobody plays are not a lesson, whatever their ratio.
    expect(levelWeight({ own: 0.0005, stronger: 0.00001 })).toBeCloseTo(1, 1);
    expect(levelWeight({ own: NaN, stronger: 0.1 })).toBe(1);
  });
});
