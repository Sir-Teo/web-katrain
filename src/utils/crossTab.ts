/**
 * Coordination between the app's open tabs and windows.
 *
 * The installed app and a browser tab on the same site share one IndexedDB and
 * one localStorage, and each used to read, change and write them back as if it
 * were alone: the last writer won, and whatever the other had saved in between
 * was gone. Two browser features close that gap, and both are optional here --
 * where one is missing the app behaves as it did before.
 *
 * - Web Locks (`navigator.locks`) serialize a read-modify-write across tabs.
 * - BroadcastChannel tells the other tabs that something changed, so they read
 *   it again instead of showing (and later writing back) a stale copy.
 */

type LockGrantedCallback<T> = (lock: unknown) => T | Promise<T>;

type LockManagerLike = {
  request: <T>(
    name: string,
    optionsOrCallback: { ifAvailable?: boolean } | LockGrantedCallback<T>,
    callback?: LockGrantedCallback<T>
  ) => Promise<T>;
  query?: () => Promise<{ held?: Array<{ name?: string }> }>;
};

const getLockManager = (): LockManagerLike | null => {
  try {
    const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
    return locks && typeof locks.request === 'function' ? locks : null;
  } catch {
    return null;
  }
};

const createPageId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `page_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};

/** This page load, as the other tabs know it. A reload is a new page. */
const PAGE_ID = createPageId();

/**
 * Runs `task` while holding the named lock in every tab of this origin.
 *
 * Without Web Locks, or when the lock manager itself refuses (an opaque
 * origin, a sandboxed frame), the task simply runs: this tab's own queue still
 * orders its writes, which is all the app ever had.
 */
export const withCrossTabLock = async <T>(name: string, task: () => Promise<T>): Promise<T> => {
  const locks = getLockManager();
  if (!locks) return task();
  let started = false;
  try {
    return await locks.request<T>(name, () => {
      started = true;
      return task();
    });
  } catch (error) {
    if (started) throw error;
    return task();
  }
};

export type HoldLockResult = 'held' | 'busy' | 'unsupported';

/**
 * Takes the named lock for the rest of this page's life, if nobody holds it.
 * A held lock is how other tabs can tell this one is still open: the browser
 * releases it when the page goes away, crash included.
 */
export const holdCrossTabLock = (name: string): Promise<HoldLockResult> => {
  const locks = getLockManager();
  if (!locks) return Promise.resolve('unsupported');
  return new Promise((resolve) => {
    locks
      .request<unknown>(name, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve('busy');
          return undefined;
        }
        resolve('held');
        // Never settles: the lock is released when the page is.
        return new Promise<never>(() => undefined);
      })
      .catch(() => resolve('unsupported'));
  });
};

/**
 * Takes the named lock if nobody holds it, until `release` is called (or the
 * page goes away). 'busy' when another tab has it; without Web Locks,
 * 'unsupported', and the caller decides whether to go ahead alone.
 *
 * `release` resolves once the lock is free. The browser lets go of a lock a
 * moment after its holder is done, so asking again straight away found this
 * page's own lock still held, and read it as another tab's.
 */
export const tryCrossTabLock = (name: string): Promise<{ release: () => Promise<void> } | 'busy' | 'unsupported'> => {
  const locks = getLockManager();
  if (!locks) return Promise.resolve('unsupported');
  return new Promise((resolve) => {
    const request: Promise<unknown> = locks.request<unknown>(name, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve('busy');
        return undefined;
      }
      return new Promise<void>((release) => resolve({
        release: () => {
          release();
          // The request settles only after the lock has been let go.
          return request.then(() => undefined, () => undefined);
        },
      }));
    });
    request.catch(() => resolve('unsupported'));
  });
};

/** Names of the locks some open tab holds, or null when that cannot be known. */
export const heldCrossTabLocks = async (): Promise<Set<string> | null> => {
  const locks = getLockManager();
  if (!locks || typeof locks.query !== 'function') return null;
  try {
    const snapshot = await locks.query();
    return new Set((snapshot.held ?? []).map((lock) => lock.name ?? '').filter(Boolean));
  } catch {
    return null;
  }
};

/** Tells every other tab of this origin listening on `channelName`. */
export const broadcastCrossTab = (channelName: string, message: Record<string, unknown> = {}): void => {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    // A channel per message: a message posted before close() is still
    // delivered, and nothing is left open to keep a page (or a test) alive.
    const channel = new BroadcastChannel(channelName);
    channel.postMessage({ ...message, origin: PAGE_ID });
    channel.close();
  } catch {
    // A browser without a working channel just doesn't hear about it.
  }
};

/** Listens for other tabs' messages on `channelName`; this page's own are ignored. */
export const subscribeCrossTab = (
  channelName: string,
  listener: (message: Record<string, unknown>) => void
): (() => void) => {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(channelName);
  } catch {
    return () => undefined;
  }
  channel.onmessage = (event: MessageEvent) => {
    const data = event.data as unknown;
    if (!data || typeof data !== 'object') return;
    const message = data as Record<string, unknown>;
    if (message.origin === PAGE_ID) return;
    listener(message);
  };
  return () => channel.close();
};
