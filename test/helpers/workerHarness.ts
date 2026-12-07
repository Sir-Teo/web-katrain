import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';

import type { KataGoWorkerRequest, KataGoWorkerResponse } from '../../src/engine/katago/types';
import { MODEL_PATH } from './engineHarness';

/** Where the model is served from in these tests. */
export const WORKER_MODEL_URL = '/models/katago-small.bin.gz';
const WASM_DIR = `${path.resolve(__dirname, '../../node_modules/@tensorflow/tfjs-backend-wasm/dist')}${path.sep}`;

type Message = KataGoWorkerResponse;
type MessageOf<T extends Message['type']> = Extract<Message, { type: T }>;

/** The parts of CacheStorage the worker uses, kept in memory. */
export function memoryCacheStorage(): CacheStorage & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  const cache = {
    match: async (request: Request | string) => {
      const url = typeof request === 'string' ? request : request.url;
      const body = entries.get(url);
      return body === undefined ? undefined : new Response(body);
    },
    put: async (request: Request | string, response: Response) => {
      entries.set(typeof request === 'string' ? request : request.url, await response.text());
    },
  };
  return { entries, open: async () => cache } as unknown as CacheStorage & { entries: Map<string, string> };
}

export interface WorkerHarness {
  messages: Message[];
  send(msg: KataGoWorkerRequest): void;
  /** The first message of `type` at or after index `from` that matches. */
  waitFor<T extends Message['type']>(type: T, match?: (msg: MessageOf<T>) => boolean, from?: number): Promise<MessageOf<T>>;
  stop(): void;
}

/**
 * Runs src/engine/katago/worker.ts in this process, as a module, with the
 * globals a dedicated worker has stubbed in: `self`, `postMessage`, `fetch`
 * for the bundled model, and optionally the Cache API. WASM runs from the
 * package's own binaries. `backendModules` replaces the backend loader, which
 * is how a test puts a stand-in "webgpu" backend in front of the worker.
 */
export async function startWorker(options: {
  caches?: CacheStorage;
  backendModules?: () => object | Promise<object>;
  /**
   * `navigator.gpu` as the worker sees it. The worker asks for an adapter
   * before it lets TF.js try WebGPU, so by default it gets one that answers
   * with a bare adapter: the WebGPU branch then runs (and fails or is stood in
   * for) as in a browser that has a GPU. `null` means no WebGPU at all.
   */
  gpu?: object | null;
} = {}): Promise<WorkerHarness> {
  const messages: Message[] = [];
  const waiters = new Set<() => void>();
  vi.resetModules();
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('location', { href: 'http://localhost/' });
  vi.stubGlobal('postMessage', (msg: Message) => {
    messages.push(msg);
    for (const wake of waiters) wake();
  });
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === WORKER_MODEL_URL) return new Response(new Uint8Array(fs.readFileSync(MODEL_PATH)));
    return new Response('', { status: 404, statusText: 'Not Found' });
  });
  vi.stubGlobal('caches', options.caches);
  const gpu = options.gpu === undefined ? { requestAdapter: async () => ({ features: new Set(), limits: {} }) } : options.gpu;
  if (gpu) Object.defineProperty(globalThis.navigator, 'gpu', { value: gpu, configurable: true });
  vi.doMock('../../src/utils/publicUrl', () => ({ publicUrl: (p: string) => (p === 'tfjs/' ? WASM_DIR : `/${p}`) }));
  if (options.backendModules) vi.doMock('../../src/engine/katago/backendModules', options.backendModules);
  await import('../../src/engine/katago/worker');
  const handler = (globalThis as unknown as { onmessage: (ev: { data: KataGoWorkerRequest }) => void }).onmessage;

  return {
    messages,
    send: (msg) => handler({ data: msg }),
    waitFor: (type, match, from = 0) =>
      new Promise((resolve) => {
        const check = () => {
          for (let i = from; i < messages.length; i++) {
            const msg = messages[i]!;
            if (msg.type === type && (!match || match(msg as never))) {
              waiters.delete(check);
              resolve(msg as never);
              return;
            }
          }
        };
        waiters.add(check);
        check();
      }),
    stop: () => {
      waiters.clear();
      vi.doUnmock('../../src/utils/publicUrl');
      vi.doUnmock('../../src/engine/katago/backendModules');
      vi.unstubAllGlobals();
      delete (globalThis.navigator as { gpu?: object }).gpu;
    },
  };
}

/** An analyze request for an empty board, small enough to finish quickly. */
export function analyzeRequest(args: { id: number; size: number; backend?: 'webgpu' | 'wasm' | 'cpu'; batchSize?: number }): KataGoWorkerRequest {
  const board = Array.from({ length: args.size }, () => Array.from({ length: args.size }, () => null));
  return {
    type: 'katago:analyze',
    id: args.id,
    modelUrl: WORKER_MODEL_URL,
    backend: args.backend ?? 'webgpu',
    board,
    currentPlayer: 'black',
    moveHistory: [],
    komi: 7,
    rules: 'chinese',
    visits: 16,
    maxTimeMs: 60000,
    batchSize: args.batchSize ?? 4,
    nnRandomize: false,
    ownershipMode: 'none',
    reuseTree: false,
  };
}
