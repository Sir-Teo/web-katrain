import { getAnimationNow } from '../../utils/animationFrame';
import type { BatchLatencyTracker } from './adaptiveBatch';
import { evaluateBatch, rootSymmetriesWithinBudget, type EvaluateBatchFn, type NeuralEval } from './evaluator';

/**
 * Several searches run side by side, their network calls sent as one batch.
 *
 * A shallow search is a chain of single evaluations: below 16 visits the
 * search sends one leaf at a time (adaptiveBatch.ts, VISITS_PER_BATCH_LEAF),
 * because a bigger batch of one search's leaves is chosen blind and costs it
 * strength. "Review game"'s first pass is hundreds of such searches, and WASM
 * evaluates a lone position far below its throughput: on the bundled network
 * at 19x19 (headless Chromium, two threads, 4 cores shared with other work)
 * one position took 20-27 ms against 16-18 ms each in a batch of 8 when the
 * machine was quiet, and 74-106 ms against 37-42 ms under load.
 *
 * The searches of a group stay exactly the searches they would be alone, one
 * leaf at a time each; only the network call is shared. Each member's calls
 * wait until every member still running is waiting too, then go out together.
 */

type EvaluateArgs = Parameters<EvaluateBatchFn>[0];

/**
 * How many views of its root each search of a group averages, up to `cap`. A
 * lone search takes as many as fit `budgetMs` (evaluateRootEval). A group's
 * roots go out as one batch, so each gets as many as fit that budget per root
 * in a batch of all of them, which is never fewer than alone: a joint batch
 * costs less per position. With nothing measured yet, all of `cap`, and that
 * batch is the measurement.
 */
export function groupRootViews(cap: number, members: number, budgetMs: number, tracker: BatchLatencyTracker): number {
  const roots = Math.max(1, members);
  return rootSymmetriesWithinBudget(cap, budgetMs * roots, (views) => tracker.estimate(views * roots)) ?? cap;
}

type Call = {
  args: EvaluateArgs;
  resolve: (evals: NeuralEval[]) => void;
  reject: (err: unknown) => void;
};

/** Calls the network can answer in one batch: the same network and the same reading of its outputs. */
const answerableTogether = (a: EvaluateArgs, b: EvaluateArgs): boolean =>
  a.model === b.model &&
  a.cache === b.cache &&
  (a.includeOwnership === true) === (b.includeOwnership === true) &&
  a.rules === b.rules &&
  a.nnRandomize === b.nnRandomize &&
  a.policyOptimism === b.policyOptimism &&
  a.komi === b.komi &&
  (a.playoutDoublingAdvantage ?? 0) === (b.playoutDoublingAdvantage ?? 0) &&
  (a.playoutDoublingAdvantagePla ?? 'black') === (b.playoutDoublingAdvantagePla ?? 'black');

export class JointEvaluator {
  private members = 0;
  private waiting: Call[] = [];
  private readonly evaluate: EvaluateBatchFn;
  private readonly tracker: BatchLatencyTracker | null;

  /**
   * `tracker` gets each joint batch's latency, as a lone search records its
   * own (MctsSearch.run): its members cannot, since none of them knows what
   * else went with its positions.
   */
  constructor(options: { evaluate?: EvaluateBatchFn; tracker?: BatchLatencyTracker | null } = {}) {
    this.evaluate = options.evaluate ?? evaluateBatch;
    this.tracker = options.tracker ?? null;
  }

  /**
   * Runs the tasks side by side as the members of the group, handing each the
   * evaluation to use for every network call it makes. A member must make one
   * call at a time and await it, as a search does. Every member counts from
   * the start, so the first calls wait for each other too.
   */
  async runAll<T>(tasks: ((evaluate: EvaluateBatchFn) => Promise<T>)[]): Promise<PromiseSettledResult<T>[]> {
    this.members += tasks.length;
    return Promise.allSettled(
      tasks.map(async (task) => {
        try {
          return await task(this.evaluateJointly);
        } finally {
          this.members--;
          // The members left may all be waiting on this one.
          this.sendIfAllWaiting();
        }
      })
    );
  }

  private readonly evaluateJointly: EvaluateBatchFn = (args) =>
    new Promise<NeuralEval[]>((resolve, reject) => {
      this.waiting.push({ args, resolve, reject });
      this.sendIfAllWaiting();
    });

  private sendIfAllWaiting(): void {
    if (this.waiting.length === 0 || this.waiting.length < this.members) return;
    const calls = this.waiting;
    this.waiting = [];
    void this.send(calls);
  }

  private async send(calls: Call[]): Promise<void> {
    // A root's views and its search's leaves read the outputs differently
    // (ownership, policy optimism), so they go as separate batches.
    const batches: Call[][] = [];
    for (const call of calls) {
      const batch = batches.find((candidate) => answerableTogether(candidate[0]!.args, call.args));
      if (batch) batch.push(call);
      else batches.push([call]);
    }
    for (const batch of batches) {
      try {
        const first = batch[0]!.args;
        const states = batch.flatMap((call) => call.args.states);
        const hitsBefore = first.cache ? first.cache.stats().hits : 0;
        const startedAt = getAnimationNow();
        const evals = await this.evaluate({ ...first, states });
        const networkRows = states.length - (first.cache ? first.cache.stats().hits - hitsBefore : 0);
        if (networkRows > 0) this.tracker?.record(networkRows, getAnimationNow() - startedAt);
        let offset = 0;
        for (const call of batch) {
          call.resolve(evals.slice(offset, offset + call.args.states.length));
          offset += call.args.states.length;
        }
      } catch (err) {
        for (const call of batch) call.reject(err);
      }
    }
  }
}
