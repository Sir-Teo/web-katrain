import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { analyzeMock } = vi.hoisted(() => ({ analyzeMock: vi.fn() }));
vi.mock('../src/engine/katago/client', () => ({
  getKataGoEngineClient: () => ({ analyze: analyzeMock, getEngineInfo: () => ({ backend: 'wasm', modelName: 'm', backendNote: null }) }),
  isKataGoCanceledError: () => false,
}));
import { useGameStore } from '../src/store/gameStore';
import { payload, runAi } from './helpers/aiMoveHarness';

/**
 * KataGo's analysis engine ignores the moves before the root by default
 * (ignorePreRootHistory), and the browser search follows it. Its genmove does
 * not: a bot sees the moves that led to the position. AI moves used to inherit
 * the analysis default.
 */
describe('AI move requests', () => {
  beforeEach(() => { vi.useFakeTimers(); useGameStore.getState().resetGame(); });
  afterEach(() => { vi.useRealTimers(); });

  it('ask the engine to read the moves played, as genmove does', async () => {
    useGameStore.getState().playMove(3, 3);
    const mv = await runAi(analyzeMock, { aiStrategy: 'default' }, payload({ size: 19, moves: [{ x: 15, y: 15 }] }));
    expect(mv).toEqual({ x: 15, y: 15 });
    expect(analyzeMock).toHaveBeenCalledTimes(1);
    expect(analyzeMock.mock.calls[0]![0].ignorePreRootHistory).toBe(false);
  });
});
