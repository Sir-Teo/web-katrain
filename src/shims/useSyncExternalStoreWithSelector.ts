import React from 'react';

type Subscribe = (onStoreChange: () => void) => () => void;
type Selector<S, T> = (snapshot: S) => T;
type EqualityFn<T> = (a: T, b: T) => boolean;

/** What the last selection was computed from. */
export type SelectionMemo<S, T> = {
  hasMemo: boolean;
  snapshot?: S;
  selector?: Selector<S, T>;
  selection?: T;
};

/**
 * The selection for `snapshot`, reusing the last one when nothing it was
 * computed from has changed.
 *
 * "Nothing" includes the selector. A selector that reads a component's own
 * state -- `useGameStore((s) => s.moves.find((m) => m.x === hovered.x))` --
 * changes when that state does, with the store untouched; keyed on the store's
 * snapshot alone, it kept answering with the previous hover. The candidate
 * list's hover preview stopped reaching the board that way, and a row never
 * became "the row on the board" that a click plays.
 *
 * An equal selection (by `isEqual`) keeps the previous object, so a new
 * selector that picks out the same thing does not re-render anyone.
 */
export function selectWithMemo<S, T>(
  memo: SelectionMemo<S, T>,
  snapshot: S,
  selector: Selector<S, T>,
  isEqual?: EqualityFn<T>
): T {
  if (memo.hasMemo && memo.selector === selector && Object.is(snapshot, memo.snapshot)) {
    return memo.selection as T;
  }
  const nextSelection = selector(snapshot);
  memo.snapshot = snapshot;
  memo.selector = selector;
  if (memo.hasMemo && isEqual && isEqual(memo.selection as T, nextSelection)) {
    return memo.selection as T;
  }
  memo.hasMemo = true;
  memo.selection = nextSelection;
  return nextSelection;
}

function useSyncExternalStoreWithSelector<S, T>(
  subscribe: Subscribe,
  getSnapshot: () => S,
  getServerSnapshot: (() => S) | undefined,
  selector: Selector<S, T>,
  isEqual?: EqualityFn<T>
): T {
  const memoRef = React.useRef<SelectionMemo<S, T>>({ hasMemo: false });

  const memoizedSelector = React.useCallback(
    (snapshot: S): T => selectWithMemo(memoRef.current, snapshot, selector, isEqual),
    [isEqual, selector]
  );

  const getSelection = React.useCallback(() => memoizedSelector(getSnapshot()), [getSnapshot, memoizedSelector]);
  const getServerSelection = React.useCallback(
    () => memoizedSelector(getServerSnapshot ? getServerSnapshot() : getSnapshot()),
    [getServerSnapshot, getSnapshot, memoizedSelector]
  );

  const selection = React.useSyncExternalStore(subscribe, getSelection, getServerSelection);
  React.useDebugValue(selection);
  return selection;
}

export { useSyncExternalStoreWithSelector };
export default { useSyncExternalStoreWithSelector };
