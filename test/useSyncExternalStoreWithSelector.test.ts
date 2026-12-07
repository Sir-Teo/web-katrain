import { describe, expect, it, vi } from 'vitest';
import { selectWithMemo, type SelectionMemo } from '../src/shims/useSyncExternalStoreWithSelector';

type Snapshot = { moves: { x: number; y: number }[] };

describe('the store selection memo behind useGameStore', () => {
  const snapshot: Snapshot = { moves: [{ x: 3, y: 3 }, { x: 15, y: 15 }] };
  const pick = (x: number) => (state: Snapshot) => state.moves.find((move) => move.x === x) ?? null;

  it('recomputes when the selector changes even though the store did not', () => {
    // A selector closing over component state (the hovered point) changes
    // with that state alone. Answering from the cache kept the old hover.
    const memo: SelectionMemo<Snapshot, { x: number; y: number } | null> = { hasMemo: false };

    expect(selectWithMemo(memo, snapshot, pick(2))).toBeNull();
    expect(selectWithMemo(memo, snapshot, pick(3))).toBe(snapshot.moves[0]);
    expect(selectWithMemo(memo, snapshot, pick(15))).toBe(snapshot.moves[1]);
  });

  it('answers from the cache while neither the store nor the selector changes', () => {
    const memo: SelectionMemo<Snapshot, number> = { hasMemo: false };
    const selector = vi.fn((state: Snapshot) => state.moves.length);

    selectWithMemo(memo, snapshot, selector);
    selectWithMemo(memo, snapshot, selector);
    expect(selector).toHaveBeenCalledTimes(1);

    selectWithMemo(memo, { moves: [] }, selector);
    expect(selector).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous object for an equal selection, so nobody re-renders for it', () => {
    const memo: SelectionMemo<Snapshot, { count: number }> = { hasMemo: false };
    const sameCount = (a: { count: number }, b: { count: number }) => a.count === b.count;

    const first = selectWithMemo(memo, snapshot, (state) => ({ count: state.moves.length }), sameCount);
    const second = selectWithMemo(memo, { moves: [...snapshot.moves] }, (state) => ({ count: state.moves.length }), sameCount);

    expect(second).toBe(first);
    // And a repeat read of that equal result is served from the cache.
    const selector = vi.fn((state: Snapshot) => ({ count: state.moves.length }));
    const third = selectWithMemo(memo, snapshot, selector, sameCount);
    expect(selectWithMemo(memo, snapshot, selector, sameCount)).toBe(third);
    expect(selector).toHaveBeenCalledTimes(1);
  });
});
