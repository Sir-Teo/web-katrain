import { beforeEach, describe, expect, it } from 'vitest';
import {
  claimTapConfirmHint,
  getTapConfirmAction,
  resetTapConfirmHintForTests,
  TAP_CONFIRM_HINT_KEY,
} from '../src/utils/tapConfirm';

describe('tap confirm helper', () => {
  const pending = { x: 3, y: 15, player: 'black' as const, nodeId: 'n1' };

  it('previews the first tap', () => {
    expect(getTapConfirmAction(null, { x: 3, y: 15 }, 'black', 'n1')).toEqual({ type: 'preview', pending });
  });

  it('commits a second tap on the same point for the same player', () => {
    expect(getTapConfirmAction(pending, { x: 3, y: 15 }, 'black', 'n1')).toEqual({ type: 'commit' });
  });

  it('starts a fresh preview for a different point, player or position', () => {
    expect(getTapConfirmAction(pending, { x: 4, y: 15 }, 'black', 'n1').type).toBe('preview');
    expect(getTapConfirmAction(pending, { x: 3, y: 15 }, 'white', 'n1').type).toBe('preview');
    expect(getTapConfirmAction(pending, { x: 3, y: 15 }, 'black', 'n2').type).toBe('preview');
  });
});

describe('tap again to place hint', () => {
  const memoryStorage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
  };

  beforeEach(() => resetTapConfirmHintForTests());

  it('is shown on the first ghost stone ever, then never again', () => {
    const storage = memoryStorage();
    expect(claimTapConfirmHint(storage)).toBe(true);
    expect(storage.getItem(TAP_CONFIRM_HINT_KEY)).toBe('seen');
    expect(claimTapConfirmHint(storage)).toBe(false);
    resetTapConfirmHintForTests();
    // A later visit reads the stored flag.
    expect(claimTapConfirmHint(storage)).toBe(false);
  });

  it('is shown once per page when nothing can be stored', () => {
    expect(claimTapConfirmHint(null)).toBe(true);
    expect(claimTapConfirmHint(null)).toBe(false);
  });
});
