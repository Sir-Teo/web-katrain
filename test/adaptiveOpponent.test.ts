import { beforeEach, describe, expect, it } from 'vitest';
import { adaptedProfile, winnerOf } from '../src/utils/adaptiveOpponent';
import { humanProfileOptions } from '../src/utils/humanProfileLabel';
import { KATAGO_HUMAN_PROFILES } from '../src/engine/katago/searchParams';
import { useGameStore } from '../src/store/gameStore';

describe('the adaptive human-style bot', () => {
  it('reads the winner from a result', () => {
    expect(winnerOf('B+R')).toBe('black');
    expect(winnerOf('W+3.5')).toBe('white');
    expect(winnerOf('w+T')).toBe('white');
    for (const draw of ['0', 'Draw', 'Void', '?', '', null, undefined]) expect(winnerOf(draw)).toBeNull();
  });

  it('moves one rank up after the player wins and one down after they lose', () => {
    expect(adaptedProfile('rank_5k', 'B+R', 'white')).toBe('rank_4k');
    expect(adaptedProfile('rank_5k', 'W+2.5', 'white')).toBe('rank_6k');
    expect(adaptedProfile('rank_1k', 'W+R', 'black')).toBe('rank_1d');
    expect(adaptedProfile('rank_1d', 'W+R', 'white')).toBe('rank_1k');
  });

  it('stays put at the ends, for styles, without a winner, or without a bot', () => {
    expect(adaptedProfile('rank_9d', 'B+R', 'white')).toBeNull();
    expect(adaptedProfile('rank_20k', 'W+R', 'white')).toBeNull();
    expect(adaptedProfile('preaz_5k', 'B+R', 'white')).toBeNull();
    expect(adaptedProfile('proyear_1980', 'B+R', 'white')).toBeNull();
    expect(adaptedProfile('rank_5k_3k', 'B+R', 'white')).toBeNull();
    expect(adaptedProfile('rank_5k', 'Draw', 'white')).toBeNull();
    expect(adaptedProfile('rank_5k', 'B+R', null)).toBeNull();
  });

  describe('in the store', () => {
    beforeEach(() => {
      useGameStore.getState().updateSettings({ aiStrategy: 'human', humanSlProfile: 'rank_5k', humanSlAdaptive: true });
    });

    it('changes the profile and says so', () => {
      const note = useGameStore.getState().adaptHumanBotToResult('B+R', 'white');
      expect(note).toBe('The human-style bot moves up to 4 kyu for your next game.');
      expect(useGameStore.getState().settings.humanSlProfile).toBe('rank_4k');
    });

    it('does nothing with the ladder off or another strategy', () => {
      useGameStore.getState().updateSettings({ humanSlAdaptive: false });
      expect(useGameStore.getState().adaptHumanBotToResult('B+R', 'white')).toBeNull();
      useGameStore.getState().updateSettings({ humanSlAdaptive: true, aiStrategy: 'default' });
      expect(useGameStore.getState().adaptHumanBotToResult('B+R', 'white')).toBeNull();
      expect(useGameStore.getState().settings.humanSlProfile).toBe('rank_5k');
    });
  });
});

describe('profile pickers', () => {
  it('show an off-list rank in its place among the ranks', () => {
    const options = humanProfileOptions(KATAGO_HUMAN_PROFILES.filter((p) => p !== 'rank_6k'), 'rank_6k');
    expect(options.indexOf('rank_6k')).toBe(options.indexOf('rank_7k') + 1);
    expect(options.indexOf('rank_6k')).toBe(options.indexOf('rank_5k') - 1);
    const dan = humanProfileOptions(KATAGO_HUMAN_PROFILES.filter((p) => p !== 'rank_2d'), 'rank_2d');
    expect(dan.indexOf('rank_2d')).toBe(dan.indexOf('rank_1d') + 1);
    const strongest = humanProfileOptions(KATAGO_HUMAN_PROFILES.filter((p) => p !== 'rank_9d'), 'rank_9d');
    expect(strongest.indexOf('rank_9d')).toBe(strongest.indexOf('rank_8d') + 1);
  });

  it('leave the list alone otherwise', () => {
    expect(humanProfileOptions(KATAGO_HUMAN_PROFILES, 'rank_5k')).toEqual(KATAGO_HUMAN_PROFILES);
    expect(humanProfileOptions(KATAGO_HUMAN_PROFILES, 'nonsense')).toEqual(KATAGO_HUMAN_PROFILES);
  });
});
