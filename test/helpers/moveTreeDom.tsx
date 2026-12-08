import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { computeMoveTreeLayout, type MoveTreeLayoutDirection, type MoveTreeLayoutItem } from '../../src/utils/moveTreeLayout';

/*
 * The move tree's layout worker, run in this process and held on a leash. A
 * tree past the worker threshold (240 nodes) asks it for every layout and
 * keeps drawing the previous one until it answers; this worker keeps each
 * request until the test calls `reply`, so a test can look at the tree while
 * a layout is still being worked out. It answers the way the real worker does,
 * with `computeMoveTreeLayout`.
 */

type LayoutRequest = { requestId: number; items: MoveTreeLayoutItem[]; direction?: MoveTreeLayoutDirection };
type Listener = ((event: { data: unknown }) => void) | null;

export interface HeldLayoutWorker {
  /** Every request the tree has sent, answered or not. */
  requests: LayoutRequest[];
  /** Answer the requests still waiting. */
  reply(): void;
  /** Put the real `Worker` global back. */
  restore(): void;
}

export const holdLayoutWorker = (): HeldLayoutWorker => {
  const requests: LayoutRequest[] = [];
  const waiting: Array<{ worker: { onmessage: Listener }; request: LayoutRequest }> = [];
  class LayoutWorker {
    onmessage: Listener = null;
    onerror: (() => void) | null = null;
    postMessage(request: LayoutRequest) {
      requests.push(request);
      waiting.push({ worker: this, request });
    }
    terminate() {}
  }
  vi.stubGlobal('Worker', LayoutWorker);
  return {
    requests,
    reply: () => {
      act(() => {
        for (const { worker, request } of waiting.splice(0)) {
          worker.onmessage?.({
            data: { requestId: request.requestId, ok: true, layout: computeMoveTreeLayout(request.items, request.direction) },
          });
        }
      });
    },
    restore: () => vi.unstubAllGlobals(),
  };
};

const COLUMNS = 'abcdefghijklmnopqrs';

/**
 * An SGF of `moves` alternating moves on a 19x19 board, each on its own
 * point, with optional variations: `{ at, length }` branches off before move
 * `at` (1-based) and runs `length` moves on points of its own.
 */
export const longGameSgf = (moves: number, variations: Array<{ at: number; length: number }> = []): string => {
  const point = (index: number) => `${COLUMNS[index % 19]}${COLUMNS[Math.floor(index / 19) % 19]}`;
  const move = (n: number, index: number) => `;${n % 2 === 1 ? 'B' : 'W'}[${point(index)}]`;
  let spare = moves;
  const line = (from: number): string => {
    let out = '';
    for (let n = from; n <= moves; n += 1) {
      const branch = variations.find((variation) => variation.at === n);
      if (branch) {
        let side = '';
        for (let k = 0; k < branch.length; k += 1) side += move(n + k, spare++);
        return `${out}(${move(n, n - 1)}${line(n + 1)})(${side})`;
      }
      out += move(n, n - 1);
    }
    return out;
  };
  return `(;GM[1]FF[4]SZ[19]${line(1)})`;
};
