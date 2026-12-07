import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * A function whose identity never changes and that always runs the latest
 * `callback`.
 *
 * For handlers handed to memoized children: an inline arrow is a new function
 * on every render, which tells `React.memo` the props changed and re-renders
 * the child anyway. The latest callback is stored after the commit, so calling
 * this during render runs the previous one; it is meant for event handlers.
 */
export function useStableCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result
): (...args: Args) => Result {
  const ref = useRef(callback);
  useLayoutEffect(() => {
    ref.current = callback;
  });
  return useCallback((...args: Args) => ref.current(...args), []);
}
