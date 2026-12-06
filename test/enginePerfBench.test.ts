import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';
import {
  boardFromDiagram,
  hasModel,
  loadModelOnActiveBackend,
  useTestBackend,
  type TestBackend,
} from './helpers/engineHarness';
import { createStubNetwork } from './helpers/stubNetwork';
import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import { setBoardSize } from '../src/engine/katago/fastBoard';
import type { KataGoModelV8Tf } from '../src/engine/katago/modelV8';

const MID9 = `
  .........
  ..X.O....
  ...X.O...
  .X..O....
  ....X.O..
  ..O.X....
  ...O.X...
  .........
  .........
`;

/** An opening-to-middle-game position: four corners settled, fights on two sides. */
const MID19 = `
  ...................
  ...................
  ..O.O.......X.X....
  ...X..O.....O..X...
  ...X.........O.....
  ..X.X..........X...
  ...................
  ...................
  ...................
  ...X.............O.
  ...................
  ...................
  ..O..........X.....
  ...O.X.......OX....
  ...O.X.........X...
  ..XO...X....O.OX...
  ...XO.......O.X....
  ...................
  ...................
`;

type BenchResult = {
  visits: number;
  searchMs: number;
  analysisMs: number;
  visitsPerSecond: number;
  /** Microseconds of search per visit: the number to compare for the stub case. */
  usPerVisit: number;
};

type BenchCase = '9x9' | '19x19' | 'stub 19x19';
type BenchReport = { backend: string; cases: Partial<Record<BenchCase, BenchResult>> };

const isBenchResult = (value: unknown): value is BenchResult =>
  typeof (value as BenchResult | null)?.searchMs === 'number' && Number.isFinite((value as BenchResult).searchMs);

/**
 * Reads a baseline written by BENCH_OUT. A file from before the bench had cases
 * holds one 9x9 result timed on the CPU backend, and is read as that.
 */
const readBaseline = (path: string): BenchReport | null => {
  try {
    if (!existsSync(path)) return null;
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (isBenchResult(parsed)) return { backend: 'cpu', cases: { '9x9': parsed } };
    const report = parsed as Partial<BenchReport> | null;
    if (!report || typeof report.backend !== 'string' || typeof report.cases !== 'object' || !report.cases) return null;
    const cases: BenchReport['cases'] = {};
    for (const [name, result] of Object.entries(report.cases)) {
      if (isBenchResult(result)) cases[name as BenchCase] = result;
    }
    return { backend: report.backend, cases };
  } catch {
    return null;
  }
};

const writeReport = (path: string, report: BenchReport): void => {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    console.warn(`Could not write ${path}:`, error);
  }
};

const benchBackend = (): TestBackend => {
  const requested = (process.env.BENCH_BACKEND ?? 'wasm').trim().toLowerCase();
  if (requested !== 'wasm' && requested !== 'cpu') throw new Error(`BENCH_BACKEND must be wasm or cpu, not "${requested}"`);
  return requested;
};

async function timeSearch(args: {
  model: KataGoModelV8Tf;
  diagram: string;
  size: number;
  visits: number;
  batchSize: number;
}): Promise<BenchResult> {
  setBoardSize(args.size);
  const search = await MctsSearch.create({
    model: args.model,
    board: boardFromDiagram(args.diagram),
    currentPlayer: 'black',
    moveHistory: [],
    komi: 6.5,
    rules: 'japanese',
    nnRandomize: true,
    conservativePass: true,
    maxChildren: 32,
    ownershipMode: 'tree',
    wideRootNoise: 0.04,
  });
  const t0 = performance.now();
  await search.run({ visits: args.visits, maxTimeMs: 300000, batchSize: args.batchSize });
  const t1 = performance.now();
  const analysis = search.getAnalysis({ topK: 8, analysisPvLen: 6 });
  const t2 = performance.now();
  const searchMs = Math.round(t1 - t0);
  const visits = analysis.rootVisits;
  return {
    visits,
    searchMs,
    analysisMs: Math.round(t2 - t1),
    visitsPerSecond: searchMs > 0 ? Math.round((visits / searchMs) * 1000) : 0,
    usPerVisit: visits > 0 ? Math.round(((t1 - t0) * 1000) / visits) : 0,
  };
}

