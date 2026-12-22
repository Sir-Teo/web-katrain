import { onEmbeddedEngineChange } from './engineSource';
import { KataGoCanceledError } from './canceled';
import { EMBEDDED_BACKEND, EMBEDDED_GPU_BACKEND, GPU_POSITIONS, embeddedAvailable, engineThreads, gpuThreadsFor, type EmbeddedConfig, type NativeCommand } from './embeddedConfig';
import { KataGoRemoteClient, type BridgeSocket } from './remoteClient';

/** What the embedded worker posts: a line of output, a failure, its end, or whether it is using the GPU. */
export type NativeWorkerReply = { line: string } | { error: string } | { exited: true } | { gpu: boolean; note: string };
export type NativeWorker = Pick<Worker, 'terminate'> & { postMessage(line: string): void };

/** How long KataGo has to exit when asked to. Mid-search it takes one evaluation. */
const EXIT_WITHIN_MS = 3000;

/** Why the GPU was given up on. Kept until the engine settings change, so that no engine tries it again. */
let gpuTrouble: string | null = null;

export function startNativeWorker(command: NativeCommand, options: EmbeddedConfig,
                                  receive: (line: string) => void, fail: (reason: string) => void, onGpu?: (inUse: boolean) => void): NativeWorker {
  if (!embeddedAvailable()) throw new Error('KataGo C++ requires cross-origin isolation and WebAssembly threads. Reload after the first visit or choose a different engine.');
  const worker = new Worker(new URL('./embeddedWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<NativeWorkerReply>) => {
    if ('error' in data) fail(data.error);
    else if ('line' in data) receive(data.line);
    else if ('gpu' in data) {
      if (!data.gpu) {
        gpuTrouble = data.note;
        console.warn('KataGo is not using the GPU:', data.note);
      }
      onGpu?.(data.gpu);
    }
  };
  worker.onerror = (e) => fail(e.message || 'Could not start the KataGo worker.');
  worker.onmessageerror = () => fail('Unreadable KataGo worker response.');
  worker.postMessage({ command, options: gpuTrouble === null ? options : { ...options, gpu: undefined } });
  let ending = false;
  return {
    postMessage: (line) => worker.postMessage(line),
    /**
     * Ends the engine, which is heard from no more. WebKit does not stop the
     * sleeping threads of a worker it terminates, so each engine ended that way
     * kept its memory, and starting others grew slower until they hung. Let
     * KataGo end its own threads first.
     */
    terminate: () => {
      if (ending) return;
      ending = true;
      const end = () => { clearTimeout(timer); worker.terminate(); };
      const timer = setTimeout(end, EXIT_WITHIN_MS);
      worker.onmessage = ({ data }: MessageEvent<NativeWorkerReply>) => { if (!('line' in data) && !('gpu' in data)) end(); };
      worker.onerror = worker.onmessageerror = end;
      worker.postMessage(null);
    },
  };
}

/**
 * A game's positions, a few visits each, are searched one thread apiece and as
 * many at once as there are threads. A three-visit search has work for one or
 * two threads at a time, so taking the positions in turn with all four left
 * most of them waiting: 24 positions on the Strong network took 12.1 s, and
 * 4.0 s side by side (4 cores). Each position then has the time its share of
 * the threads would have had.
 */
export function searchTurnsSideBySide(line: string, threads: number): string {
  if (threads < 2 || !line.includes('"analyzeTurns"')) return line;
  const query = JSON.parse(line);
  const turns = Array.isArray(query.analyzeTurns) ? query.analyzeTurns.length : 0;
  if (turns < 2) return line;
  const settings = { ...query.overrideSettings, numSearchThreads: 1 };
  if (typeof settings.maxTime === 'number') settings.maxTime *= Math.min(threads, turns);
  return JSON.stringify({ ...query, overrideSettings: settings });
}

/** The same with the network on the GPU, which answers all the threads of a query in one batch. */
export function searchOnGpu(line: string): string {
  const query = JSON.parse(line);
  if (query.action) return line;
  const turns = Math.min(GPU_POSITIONS, Array.isArray(query.analyzeTurns) ? Math.max(1, query.analyzeTurns.length) : 1);
  const settings = { ...query.overrideSettings, numSearchThreads: gpuThreadsFor(query.maxVisits ?? Infinity, turns) };
  if (typeof settings.maxTime === 'number') settings.maxTime *= turns;
  return JSON.stringify({ ...query, overrideSettings: settings });
}

// Mirror the native JSON transport so groups, query priorities, cancellation,
// live focus and the perspective/ownership conversion have a single code path.
function embeddedSocket(options: EmbeddedConfig, gpuState: (inUse: boolean) => void): BridgeSocket {
  let open = false;
  let onGpu = false;
  const socket: BridgeSocket = {
    readyState: 0, onmessage: null, onclose: null, onopen: null, onerror: null,
    send: (line) => {
      if (options.mode === 'parallel') line = onGpu ? searchOnGpu(line) : searchTurnsSideBySide(line, engineThreads({ ...options, gpu: false }));
      if (options.mode === 'reference') {
        const query = JSON.parse(line);
        if (query.overrideSettings) {
          query.overrideSettings.wideRootNoise = 0;
          query.overrideSettings.rootNumSymmetriesToSample = 1;
          // Reference searches run to the visit budget. Keep user cancellation
          // and live updates available throughout a long review.
          delete query.overrideSettings.maxTime;
          line = JSON.stringify(query);
        }
      }
      worker.postMessage(line);
    },
    close: () => { worker.terminate(); open = false; Object.assign(socket, { readyState: 3 }); },
  };
  const worker = startNativeWorker('analysis', options, (line) => {
    if (!open) {
      if (!line.startsWith('{')) return;
      const message = JSON.parse(line);
      if (message.id !== 'init') return;
      if (message.error || !message.models?.length) {
        fail(message.error || 'KataGo could not identify its model.');
        return;
      }
      open = true;
      Object.assign(socket, { readyState: 1 });
      socket.onmessage?.({ data: JSON.stringify({
        bridge: 'hello', protocol: 1, ready: true, model: message.models[0].internalName,
        humanModel: message.models.length > 1,
      }) });
    } else socket.onmessage?.({ data: line });
  }, fail, (inUse) => { onGpu = inUse; gpuState(inUse); });
  function fail(reason: string) {
    socket.close();
    socket.onclose?.({ reason });
  }
  worker.postMessage(JSON.stringify({ id: 'init', action: 'query_models' }));
  return socket;
}

/** How long an engine sized for a larger board outlives its last use on one. */
const SHRINK_AFTER_MS = 5000;

type Group = 'interactive' | 'background';
type Board = readonly (readonly unknown[])[];
type Sized = { client: KataGoRemoteClient; size: number; running: number; neededAt: number; onGpu?: boolean };

const sideOf = (board: Board) => Math.max(board.length, board[0]?.length ?? 0);

/**
 * The built-in engine, sized for the board in play (EmbeddedConfig.boardSize).
 *
 * KataGo fixes the size when it loads the network, so another size is another
 * worker. A larger board always gets one at once. A smaller one can be answered
 * by the engine already running, only slower, so that is not worth cutting a
 * search short for, nor reloading at every step while a review of 19x19 games
 * alternates with a 9x9 game: the engine shrinks once it is idle and nothing
 * has needed its size for a few seconds.
 */
export class EmbeddedClient {
  private readonly options: EmbeddedConfig;
  private current?: Sized;
  private readonly live = new Set<Sized>();
  private modelName: string | null = null;
  private disposed = false;

  constructor(options: EmbeddedConfig) {
    this.options = options;
  }

  private sized(size: number, group?: Group): Sized {
    const now = performance.now();
    const current = this.current;
    // An engine that lost its GPU is set up for one. Start another for the CPU.
    if (current && current.onGpu !== false && size <= current.size
        && (size === current.size || current.running > 0 || now - current.neededAt < SHRINK_AFTER_MS)) {
      return current;
    }
    const options = { ...this.options, boardSize: size };
    const next: Sized = {
      size, running: 0, neededAt: now,
      client: new KataGoRemoteClient('embedded', { embedded: true, createSocket: () => embeddedSocket(options, (inUse) => {
        // Without one from the start it was set up for the CPU, and is kept.
        if (inUse || next.onGpu) next.onGpu = inUse;
      }) }),
    };
    this.live.add(next);
    this.current = next;
    if (current) {
      // Within a group a newer request replaces the older one, across engines too.
      if (group) current.client.supersede(group);
      this.retire(current);
    }
    return next;
  }

  /** Free an engine that has been replaced, once it has answered what it was asked. */
  private retire(engine: Sized) {
    if (engine === this.current || engine.running > 0) return;
    engine.client.dispose();
    this.live.delete(engine);
  }

  private async run<T>(boards: readonly Board[], group: Group | undefined, ask: (client: KataGoRemoteClient) => Promise<T>): Promise<T> {
    if (this.disposed) throw new KataGoCanceledError();
    const size = Math.max(2, ...boards.map(sideOf));
    const engine = this.sized(size, group);
    engine.running++;
    try {
      return await ask(engine.client);
    } finally {
      engine.running--;
      if (size === engine.size) engine.neededAt = performance.now();
      this.retire(engine);
    }
  }

  init(): Promise<void> {
    if (this.disposed) return Promise.reject(new KataGoCanceledError());
    return (this.current ?? this.sized(19)).client.init();
  }

  analyze(args: Parameters<KataGoRemoteClient['analyze']>[0]) {
    return this.run([args.board], args.analysisGroup ?? 'background', (client) => client.analyze(args));
  }

  analyzeGroup(args: Parameters<KataGoRemoteClient['analyzeGroup']>[0]) {
    return this.run(args.entries.map((e) => e.board), args.analysisGroup ?? 'background', (client) => client.analyzeGroup(args));
  }

  evaluate(args: Parameters<KataGoRemoteClient['evaluate']>[0]) {
    return this.run([args.board], undefined, (client) => client.evaluate(args));
  }

  evaluateBatch(args: Parameters<KataGoRemoteClient['evaluateBatch']>[0]) {
    return this.run(args.positions.map((p) => p.board), undefined, (client) => client.evaluateBatch(args));
  }

  async clearCache(): Promise<void> {
    // An engine that has not started has nothing cached.
    await this.current?.client.clearCache();
  }

  getEngineInfo() {
    const info = this.current?.client.getEngineInfo() ?? { backend: EMBEDDED_BACKEND, modelName: null, backendNote: null };
    // Another size is the same network, which a new worker has yet to name.
    this.modelName = info.modelName ?? this.modelName;
    return {
      ...info,
      backend: this.current?.onGpu ? EMBEDDED_GPU_BACKEND : info.backend,
      backendNote: info.backendNote ?? (this.options.gpu && gpuTrouble !== null ? `KataGo is on the CPU, not the GPU: ${gpuTrouble}` : null),
      modelName: this.modelName,
    };
  }

  dispose() {
    this.disposed = true;
    this.current = undefined;
    for (const { client } of this.live) client.dispose();
    this.live.clear();
  }
}

export function createEmbeddedClient(options: EmbeddedConfig) {
  return new EmbeddedClient(options);
}

let active: { key: string; client: EmbeddedClient } | undefined;
export function getEmbeddedClient(options: EmbeddedConfig) {
  const key = JSON.stringify(options);
  if (active?.key !== key) {
    disposeEmbeddedClient();
    active = { key, client: createEmbeddedClient(options) };
  }
  return active.client;
}

export function disposeEmbeddedClient() {
  active?.client.dispose();
  active = undefined;
}

onEmbeddedEngineChange(() => {
  gpuTrouble = null;
  disposeEmbeddedClient();
});
