/*
 * An engine that takes every request and answers none, for tests that render
 * the app without searching. Swapped in for the real client with
 *
 *   vi.mock('../src/engine/katago/client', async (importOriginal) =>
 *     (await import('./helpers/idleEngine')).withIdleEngine(await importOriginal()));
 */

const never = () => new Promise<never>(() => undefined);

export const idleEngine = {
  analyze: never,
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
