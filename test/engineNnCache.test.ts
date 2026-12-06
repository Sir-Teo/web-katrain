import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { createStubModel } from './helpers/searchPerf';
import { boardFromDiagram } from './helpers/engineHarness';
import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import { evaluateBatch, type EvalState } from '../src/engine/katago/evaluator';
import { NnCache, hashInputs, nnCacheFor } from '../src/engine/katago/nnCache';
import { BOARD_AREA, setBoardSize } from '../src/engine/katago/fastBoard';
import type { BoardState, Move } from '../src/types';

// ---------------------------------------------------------------------------
// The worker keeps network outputs by their inputs across searches. A hit must
// give exactly what evaluating again would, and inputs that differ in anything
// the network sees must not hit.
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

const stub = () => createStubModel({ modelVersion: 14, postProcessParams: POST_PROCESS, scoreValueChannels: 6 });

const POSITION = [
  '. . . . . . . . .',
  '. . . . . . . . .',
  '. . X . . . O . .',
  '. . . . . . . . .',
  '. . . . X . . . .',
  '. . . . . . . . .',
  '. . O . . . X . .',
  '. . . . . . . . .',
  '. . . . . . . . .',
].join('\n');

type Model = ReturnType<typeof stub>;

const search = async (
  model: Model,
  nnCache: NnCache | null,
  options: { board?: BoardState; komi?: number; moveHistory?: Move[]; ownershipMode?: 'root' | 'tree'; ignorePreRootHistory?: boolean } = {}
) => {
  const s = await MctsSearch.create({
    model,
    board: options.board ?? boardFromDiagram(POSITION),
    currentPlayer: (options.moveHistory?.length ?? 0) % 2 === 0 ? 'black' : 'white',
    moveHistory: options.moveHistory ?? [],
    komi: options.komi ?? 6.5,
    rules: 'japanese',
    nnRandomize: false,
    conservativePass: true,
    maxChildren: 30,
    ownershipMode: options.ownershipMode ?? 'root',
    wideRootNoise: 0,
    rootSymmetrySamples: 4,
    ignorePreRootHistory: options.ignorePreRootHistory,
    nnCache,
  });
  await s.run({ visits: 150, maxTimeMs: 600000, batchSize: 4 });
  return s.getAnalysis({ topK: 10, analysisPvLen: 5 });
};

beforeAll(async () => {
  await tf.setBackend('cpu');
  await tf.ready();
});