/**
 * A timing readout for the hand-written MCTS, off by default because it needs
 * the model and takes about half a minute.
 *
 *   npm run bench
 *   BENCH_OUT=/tmp/before.json npm run bench
 *   BENCH_BASELINE=/tmp/before.json npm run bench   # prints the deltas
 *   BENCH_MAX_SEARCH_MS=20000 npm run bench         # and fails if 9x9 is slower
 *   BENCH_BACKEND=cpu npm run bench                 # the pure-JS backend instead
 *
 * Three cases: 200 visits on a 9x9 middle game and 100 on a 19x19 one, through
 * the bundled network on WASM (one thread in Node, as a browser without
 * cross-origin isolation runs it); and 2000 visits on 19x19 through a stub
 * network that answers instantly, so its time per visit is the search's own
 * cost -- encoding, tensor plumbing, tree walking -- with the network removed.
 *
 * Wall-clock on a shared runner is noisy, so there is no threshold unless you
 * ask for one; this is for comparing two runs on one machine, the way
 * web-xiangqi's bench-nps.cjs is used.
 */
// A skipped benchmark and a fast one look identical in the reporter, so say
// which is happening. `npm run bench` sets BENCH itself; the model is the part
// a checkout can genuinely be missing.
if (process.env.BENCH && !hasModel()) {
  console.warn(
    'Benchmark skipped: no KataGo model found. Fetch one with '
    + '`npm run fetch:model` (see docs/engine.md), then re-run `npm run bench`.',
  );
}

describe.skipIf(!hasModel() || !process.env.BENCH)('search timing', () => {
  const backend = benchBackend();
  const report: BenchReport = { backend, cases: {} };
  let model: KataGoModelV8Tf | null = null;

  const record = (name: BenchCase, result: BenchResult) => {
    report.cases[name] = result;
    console.log(
      `${name} on ${backend}: search ${result.searchMs}ms for ${result.visits} visits `
      + `(${result.visitsPerSecond} visits/s, ${result.usPerVisit}us/visit), getAnalysis ${result.analysisMs}ms`,
    );
  };

  beforeAll(async () => {
    await useTestBackend(backend);
    model = loadModelOnActiveBackend();
  }, 60000);

  afterAll(() => {
    model?.dispose();
    const baseline = process.env.BENCH_BASELINE ? readBaseline(process.env.BENCH_BASELINE) : null;
    if (baseline) {
      if (baseline.backend !== backend) {
        console.warn(`The baseline was timed on ${baseline.backend}, this run on ${backend}; the deltas compare backends too.`);
      }
      for (const [name, result] of Object.entries(report.cases) as Array<[BenchCase, BenchResult]>) {
        const before = baseline.cases[name];
        if (!before) {
          console.log(`${name}: no baseline`);
          continue;
        }
        const deltaMs = result.searchMs - before.searchMs;
        const deltaPct = before.searchMs > 0 ? (deltaMs / before.searchMs) * 100 : 0;
        console.log(
          `${name} vs baseline ${before.searchMs}ms: ${deltaMs >= 0 ? '+' : ''}${deltaMs}ms `
          + `(${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%)`,
        );
      }
    } else if (process.env.BENCH_BASELINE) {
      console.warn(`No usable baseline at ${process.env.BENCH_BASELINE}; reporting this run only.`);
    }
    if (process.env.BENCH_OUT) writeReport(process.env.BENCH_OUT, report);
  });

  it('runs on the requested backend', () => {
    expect(tf.getBackend()).toBe(backend);
  });

  it('times 200 visits on 9x9', async () => {
    const result = await timeSearch({ model: model!, diagram: MID9, size: 9, visits: 200, batchSize: 4 });
    record('9x9', result);
    const maxSearchMs = Number(process.env.BENCH_MAX_SEARCH_MS);
    if (Number.isFinite(maxSearchMs) && maxSearchMs > 0) {
      expect(result.searchMs).toBeLessThanOrEqual(maxSearchMs);
    }
  }, 300000);

  it('times 100 visits on 19x19', async () => {
    record('19x19', await timeSearch({ model: model!, diagram: MID19, size: 19, visits: 100, batchSize: 4 }));
  }, 300000);

  it('times 2000 visits on 19x19 with the network stubbed out', async () => {
    record('stub 19x19', await timeSearch({ model: createStubNetwork(), diagram: MID19, size: 19, visits: 2000, batchSize: 4 }));
  }, 300000);
});
