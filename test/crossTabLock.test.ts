import { afterEach, describe, expect, it } from 'vitest';
import { createFakeLockManager } from './helpers/fakeLocks';
import { tryCrossTabLock } from '../src/utils/crossTab';

const useLocks = (locks: unknown) => {
  Object.defineProperty(globalThis.navigator, 'locks', { value: locks, configurable: true });
};

afterEach(() => {
  delete (globalThis.navigator as { locks?: unknown }).locks;
});

describe('tryCrossTabLock', () => {
  it('lets the page take its lock again once release resolves', async () => {
    useLocks(createFakeLockManager());
    for (let round = 0; round < 3; round++) {
      const lock = await tryCrossTabLock('runner');
      expect(typeof lock).toBe('object');
      // Released straight away, asking again found the lock still held.
      await (lock as { release: () => Promise<void> }).release();
    }
  });

  it('reports busy while another holder has the lock', async () => {
    useLocks(createFakeLockManager());
    const first = await tryCrossTabLock('runner');
    expect(await tryCrossTabLock('runner')).toBe('busy');
    await (first as { release: () => Promise<void> }).release();
    expect(typeof await tryCrossTabLock('runner')).toBe('object');
  });

  it('is unsupported without Web Locks', async () => {
    useLocks(undefined);
    expect(await tryCrossTabLock('runner')).toBe('unsupported');
  });
});