describe('network output cache', () => {
  it('gives exactly what evaluating again gives, without calling the network', async () => {
    setBoardSize(9);
    for (const ownershipMode of ['root', 'tree'] as const) {
      const uncachedModel = stub();
      const uncached = await search(uncachedModel, null, { ownershipMode });

      const model = stub();
      const cache = new NnCache();
      const first = await search(model, cache, { ownershipMode });
      expect(first).toEqual(uncached);
      const evaluations = model.evaluations;
      const missesBefore = cache.stats().misses;

      const again = await search(model, cache, { ownershipMode });
      expect(again).toEqual(uncached);
      // Every evaluation of the repeat came from the cache.
      expect(model.evaluations).toBe(evaluations);
      expect(cache.stats().misses).toBe(missesBefore);
      expect(cache.stats().hits).toBeGreaterThanOrEqual(evaluations);
    }
  });

  it('misses when anything the network sees differs', async () => {
    setBoardSize(9);
    const model = stub();
    const cache = new NnCache();
    const stones = new Uint8Array(BOARD_AREA);
    stones[20] = 1;
    stones[60] = 2;
    stones[22] = 1;
    const otherPrev = stones.slice();
    otherPrev[22] = 0;
    const base: EvalState = {
      stones,
      koPoint: -1,
      prevStones: otherPrev,
      prevKoPoint: -1,
      prevPrevStones: otherPrev,
      prevPrevKoPoint: -1,
      currentPlayer: 'white',
      recentMoves: [{ move: 22, player: 'black' }],
      symmetry: 0,
    };
    const lookups = async (state: EvalState, args: { komi?: number; rules?: 'japanese' | 'chinese'; includeOwnership?: boolean; nnRandomize?: boolean } = {}) => {
      const before = cache.stats();
      await evaluateBatch({
        model,
        includeOwnership: args.includeOwnership ?? false,
        rules: args.rules ?? 'japanese',
        nnRandomize: args.nnRandomize ?? false,
        policyOptimism: 0,
        komi: args.komi ?? 6.5,
        states: [state],
        cache,
      });
      const after = cache.stats();
      return after.hits > before.hits ? 'hit' : 'miss';
    };

    expect(await lookups(base)).toBe('miss');
    expect(await lookups(base)).toBe('hit');
    expect(await lookups(base, { komi: 7.5 })).toBe('miss');
    expect(await lookups(base, { rules: 'chinese' })).toBe('miss');
    expect(await lookups({ ...base, symmetry: 3 })).toBe('miss');
    expect(await lookups({ ...base, recentMoves: [{ move: 23, player: 'black' }] })).toBe('miss');
    expect(await lookups({ ...base, recentMoves: [] })).toBe('miss');
    expect(await lookups({ ...base, currentPlayer: 'black' })).toBe('miss');
    expect(await lookups({ ...base, koPoint: 21 })).toBe('miss');
    // Asking for ownership needs outputs that include it; those then serve both.
    expect(await lookups(base, { includeOwnership: true })).toBe('miss');
    expect(await lookups(base, { includeOwnership: true })).toBe('hit');
    expect(await lookups(base)).toBe('hit');
    // A random symmetry is answered by the one drawn first, and only by that.
    const random = { ...base, symmetry: undefined };
    expect(await lookups(random, { nnRandomize: true })).toBe('miss');
    expect(await lookups(random, { nnRandomize: true })).toBe('hit');
    // Nothing above reached the network twice for the same inputs.
    expect(model.evaluations).toBe(cache.stats().misses);
  });


  it('keeps within its byte bound, dropping the least recently used first', () => {
    const rowBytes = 1000 * Float32Array.BYTES_PER_ELEMENT;
    const cache = new NnCache(3 * (rowBytes + 200));
    const row = () => new Float32Array(1000);
    cache.set(1, 11, 0, false, row());
    cache.set(2, 12, 0, false, row());
    cache.set(3, 13, 0, false, row());
    expect(cache.get(1, 11, false)).not.toBeNull();
    cache.set(4, 14, 0, false, row());
    // 2 was the least recently used once 1 was read.
    expect(cache.get(2, 12, false)).toBeNull();
    expect(cache.get(1, 11, false)).not.toBeNull();
    expect(cache.get(3, 13, false)).not.toBeNull();
    expect(cache.get(4, 14, false)).not.toBeNull();
    expect(cache.stats()).toMatchObject({ entries: 3, evictions: 1 });
    expect(cache.stats().bytes).toBeLessThanOrEqual(cache.maxBytes);
    // A wrong check or a missing ownership map is a miss.
    expect(cache.get(3, 99, false)).toBeNull();
    expect(cache.get(3, 13, true)).toBeNull();
  });

  it('belongs to one network at a time', () => {
    const a = {};
    const b = {};
    const cacheA = nnCacheFor(a);
    cacheA.set(1, 1, 0, false, new Float32Array(4));
    expect(nnCacheFor(a)).toBe(cacheA);
    const cacheB = nnCacheFor(b);
    expect(cacheB).not.toBe(cacheA);
    expect(cacheA.stats().entries).toBe(0);
  });

  it('hashes the symmetry, the board size and every input word', () => {
    setBoardSize(9);
    const spatial = new Uint32Array(81 * 22);
    const global = new Uint32Array(19);
    spatial[5] = 0x3f800000;
    const hash = (s: Uint32Array, g: Uint32Array, sym: number, area: number) => {
      const out = new Uint32Array(2);
      hashInputs(s, g, sym, area, out);
      return `${out[0]}:${out[1]}`;
    };
    const base = hash(spatial, global, 0, 81);
    const seen = new Set([base]);
    expect(hash(spatial, global, 0, 81)).toBe(base);
    seen.add(hash(spatial, global, 1, 81));
    seen.add(hash(spatial, global, 8, 81));
    seen.add(hash(spatial, global, 0, 361));
    for (let i = 0; i < spatial.length; i += 97) {
      const moved = spatial.slice();
      moved[i] ^= 0x3f800000;
      seen.add(hash(moved, global, 0, 81));
    }
    for (let i = 0; i < global.length; i++) {
      const changed = global.slice();
      changed[i] = 0x3f000000;
      seen.add(hash(spatial, changed, 0, 81));
    }
    expect(seen.size).toBe(4 + Math.ceil(spatial.length / 97) + global.length);
  });
});
