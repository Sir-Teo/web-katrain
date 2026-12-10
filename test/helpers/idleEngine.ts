import type { KataGoAnalysisPayload } from '../../src/engine/katago/types';

/*
 * An engine that takes every request and answers none, for tests that render
 * the app without searching. Swapped in for the real client with
 *
 *   vi.mock('../src/engine/katago/client', async (importOriginal) =>
 *     (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal()));
 *
 * `answerWith` makes it settle the next searches with a fixed result instead.
 */

const never = () => new Promise<never>(() => undefined);

export const idleEngine = {
  analyze: never as (args: unknown) => Promise<KataGoAnalysisPayload>,
  evaluate: never,
  evaluateBatch: never,
  init: async () => undefined,
  dispose: () => undefined,
  getEngineInfo: () => ({ backend: 'wasm', modelName: 'test-model', backendNote: null }),
};

export const withIdleEngine = <T extends object>(actual: T): T => ({
  ...actual,
  getKataGoEngineClient: () => idleEngine,
});

/**
 * A settled search on a `size` board: Black slightly ahead, the engine's two
 * candidates at the 3-3 points of the upper corners.
 */
export const settledAnalysis = (size: number): KataGoAnalysisPayload => {
  const move = (x: number, y: number, order: number, pointsLost: number) => ({
    x,
    y,
    winRate: 0.56 - pointsLost / 20,
    winRateLost: pointsLost / 20,
    scoreLead: 1.5 - pointsLost,
    scoreSelfplay: 1.5 - pointsLost,
    scoreStdev: 8,
    visits: order === 0 ? 400 : 120,
    pointsLost,
    relativePointsLost: pointsLost,
    order,
    prior: order === 0 ? 0.4 : 0.2,
    pv: [],
  });
  return {
    rootWinRate: 0.56,
    rootScoreLead: 1.5,
    rootScoreSelfplay: 1.5,
    rootScoreStdev: 8,
    rootVisits: 520,
    ownership: new Float32Array(size * size),
    ownershipStdev: new Float32Array(size * size),
    policy: new Float32Array(size * size + 1),
    moves: [move(2, 2, 0, 0), move(size - 3, 2, 1, 0.8)],
  };
};

/** Settle searches with `settledAnalysis` until `idle()` is called. */
export const answerWith = (size: number) => {
  idleEngine.analyze = async () => settledAnalysis(size);
  return () => {
    idleEngine.analyze = never;
  };
};
