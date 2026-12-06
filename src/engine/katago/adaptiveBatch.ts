/**
 * Chooses how many leaves the search sends to the network at once.
 *
 * The batch size used to be a fixed setting (16 by default) whatever the
 * backend or model. A batch cannot be interrupted once it is on the network,
 * and the search checks its time budget and its abort flag only between
 * batches, so a batch's duration is the floor on how quickly the engine can
 * stop or move on. With the b18 network on single-threaded WASM one 19x19
 * evaluation takes about a second: a batch of 16 held the worker for ~15 s,
 * overran every time budget, and left a newer request (the position the user
 * just clicked) waiting behind it.
 *
 * Batching only pays where a batch costs much less than its leaves evaluated
 * one by one -- a GPU. So the size is picked from measured latency instead:
 * the largest power of two, up to the requested size, whose batch is expected
 * to finish within the target. Powers of two keep the number of distinct
 * tensor shapes small, because on WebGPU every new shape compiles new shaders,
 * and the first run of a shape is slow for that reason alone.
 */

/**
 * Leaves in flight per visit the tree already has, at most.
 *
 * Every leaf in a batch is chosen before any of the batch is evaluated, with
 * virtual losses steering later picks away from earlier ones. On a small tree
 * that pushes the batch onto moves the search would never have chosen, and the
 * search plays worse for it. Measured on 9x9 with the bundled network (40
 * positions, two runs each, against a 3000-visit search): with a batch of 16
 * the chosen move lost 3.6 points of win rate at 32 visits and 2.6 at 100,
 * against 2.0 and 1.3-1.6 for batches of 1-4. At 300 visits the batch made no
 * difference. WebGPU asks for 16, and a time budget on a slow GPU stops a
 * search in exactly that low range -- the "WebGPU plays weaker" report in
 * issue #22 is what that looks like.
 *
 * So a batch may hold one leaf per this many visits already searched: the
 * first visits go one at a time, and the full batch is reached at 128 visits,
 * where it no longer costs strength. Rerun with this cap and a batch of 16,
 * the same test lost 0.9 points at 32 visits and 0.8 at 100 (1.3 at 300,
 * within the runs' noise).
 */
export const VISITS_PER_BATCH_LEAF = 8;

/** The largest power of two the tree's size allows, never below 1. */
export function treeBatchCap(rootVisits: number): number {
  const allowed = Math.max(1, Math.floor(rootVisits / VISITS_PER_BATCH_LEAF));
  return 2 ** Math.floor(Math.log2(allowed));
}

/** A batch should finish within this, so cancellation and budgets stay prompt. */
export const TARGET_BATCH_MS = 250;

/**
 * How far an old measurement may drift up per new sample. Keeping the minimum
 * discards one-off stalls -- a first-shape shader compile, a GC pause -- and the
 * drift lets the estimate follow a device that really did get slower.
 */
const DRIFT = 1.1;

const POWERS_OF_TWO = [1, 2, 4, 8, 16, 32, 64] as const;

export class BatchLatencyTracker {
  /** Best recent milliseconds for a batch of each size. */
  private readonly latencyBySize = new Map<number, number>();

  private readonly targetMs: number;

  constructor(targetMs: number = TARGET_BATCH_MS) {
    this.targetMs = targetMs;
  }

  /** Expected milliseconds for a batch of `size`, or null with nothing to go on. */
  estimate(size: number): number | null {
    const exact = this.latencyBySize.get(size);
    if (exact !== undefined) return exact;
    // Extrapolate linearly from the nearest smaller measured size. Linear is
    // the pessimistic case (CPU and WASM), so a GPU, where a bigger batch costs
    // much less than proportionally more, is under-batched for one step and
    // then measured directly.
    let best: { size: number; ms: number } | null = null;
    for (const [measuredSize, ms] of this.latencyBySize) {
      if (measuredSize < size && (!best || measuredSize > best.size)) best = { size: measuredSize, ms };
    }
    return best ? (best.ms / best.size) * size : null;
  }

  /** The batch size to use next, never above `requested`. */
  next(requested: number): number {
    const ceiling = Math.max(1, Math.floor(requested));
    let chosen = 1;
    for (const size of POWERS_OF_TWO) {
      if (size > ceiling) break;
      const expected = this.estimate(size);
      // Nothing measured yet: start from one leaf, which the warm-up already
      // compiled, and grow from what it costs.
      if (expected === null) break;
      if (expected > this.targetMs) break;
      chosen = size;
    }
    // A requested size that is not a power of two is still honoured as the
    // top step when everything up to it is affordable.
    if (chosen * 2 > ceiling && ceiling > chosen) {
      const expected = this.estimate(ceiling);
      if (expected !== null && expected <= this.targetMs) chosen = ceiling;
    }
    return chosen;
  }

  /**
   * Network evaluations a second at the best batch size measured so far, or
   * null before the first batch. A search visit costs about one evaluation,
   * so this is close to the visits a second the device can sustain.
   */
  bestThroughputPerSecond(): number | null {
    let best: number | null = null;
    for (const [size, ms] of this.latencyBySize) {
      if (!(ms > 0)) continue;
      const perSecond = (size * 1000) / ms;
      if (best === null || perSecond > best) best = perSecond;
    }
    return best;
  }

  record(size: number, elapsedMs: number): void {
    if (!(size >= 1) || !Number.isFinite(elapsedMs) || elapsedMs < 0) return;
    const previous = this.latencyBySize.get(size);
    this.latencyBySize.set(size, previous === undefined ? elapsedMs : Math.min(elapsedMs, previous * DRIFT));
  }
}

const trackers = new WeakMap<object, Map<number, BatchLatencyTracker>>();

/** One tracker per network and board area: a 9x9 batch says little about 19x19. */
export function batchLatencyTrackerFor(model: object, boardArea: number): BatchLatencyTracker {
  let byArea = trackers.get(model);
  if (!byArea) {
    byArea = new Map();
    trackers.set(model, byArea);
  }
  let tracker = byArea.get(boardArea);
  if (!tracker) {
    tracker = new BatchLatencyTracker();
    byArea.set(boardArea, tracker);
  }
  return tracker;
}
