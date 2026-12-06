import { describe, expect, it } from 'vitest';
import { BatchLatencyTracker, TARGET_BATCH_MS, VISITS_PER_BATCH_LEAF, batchLatencyTrackerFor, treeBatchCap } from '../src/engine/katago/adaptiveBatch';

describe('adaptive batch sizing', () => {
  it('starts from one leaf when nothing has been measured', () => {
    expect(new BatchLatencyTracker().next(16)).toBe(1);
  });

  it('keeps a slow network on one leaf so a batch never blocks for long', () => {
    // b18 on single-threaded WASM: about a second per 19x19 evaluation. A fixed
    // batch of 16 held the worker for ~15 s.
    const tracker = new BatchLatencyTracker();
    tracker.record(1, 950);
    expect(tracker.next(16)).toBe(1);
  });

  it('grows through powers of two while the expected batch fits the target', () => {
    const tracker = new BatchLatencyTracker();
    tracker.record(1, 30);
    // Linear extrapolation: 2 -> 60 ms, 4 -> 120, 8 -> 240, 16 -> 480.
    expect(tracker.next(16)).toBe(8);
  });

  it('lets a GPU reach the requested size once batching measures cheap', () => {
    const tracker = new BatchLatencyTracker();
    tracker.record(1, 40);
    expect(tracker.next(16)).toBe(4);
    tracker.record(4, 55);
    expect(tracker.next(16)).toBe(16);
    tracker.record(16, 90);
    expect(tracker.next(16)).toBe(16);
  });

  it('never exceeds the requested size, and honours a non-power-of-two ceiling', () => {
    const tracker = new BatchLatencyTracker();
    tracker.record(1, 1);
    expect(tracker.next(4)).toBe(4);
    expect(tracker.next(12)).toBe(12);
    expect(tracker.next(0)).toBe(1);
  });

  it('ignores a one-off stall such as a first-shape shader compile', () => {
    const tracker = new BatchLatencyTracker();
    tracker.record(8, 60);
    tracker.record(8, 2000);
    expect(tracker.estimate(8)).toBeLessThanOrEqual(66);
  });

  it('follows a device that really slowed down', () => {
    const tracker = new BatchLatencyTracker();
    tracker.record(8, 100);
    for (let i = 0; i < 20; i++) tracker.record(8, 600);
    expect(tracker.estimate(8)).toBe(600);
    expect(tracker.next(8)).toBeLessThan(8);
  });

  it('ignores invalid samples', () => {
    const tracker = new BatchLatencyTracker();
    tracker.record(0, 10);
    tracker.record(1, Number.NaN);
    tracker.record(1, -5);
    expect(tracker.estimate(1)).toBeNull();
  });

  it('keeps one tracker per network and board area', () => {
    const a = {};
    const b = {};
    expect(batchLatencyTrackerFor(a, 361)).toBe(batchLatencyTrackerFor(a, 361));
    expect(batchLatencyTrackerFor(a, 81)).not.toBe(batchLatencyTrackerFor(a, 361));
    expect(batchLatencyTrackerFor(b, 361)).not.toBe(batchLatencyTrackerFor(a, 361));
  });

  it('targets a batch short enough to cancel promptly', () => {
    expect(TARGET_BATCH_MS).toBeLessThanOrEqual(300);
  });

  it('grows the batch with the tree, one leaf per eight visits, in powers of two', () => {
    expect(VISITS_PER_BATCH_LEAF).toBe(8);
    const caps = [0, 1, 8, 15, 16, 24, 32, 63, 64, 128, 1000].map(treeBatchCap);
    expect(caps).toEqual([1, 1, 1, 1, 2, 2, 4, 4, 8, 16, 64]);
  });
});
