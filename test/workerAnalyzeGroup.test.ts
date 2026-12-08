import { afterEach, describe, expect, it } from 'vitest';

import { hasModel } from './helpers/engineHarness';
import { WORKER_MODEL_URL, startWorker, type WorkerHarness } from './helpers/workerHarness';
import type { KataGoAnalyzeGroupEntry } from '../src/engine/katago/types';
import type { BoardState, Move } from '../src/types';

/**
 * `katago:analyze_group` in the worker (searchGroup.ts): several positions
 * searched side by side on WASM, each answered under its own id.
 */

const LINE: Move[] = [
  { x: 2, y: 2, player: 'black' },
  { x: 6, y: 6, player: 'white' },
  { x: 6, y: 2, player: 'black' },
  { x: 2, y: 6, player: 'white' },
  { x: 4, y: 4, player: 'black' },
];

/** The entry for the position after the first `moves` moves of LINE. */
const entry = (id: number, moves: number, overrides: Partial<KataGoAnalyzeGroupEntry> = {}): KataGoAnalyzeGroupEntry => {
  const board: BoardState = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => null));
  for (const move of LINE.slice(0, moves)) board[move.y]![move.x] = move.player;
  return {
    id,
    modelUrl: WORKER_MODEL_URL,
    backend: 'wasm',
    board,
    currentPlayer: moves % 2 === 0 ? 'black' : 'white',
    moveHistory: LINE.slice(0, moves),
    komi: 7,
    rules: 'chinese',
    visits: 8,
    maxTimeMs: 60000,
    batchSize: 4,
    nnRandomize: false,
    ownershipMode: 'root',
    reuseTree: true,
    positionId: `p${moves}`,
    ...(moves > 0 ? { parentPositionId: `p${moves - 1}` } : {}),
    ...overrides,
  };
};

describe.skipIf(!hasModel())('search groups in the worker', () => {
  let worker: WorkerHarness | null = null;
  afterEach(() => {
    worker?.stop();
    worker = null;
  });

  it('answers each position under its own id, and goes on down the line in the next group', async () => {
    worker = await startWorker();
    worker.send({ type: 'katago:analyze_group', id: 100, entries: [entry(1, 0), entry(2, 2), entry(3, 4)] });
    for (const id of [1, 2, 3]) {
      const result = await worker.waitFor('katago:analyze_result', (msg) => msg.id === id);
      expect(result).toMatchObject({ ok: true, backend: 'wasm' });
      expect(result.analysis!.rootVisits).toBeGreaterThanOrEqual(8);
      expect(result.analysis!.moves.length).toBeGreaterThan(0);
    }

    // One move on from each position of the group before.
    const from = worker.messages.length;
    worker.send({ type: 'katago:analyze_group', id: 101, entries: [entry(4, 1), entry(5, 3), entry(6, 5)] });
    for (const id of [4, 5, 6]) {
      const result = await worker.waitFor('katago:analyze_result', (msg) => msg.id === id, from);
      expect(result).toMatchObject({ ok: true });
      expect(result.analysis!.rootVisits).toBeGreaterThanOrEqual(8);
    }
  }, 120_000);

  it('cancels every position of the group when the group is canceled', async () => {
    worker = await startWorker();
    const entries = [entry(1, 0, { visits: 100000 }), entry(2, 1, { visits: 100000 })];
    worker.send({ type: 'katago:analyze_group', id: 200, entries });
    worker.send({ type: 'katago:cancel', id: 200, analysisGroup: 'background' });
    for (const id of [1, 2]) {
      expect(await worker.waitFor('katago:analyze_result', (msg) => msg.id === id)).toMatchObject({ ok: false, canceled: true });
    }
  }, 120_000);
});
