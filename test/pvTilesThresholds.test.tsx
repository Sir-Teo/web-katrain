// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CandidateMove, GameNode } from '../src/types';
import { evalColorToCss, getKaTrainEvalColors } from '../src/utils/katrainTheme';
import { DEFAULT_EVAL_THRESHOLDS, getEvaluationClass } from '../src/utils/nodeAnalysis';
import { getEffectiveEvalThresholds } from '../src/utils/studentLevel';

// The tiles read a slice of the store; a controllable one sets the player's level.
// getState and subscribe are what the translator reads the language through.
const storeState: Record<string, unknown> = {};
vi.mock('../src/store/gameStore', () => ({
  useGameStore: Object.assign((selector: (state: Record<string, unknown>) => unknown) => selector(storeState), {
    getState: () => storeState,
    subscribe: () => () => undefined,
  }),
}));

const { CandidatePvTiles } = await import('../src/components/CandidatePvTiles');
const actualStore = await vi.importActual<typeof import('../src/store/gameStore')>('../src/store/gameStore');

afterEach(cleanup);

/** A position whose one candidate lost two points. */
const position = (): GameNode => {
  const move: CandidateMove = { x: 3, y: 3, winRate: 0.5, scoreLead: 0, visits: 100, pointsLost: 2, order: 0, prior: 0.2, pv: ['D16', 'Q4'] };
  return {
    id: 'n1',
    parent: null,
    children: [],
    move: null,
    analysis: { moves: [move] },
    gameState: { board: Array.from({ length: 19 }, () => Array.from({ length: 19 }, () => null)) },
  } as unknown as GameNode;
};

const tileDot = (studentLevel: string) => {
  const settings = { ...actualStore.useGameStore.getState().settings, studentLevel };
  Object.assign(storeState, {
    currentNode: position(),
    settings,
    mistakeDrill: null,
    punishQuizArmedNodeId: null,
    readFirst: null,
    addPvVariation: () => undefined,
  });
  const { container } = render(<CandidatePvTiles pinnedKey={null} onPin={() => undefined} />);
  const dot = container.querySelector<HTMLElement>('.candidate-pv-tile span[aria-hidden="true"]')!;
  const colors = getKaTrainEvalColors(settings.trainerTheme);
  const colorFor = (thresholds: readonly number[]) =>
    evalColorToCss(colors[getEvaluationClass(2, thresholds, colors.length)]!);
  return { color: dot.style.backgroundColor, colorFor, settings };
};

describe('candidate PV tiles', () => {
  it('colour a loss by the player’s thresholds, like the board and list', () => {
    // Through the student-level scaling, which the board and list apply too:
    // at 20k a two-point loss is a smaller mistake than at 1d.
    const { color, colorFor, settings } = tileDot('20k');
    const scaled = getEffectiveEvalThresholds(settings);
    expect(colorFor(scaled)).not.toBe(colorFor(DEFAULT_EVAL_THRESHOLDS));

    const expected = document.createElement('span');
    expected.style.backgroundColor = colorFor(scaled);
    expect(color).toBe(expected.style.backgroundColor);
  });
});
