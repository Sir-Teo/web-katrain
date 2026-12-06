import { describe, expect, it } from 'vitest';
import type { Move } from '../src/types';
import { appendMove, EMPTY_MOVE_HISTORY, lastMoves, MoveList, moveHistoryToArray } from '../src/utils/moveHistory';

const line: Move[] = Array.from({ length: 7 }, (_, i) => ({ x: i, y: i % 3, player: i % 2 ? 'white' : 'black' }));

describe('MoveList', () => {
  it('reads like the array it replaces', () => {
    const list = MoveList.from(line);
    expect(list.length).toBe(line.length);
    expect(list.toArray()).toEqual(line);
    for (const index of [0, 3, 6, 7, -1, -2, -7, -8, 1.9, -1.5, Number.NaN]) {
      expect(list.at(index)).toBe(line.at(index));
    }
    for (const count of [0, 1, 5, 7, 9, -1, Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(list.takeLast(count)).toEqual(lastMoves(line, count));
    }
    expect(lastMoves(line, 5)).toEqual(line.slice(-5));
    expect(JSON.stringify({ moveHistory: list })).toBe(JSON.stringify({ moveHistory: line }));
  });

  it('shares every move but the last with the history it extends', () => {
    const parent = MoveList.from(line);
    const child = appendMove(parent, { x: 8, y: 8, player: 'white' });
    const sibling = appendMove(parent, { x: 0, y: 8, player: 'white' });
    expect(child.previous).toBe(parent);
    expect(sibling.previous).toBe(parent);
    expect(parent.length).toBe(line.length);
    expect(child.at(-1)).toEqual({ x: 8, y: 8, player: 'white' });
    expect(moveHistoryToArray(child)).toEqual([...line, { x: 8, y: 8, player: 'white' }]);
    expect(moveHistoryToArray(parent)).toEqual(line);
  });

  it('extends a plain array history, as tests and older positions write it', () => {
    const extended = appendMove(line, { x: 8, y: 8, player: 'white' });
    expect(extended).toBeInstanceOf(MoveList);
    expect(moveHistoryToArray(extended)).toEqual([...line, { x: 8, y: 8, player: 'white' }]);
    const copy = moveHistoryToArray(line);
    expect(copy).toEqual(line);
    expect(copy).not.toBe(line);
  });

  it('starts empty', () => {
    expect(EMPTY_MOVE_HISTORY.length).toBe(0);
    expect(EMPTY_MOVE_HISTORY.at(-1)).toBeUndefined();
    expect(moveHistoryToArray(EMPTY_MOVE_HISTORY)).toEqual([]);
    expect(lastMoves(EMPTY_MOVE_HISTORY, 5)).toEqual([]);
  });
});
