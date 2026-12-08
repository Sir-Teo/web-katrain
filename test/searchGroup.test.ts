import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs-core';

import { createStubModel } from './helpers/searchPerf';
import { boardFromDiagram } from './helpers/engineHarness';
import { BatchLatencyTracker } from '../src/engine/katago/adaptiveBatch';
import { MctsSearch } from '../src/engine/katago/analyzeMcts';
import {
  evaluateBatch,
  rootSymmetriesWithinBudget,
  type EvalState,
  type EvaluateBatchFn,
  type NeuralEval,
} from '../src/engine/katago/evaluator';
import { setBoardSize } from '../src/engine/katago/fastBoard';
import { JointEvaluator, groupRootViews } from '../src/engine/katago/searchGroup';

// ---------------------------------------------------------------------------
// A search group runs several searches side by side and sends their network
// calls as one batch. Each search must get exactly the answers it would get
// alone; only the number of trips to the network changes.
// ---------------------------------------------------------------------------

type EvaluateArgs = Parameters<EvaluateBatchFn>[0];

/** A network call for the fake network below: `states` are labels, answered in order. */
const call = (labels: string[], overrides: Partial<EvaluateArgs> = {}): EvaluateArgs =>
  ({
    model: 'net',
    rules: 'japanese',
    nnRandomize: false,
    policyOptimism: 0,
    komi: 6.5,
    states: labels as unknown as EvalState[],
    ...overrides,
  }) as unknown as EvaluateArgs;

/** Answers each state with its own label, and keeps every batch it was sent. */
const fakeNetwork = (fail?: (args: EvaluateArgs) => boolean) => {
  const batches: { labels: string[]; komi: number }[] = [];
  const evaluate: EvaluateBatchFn = async (args) => {
    await Promise.resolve();
    const labels = args.states as unknown as string[];
    batches.push({ labels: [...labels], komi: args.komi });
    if (fail?.(args)) throw new Error('network failed');
    return labels.map((label) => ({ label }) as unknown as NeuralEval);
  };
  return { batches, evaluate };
};

const labelsOf = (evals: NeuralEval[]) => evals.map((e) => (e as unknown as { label: string }).label);

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** What each member came to: its value, or what it threw. */
const settled = <T>(results: PromiseSettledResult<T>[]) =>
  results.map((result) => (result.status === 'fulfilled' ? result.value : (result.reason as Error).message));

describe('JointEvaluator', () => {
  it('sends the calls of all running members as one batch and gives each its own answers', async () => {
    const network = fakeNetwork();
    const joint = new JointEvaluator({ evaluate: network.evaluate });
    const member = (name: string, sizes: number[]) => async (evaluate: EvaluateBatchFn) => {
      const answers: string[][] = [];
      for (const [index, size] of sizes.entries()) {
        const labels = Array.from({ length: size }, (_, i) => `${name}${index}.${i}`);
        answers.push(labelsOf(await evaluate(call(labels))));
      }
      return answers;
    };

    const [a, b, c] = settled(await joint.runAll([member('a', [1, 2, 1]), member('b', [3]), member('c', [1, 1])]));

    expect(a).toEqual([['a0.0'], ['a1.0', 'a1.1'], ['a2.0']]);
    expect(b).toEqual([['b0.0', 'b0.1', 'b0.2']]);
    expect(c).toEqual([['c0.0'], ['c1.0']]);
    // One trip per round while members remain, not one per call.
    expect(network.batches.map((batch) => batch.labels)).toEqual([
      ['a0.0', 'b0.0', 'b0.1', 'b0.2', 'c0.0'],
      ['a1.0', 'a1.1', 'c1.0'],
      ['a2.0'],
    ]);
  });

  it('lets the others go on when a member leaves without calling', async () => {
    const network = fakeNetwork();
    const joint = new JointEvaluator({ evaluate: network.evaluate });
    const results = await joint.runAll<string[]>([
      async () => {
        await tick();
        throw new Error('gave up');
      },
      async (evaluate) => labelsOf(await evaluate(call(['s']))),
    ]);

    expect(settled(results)).toEqual(['gave up', ['s']]);
    expect(network.batches.map((batch) => batch.labels)).toEqual([['s']]);
  });

  it('keeps calls the network reads differently in separate batches', async () => {
    const network = fakeNetwork();
    const joint = new JointEvaluator({ evaluate: network.evaluate });
    const answers = await joint.runAll([
      async (evaluate) => labelsOf(await evaluate(call(['komi6a']))),
      async (evaluate) => labelsOf(await evaluate(call(['komi7'], { komi: 7 }))),
      async (evaluate) => labelsOf(await evaluate(call(['komi6b']))),
    ]);

    expect(settled(answers)).toEqual([['komi6a'], ['komi7'], ['komi6b']]);
    expect(network.batches).toEqual([
      { labels: ['komi6a', 'komi6b'], komi: 6.5 },
      { labels: ['komi7'], komi: 7 },
    ]);
  });

  it('fails only the calls that went in the failed batch', async () => {
    const network = fakeNetwork((args) => args.komi === 7);
    const joint = new JointEvaluator({ evaluate: network.evaluate });
    const results = await joint.runAll([
      async (evaluate) => labelsOf(await evaluate(call(['bad'], { komi: 7 }))),
      async (evaluate) => labelsOf(await evaluate(call(['good']))),
    ]);

    expect(settled(results)).toEqual(['network failed', ['good']]);
  });

  it('records the latency of the joint batch, not of each member', async () => {
    const network = fakeNetwork();
    const tracker = new BatchLatencyTracker();
    const joint = new JointEvaluator({ evaluate: network.evaluate, tracker });
    await joint.runAll(['a', 'b', 'c'].map((name) => (evaluate: EvaluateBatchFn) => evaluate(call([name]))));

    expect(tracker.estimate(3)).not.toBeNull();
    expect(tracker.estimate(1)).toBeNull();
  });
});

