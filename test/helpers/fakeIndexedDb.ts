// Minimal fake IndexedDB sufficient for src/utils/library.ts,
// src/utils/practiceCardStorage.ts, src/utils/recentGames.ts and
// src/utils/analysisPersistence.ts, src/utils/batchReviewQueue.ts and
// src/utils/reviewSummaryStorage.ts. Every database shares one map of stores,
// which is fine while their store names differ ('items'/'meta', 'cards',
// 'recentGames', 'evaluations', 'batchJobs', 'reviewSummaries').
export type FakeIdb = {
  factory: unknown;
  stores: Map<string, Map<string, unknown>>;
  failWrites: boolean;
  failReads: boolean;
};

export const createFakeIdb = (): FakeIdb => {
  const state: FakeIdb = { factory: null, stores: new Map(), failWrites: false, failReads: false };
  const later = (fn: () => void) => setTimeout(fn, 0);
  const makeDb = () => ({
    objectStoreNames: { contains: (n: string) => state.stores.has(n) },
    createObjectStore: (n: string) => {
      state.stores.set(n, new Map());
      return { createIndex: () => undefined };
    },
    close: () => undefined,
    transaction: (names: string | string[], mode: string) => {
      const ops: Array<() => void> = [];
      const tx: Record<string, unknown> = { error: null };
      // What this transaction has put or deleted so far, so its own reads
      // (count, index keys) see them as a real one does.
      const staged = new Map<string, Map<string, unknown>>();
      const deleted = new Map<string, Set<string>>();
      const view = (n: string) => {
        const merged = new Map(state.stores.get(n)!);
        for (const key of deleted.get(n) ?? []) merged.delete(key);
        for (const [key, value] of staged.get(n) ?? []) merged.set(key, value);
        return merged;
      };
      const objectStore = (n: string) => {
        const req = (fn: () => unknown) => {
          const r: Record<string, unknown> = {};
          later(() => {
            if (state.failReads) { r.error = new Error('read failed'); (r.onerror as () => void)?.(); return; }
            r.result = fn(); (r.onsuccess as () => void)?.();
          });
          return r;
        };
        return {
          getAll: () => req(() => [...state.stores.get(n)!.values()].map((v) => structuredClone(v))),
          clear: () => { ops.push(() => state.stores.get(n)!.clear()); },
          put: (v: { id?: string; key?: string }) => {
            const c = structuredClone(v);
            const key = (c.id ?? c.key)!;
            if (!staged.has(n)) staged.set(n, new Map());
            staged.get(n)!.set(key, c);
            deleted.get(n)?.delete(key);
            ops.push(() => state.stores.get(n)!.set(key, c));
          },
          delete: (key: string) => {
            if (!deleted.has(n)) deleted.set(n, new Set());
            deleted.get(n)!.add(key);
            staged.get(n)?.delete(key);
            ops.push(() => state.stores.get(n)!.delete(key));
          },
          get: (key: string) => req(() => {
            const value = view(n).get(key);
            return value === undefined ? undefined : structuredClone(value);
          }),
          count: () => req(() => view(n).size),
          index: (field: string) => ({
            getAllKeys: (_query: unknown, limit?: number) => req(() => {
              const entries = [...view(n).entries()]
                .sort((a, b) => Number((a[1] as Record<string, unknown>)[field]) - Number((b[1] as Record<string, unknown>)[field]));
              return entries.slice(0, limit ?? entries.length).map(([key]) => key);
            }),
          }),
        };
      };
      tx.objectStore = objectStore;
      later(() => later(() => {
        if (mode === 'readwrite' && state.failWrites) {
          tx.error = new Error('QuotaExceededError');
          (tx.onabort as () => void)?.();
          return;
        }
        for (const op of ops) op();
        (tx.oncomplete as () => void)?.();
      }));
      void names;
      return tx;
    },
  });
  state.factory = {
    open: (name?: string) => {
      const r: Record<string, unknown> = {};
      later(() => {
        const db = makeDb();
        r.result = db;
        const storeFor: Record<string, string> = {
          'web-katrain-practice': 'cards',
          'web-katrain-recent': 'recentGames',
          'web-katrain-analysis': 'evaluations',
          'web-katrain-batch-review': 'batchJobs',
          'web-katrain-reviews': 'reviewSummaries',
        };
        const created = state.stores.has(storeFor[name ?? ''] ?? 'items');
        if (!created) (r.onupgradeneeded as () => void)?.();
        (r.onsuccess as () => void)?.();
      });
      return r;
    },
  };
  return state;
};

export const mapStorage = () => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
};
