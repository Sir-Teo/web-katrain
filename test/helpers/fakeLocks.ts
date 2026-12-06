// A Web Locks manager shared by every "tab" in a test: exclusive, FIFO per
// name, with ifAvailable and query(), which is all src/utils/crossTab.ts uses.
type Callback = (lock: { name: string } | null) => unknown;

export const createFakeLockManager = () => {
  const tails = new Map<string, Promise<unknown>>();
  const held = new Set<string>();
  const queued = new Map<string, number>();
  let requests = 0;
  return {
    get requests() {
      return requests;
    },
    request(name: string, optionsOrCallback: { ifAvailable?: boolean } | Callback, maybeCallback?: Callback) {
      requests += 1;
      const options = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback;
      const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
      if (options.ifAvailable && (held.has(name) || (queued.get(name) ?? 0) > 0)) {
        return Promise.resolve().then(() => callback(null));
      }
      queued.set(name, (queued.get(name) ?? 0) + 1);
      const run = (tails.get(name) ?? Promise.resolve()).then(async () => {
        queued.set(name, (queued.get(name) ?? 1) - 1);
        held.add(name);
        try {
          return await callback({ name });
        } finally {
          held.delete(name);
        }
      });
      tails.set(name, run.catch(() => undefined));
      return run;
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
};