describe('root views in a group', () => {
  it('gives each root at least the views it gets alone, more when the joint batch is cheaper', () => {
    // A loaded machine: one position 90 ms, eight together 40 ms each.
    const tracker = new BatchLatencyTracker();
    tracker.record(1, 90);
    tracker.record(8, 320);
    const alone = rootSymmetriesWithinBudget(4, 100, (views) => tracker.estimate(views));
    expect(alone).toBe(1);
    expect(groupRootViews(4, 8, 100, tracker)).toBe(2);

    // A quiet one: one position 20 ms, eight together 16 ms each.
    const quiet = new BatchLatencyTracker();
    quiet.record(1, 20);
    quiet.record(8, 128);
    expect(rootSymmetriesWithinBudget(4, 100, (views) => quiet.estimate(views))).toBe(4);
    expect(groupRootViews(4, 8, 100, quiet)).toBe(4);
  });

  it('takes every view before anything is measured', () => {
    expect(groupRootViews(4, 8, 100, new BatchLatencyTracker())).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// Real searches on a stand-in network: together or alone, the same analyses.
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

const POSITIONS = [
  ['. . . . . . . . .', '. . . . . . . . .', '. . X . . . O . .', '. . . . . . . . .', '. . . . X . . . .', '. . . . . . . . .', '. . O . . . X . .', '. . . . . . . . .', '. . . . . . . . .'],
  ['. . . . . . . . .', '. . . . . . . . .', '. . X . . . O . .', '. . . . . . . . .', '. . . . . . . . .', '. . . . . . . . .', '. . O . . . X . .', '. . . . . . . . .', '. . . . . . . . .'],
  ['. . . . . . . . .', '. . . . . . . . .', '. . X . . . . . .', '. . . . . . . . .', '. . . . . . . . .', '. . . . . . . . .', '. . . . . . O . .', '. . . . . . . . .', '. . . . . . . . .'],
].map((rows) => rows.join('\n'));

describe('searches in a group', () => {
  beforeAll(async () => {
    await tf.setBackend('cpu');
    await tf.ready();
  });

  it('give the analyses they give alone, in fewer trips to the network', async () => {
    setBoardSize(9);
    const model = createStubModel({ modelVersion: 14, postProcessParams: POST_PROCESS, scoreValueChannels: 6 });
    const counting = () => {
      const counter: { trips: number; evaluate: EvaluateBatchFn } = {
        trips: 0,
        evaluate: (args) => {
          counter.trips++;
          return evaluateBatch(args);
        },
      };
      return counter;
    };
    const search = async (diagram: string, evaluate: EvaluateBatchFn) => {
      const s = await MctsSearch.create({
        model,
        board: boardFromDiagram(diagram),
        currentPlayer: 'black',
        moveHistory: [],
        komi: 6.5,
        rules: 'japanese',
        nnRandomize: false,
        conservativePass: true,
        maxChildren: 30,
        ownershipMode: 'root',
        wideRootNoise: 0,
        rootSymmetrySamples: 4,
        nnCache: null,
        evaluate,
      });
      // One leaf at a time, as a review's shallow searches go.
      await s.run({ visits: 12, maxTimeMs: 600000, batchSize: 1, evaluate });
      return s.getAnalysis({ topK: 10, analysisPvLen: 5 });
    };

    const alone = counting();
    const lone = [];
    for (const diagram of POSITIONS) lone.push(await search(diagram, alone.evaluate));

    const together = counting();
    const joint = new JointEvaluator({ evaluate: together.evaluate });
    const grouped = await joint.runAll(POSITIONS.map((diagram) => (evaluate: EvaluateBatchFn) => search(diagram, evaluate)));

    expect(settled(grouped)).toEqual(lone);
    expect(together.trips).toBeLessThan(alone.trips / 2);
  });
});
