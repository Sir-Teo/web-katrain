import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { createStubModel } from './helpers/searchPerf';
import { evaluateBatch, type EvalState } from '../src/engine/katago/evaluator';
import { BOARD_AREA, setBoardSize } from '../src/engine/katago/fastBoard';

// ---------------------------------------------------------------------------
// The evaluator reads a batch's outputs back in one piece and cuts each
// position's row into policy, pass, value, score and ownership. These checks
// pin where each comes from, and that what one batch returns is its own.
// ---------------------------------------------------------------------------

const POST_PROCESS = {
  tdScoreMultiplier: 20,
  scoreMeanMultiplier: 20,
  scoreStdevMultiplier: 20,
  leadMultiplier: 20,
  varianceTimeMultiplier: 40,
  shorttermValueErrorMultiplier: 0.25,
  shorttermScoreErrorMultiplier: 30,
  outputScaleMultiplier: 1,
};

const stub = (policyChannels: number) =>
  createStubModel({ modelVersion: 16, postProcessParams: POST_PROCESS, scoreValueChannels: 6 }, { policyChannels });

function states(seed: number): EvalState[] {
  const out: EvalState[] = [];
  for (let i = 0; i < 3; i++) {
    const stones = new Uint8Array(BOARD_AREA);
    for (let p = 0; p < BOARD_AREA; p++) {
      const r = Math.imul(p + 31 * i + 977 * seed, 0x9e3779b1) >>> 28;
      stones[p] = r < 2 ? 1 : r < 4 ? 2 : 0;
    }
    out.push({
      stones,
      koPoint: -1,
      prevStones: stones,
      prevKoPoint: -1,
      prevPrevStones: stones,
      prevPrevKoPoint: -1,
      currentPlayer: i === 1 ? 'white' : 'black',
      recentMoves: [],
      symmetry: (i * 3) % 8,
    });
  }
  return out;
}

const evaluate = (model: ReturnType<typeof stub>, policyOptimism: number, includeOwnership: boolean, seed = 1) =>
  evaluateBatch({ model, includeOwnership, rules: 'japanese', nnRandomize: false, policyOptimism, komi: 6.5, states: states(seed) });

const valuesOf = (ev: Awaited<ReturnType<typeof evaluate>>[number]) => ({
  passLogit: ev.passLogit,
  symmetry: ev.symmetry,
  blackWinProb: ev.blackWinProb,
  blackScoreLead: ev.blackScoreLead,
  blackScoreMean: ev.blackScoreMean,
  blackScoreStdev: ev.blackScoreStdev,
  blackNoResultProb: ev.blackNoResultProb,
  shorttermWinlossError: ev.shorttermWinlossError,
  shorttermScoreError: ev.shorttermScoreError,
  varTimeLeft: ev.varTimeLeft,
});

beforeAll(async () => {
  await tf.setBackend('cpu');
  await tf.ready();
});

describe('network evaluation read-back', () => {
  it('cuts the same policy and values out of rows with and without ownership', async () => {
    setBoardSize(9);
    for (const channels of [1, 2]) {
      const model = stub(channels);
      const without = await evaluate(model, 0.5, false);
      const withOwnership = await evaluate(model, 0.5, true);
      for (let i = 0; i < without.length; i++) {
        expect(Array.from(withOwnership[i]!.policy)).toEqual(Array.from(without[i]!.policy));
        expect(valuesOf(withOwnership[i]!)).toEqual(valuesOf(without[i]!));
        expect(without[i]!.ownership).toBeUndefined();
        expect(withOwnership[i]!.ownership).toHaveLength(BOARD_AREA);
      }
    }
  });

  it('mixes the optimistic policy channel in by the optimism asked for', async () => {
    setBoardSize(9);
    const single = await evaluate(stub(1), 0, false);
    const pessimist = await evaluate(stub(2), 0, false);
    const optimist = await evaluate(stub(2), 1, false);
    const halfway = await evaluate(stub(2), 0.5, false);
    for (let i = 0; i < single.length; i++) {
      // The first channel is the plain policy, so no optimism gives it exactly.
      expect(Array.from(pessimist[i]!.policy)).toEqual(Array.from(single[i]!.policy));
      expect(valuesOf(pessimist[i]!)).toEqual(valuesOf(single[i]!));
      // The stub's pass logits are -4 and -3.7.
      expect(pessimist[i]!.passLogit).toBe(-4);
      expect(optimist[i]!.passLogit).toBe(Math.fround(-3.7));
      expect(halfway[i]!.passLogit).toBe(Math.fround(Math.fround(-4) + (Math.fround(-3.7) - Math.fround(-4)) * 0.5));
      for (let p = 0; p < BOARD_AREA; p++) {
        const base = pessimist[i]!.policy[p]!;
        const opt = optimist[i]!.policy[p]!;
        expect(halfway[i]!.policy[p]).toBe(Math.fround(base + (opt - base) * 0.5));
      }
      expect(Array.from(optimist[i]!.policy)).not.toEqual(Array.from(pessimist[i]!.policy));
    }
  });

  it('returns arrays the next batch does not overwrite', async () => {
    setBoardSize(9);
    for (const channels of [1, 2]) {
      const model = stub(channels);
      const first = await evaluate(model, 0.5, true, 1);
      const snapshot = first.map((ev) => ({ policy: Array.from(ev.policy), ownership: Array.from(ev.ownership!), ...valuesOf(ev) }));
      const second = await evaluate(model, 0.5, true, 2);
      expect(Array.from(second[0]!.policy)).not.toEqual(snapshot[0]!.policy);
      expect(first.map((ev) => ({ policy: Array.from(ev.policy), ownership: Array.from(ev.ownership!), ...valuesOf(ev) }))).toEqual(snapshot);
    }
  });
});
