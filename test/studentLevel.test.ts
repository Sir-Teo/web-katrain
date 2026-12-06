import { describe, expect, it } from 'vitest';
import { DEFAULT_EVAL_THRESHOLDS } from '../src/utils/nodeAnalysis';
import { classifyMoveQuality } from '../src/utils/moveQuality';
import {
  DEFAULT_STUDENT_LEVEL,
  formatStudentLevel,
  getEffectiveEvalThresholds,
  getEffectiveMistakeThreshold,
  isStudentLevel,
  scaleEvalThresholds,
  STUDENT_LEVELS,
  studentLevelScale,
} from '../src/utils/studentLevel';
import { useGameStore } from '../src/store/gameStore';
import { normalizeStoredSettings } from '../src/store/settingsPersistence';

describe('student level', () => {
  it('runs from 20 kyu to 5 dan', () => {
    expect(STUDENT_LEVELS[0]).toBe('20k');
    expect(STUDENT_LEVELS[STUDENT_LEVELS.length - 1]).toBe('5d');
    expect(STUDENT_LEVELS).toHaveLength(25);
    expect(formatStudentLevel('15k')).toBe('15 kyu');
    expect(formatStudentLevel('3d')).toBe('3 dan');
  });

  it('scales the ladder by a constant step per rank, 1 at the reference level', () => {
    expect(studentLevelScale('1d')).toBe(1);
    expect(studentLevelScale('1k')).toBeCloseTo(1.06);
    expect(studentLevelScale('10k')).toBeCloseTo(1.79, 2);
    expect(studentLevelScale('15k')).toBeCloseTo(2.4, 1);
    expect(studentLevelScale('20k')).toBeCloseTo(3.21, 2);
    expect(studentLevelScale('5d')).toBeCloseTo(0.79, 2);
    for (let i = 1; i < STUDENT_LEVELS.length; i++) {
      expect(studentLevelScale(STUDENT_LEVELS[i])).toBeLessThan(studentLevelScale(STUDENT_LEVELS[i - 1]));
    }
  });

  it('treats an unknown level as the reference, never stricter or laxer', () => {
    expect(studentLevelScale('99k')).toBe(1);
    expect(studentLevelScale(undefined)).toBe(1);
    expect(isStudentLevel('15k')).toBe(true);
    expect(isStudentLevel('15K')).toBe(false);
  });

  it('stops telling a 15 kyu that every small loss is a mistake', () => {
    const fifteenKyu = scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, '15k');

    // Engine standard: a 1.5-point loss is an inaccuracy, 3 a mistake.
    expect(classifyMoveQuality(1, DEFAULT_EVAL_THRESHOLDS)).toBe('good');
    expect(classifyMoveQuality(3.5, DEFAULT_EVAL_THRESHOLDS)).toBe('mistake');
    // For the 15 kyu, the same moves are Best and Good...
    expect(classifyMoveQuality(1, fifteenKyu)).toBe('best');
    expect(classifyMoveQuality(3.5, fifteenKyu)).toBe('good');
    // ...and a mistake has to cost about seven points.
    expect(classifyMoveQuality(7, fifteenKyu)).toBe('inaccuracy');
    expect(classifyMoveQuality(7.5, fifteenKyu)).toBe('mistake');
  });

  it('is stricter for dan players', () => {
    expect(classifyMoveQuality(2.5, scaleEvalThresholds(DEFAULT_EVAL_THRESHOLDS, '5d'))).toBe('mistake');
  });

  it('defaults to the level that leaves the configured ladder untouched', () => {
    const settings = { trainerEvalThresholds: [...DEFAULT_EVAL_THRESHOLDS], mistakeThreshold: 3, studentLevel: DEFAULT_STUDENT_LEVEL };
    expect(getEffectiveEvalThresholds(settings)).toBe(settings.trainerEvalThresholds);
    expect(getEffectiveMistakeThreshold(settings)).toBe(3);
    expect(useGameStore.getState().settings.studentLevel).toBe(DEFAULT_STUDENT_LEVEL);
  });

  it('scales the mistake threshold with the ladder', () => {
    expect(getEffectiveMistakeThreshold({ mistakeThreshold: 3, studentLevel: '10k' })).toBeCloseTo(3 * 1.06 ** 10);
  });

  it('hands back the same scaled ladder for the same settings, so memo dependencies hold', () => {
    const settings = { trainerEvalThresholds: [12, 6, 3, 1.5, 0.5, 0], studentLevel: '12k' };
    const first = getEffectiveEvalThresholds(settings);
    expect(getEffectiveEvalThresholds({ ...settings })).toBe(first);
    expect(first[2]).toBeCloseTo(3 * 1.06 ** 12);
    // A different ladder array is a different ladder.
    expect(getEffectiveEvalThresholds({ ...settings, trainerEvalThresholds: [12, 6, 3, 1.5, 0.5, 0] })).not.toBe(first);
  });

  it('round-trips through stored settings and drops a level the app does not know', () => {
    expect(normalizeStoredSettings({ studentLevel: '12k' })).toMatchObject({ studentLevel: '12k' });
    expect(normalizeStoredSettings({ studentLevel: '30k' })).not.toHaveProperty('studentLevel');
    expect(normalizeStoredSettings({ studentLevel: 12 })).not.toHaveProperty('studentLevel');
  });
});
