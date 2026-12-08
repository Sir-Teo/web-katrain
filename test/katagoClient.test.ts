import { afterEach, describe, expect, it, vi } from 'vitest';
import { getKataGoEngineClient, resetKataGoEngineClientForTests } from '../src/engine/katago/client';
import { AnalysisQueue, AnalysisQueueSignal } from '../src/utils/analysisQueue';
import { situationalKey } from '../src/utils/superko';
import { tripleKoFixture } from './helpers/superkoFixture';

const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');

type FakeWorkerInstance = {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { error?: unknown; message?: string }) => void) | null;
  onmessageerror: ((event: unknown) => void) | null;
  postMessage: (data: unknown) => void;
  terminate: () => void;
};

const createdFakeWorkers: FakeWorkerInstance[] = [];

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { error?: unknown; message?: string }) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor() {
    createdFakeWorkers.push(this);
  }
}

function installFakeWorker() {
  createdFakeWorkers.length = 0;
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    value: FakeWorker,
  });
}

function flushMicrotasks() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function restoreWorker() {
  resetKataGoEngineClientForTests();
  if (originalWorker) {
    Object.defineProperty(globalThis, 'Worker', originalWorker);
  } else {
    Reflect.deleteProperty(globalThis, 'Worker');
  }
}

const analyzeArgs = (): Parameters<ReturnType<typeof getKataGoEngineClient>['analyze']>[0] => ({
  modelUrl: '/models/katago-small.bin.gz', board: [[null]], currentPlayer: 'black', moveHistory: [], komi: 6.5,
});

describe('KataGo engine client', () => {
  afterEach(() => {
    restoreWorker();
  });

  it('preserves search history beyond the five neural feature moves', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const moveHistory = Array.from({ length: 80 }, (_, i) => ({
      x: i % 2 === 0 ? (i / 2) % 9 : -1,
      y: i % 2 === 0 ? Math.floor(i / 18) : -1,
      player: i % 2 === 0 ? 'black' as const : 'white' as const,
    }));
    const pending = client.analyze({ ...analyzeArgs(), moveHistory });
    // The worker needs the true turn number and at least seven recent moves
    // for repeated-pass pruning; a neural input's five-move cap is insufficient.
    const sent = vi.mocked(worker.postMessage).mock.calls[0]![0];
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: 1, ok: true, analysis: { rootVisits: 8, moves: [] } } });
    await pending;
    expect(sent).toMatchObject({ type: 'katago:analyze', moveHistory });
  });

  it('reports a clear error when browser workers are unavailable', () => {
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      get() {
        throw new Error('worker blocked');
      },
    });

    expect(() => getKataGoEngineClient()).toThrow(/Browser Worker API is unavailable/);
  });

  it('keeps full repetition history for search, single eval and each batch position', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const {history, moves} = tripleKoFixture();
    const repetitionHistory = history.map(p => situationalKey(p.board, p.playerToMove));
    const args = {...analyzeArgs(), board:history.at(-1)!.board, currentPlayer:history.at(-1)!.playerToMove,
      moveHistory:[...moves, {x:-1,y:-1,player:'white' as const}], repetitionHistory};
    const search = client.analyze(args);
    const single = client.evaluate(args);
    const batch = client.evaluateBatch({modelUrl:args.modelUrl, positions:[args, {...args, repetitionHistory:repetitionHistory.slice(1)}]});
    const sent = vi.mocked(worker.postMessage).mock.calls.map(call => call[0]);
    expect(sent[0]).toMatchObject({repetitionHistory, moveHistory:args.moveHistory});
    expect(sent[1]).toMatchObject({repetitionHistory, moveHistory:args.moveHistory.slice(-5)});
    expect(sent[2]).toMatchObject({positions:[{repetitionHistory}, {repetitionHistory:repetitionHistory.slice(1)}]});
    worker.onmessage?.({data:{type:'katago:analyze_result', id:1, ok:true, analysis:{rootVisits:8, moves:[]}}});
    worker.onmessage?.({data:{type:'katago:eval_result', id:2, ok:true, eval:{rootWinRate:0.5, rootScoreLead:0}}});
    worker.onmessage?.({data:{type:'katago:eval_batch_result', id:3, ok:true, evals:[]}});
    await Promise.all([search, single, batch]);
  });

  it('does not send an already-canceled analysis to the worker', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const signal = new AnalysisQueueSignal();
    signal.abort('Stopped');
    await expect(client.analyze({ ...analyzeArgs(), signal })).rejects.toMatchObject({ canceled: true });
    expect(createdFakeWorkers[0]!.postMessage).not.toHaveBeenCalled();
  });

  it('cancels one request promptly and ignores its late progress and result', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const signal = new AnalysisQueueSignal();
    const onProgress = vi.fn();
    const first = client.analyze({ ...analyzeArgs(), analysisGroup: 'interactive', signal, onProgress });
    signal.abort('Stopped');
    await expect(first).rejects.toMatchObject({ canceled: true });
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'katago:cancel', id: 1, analysisGroup: 'interactive' });

    const second = client.analyze(analyzeArgs());
    const analysis = { rootVisits: 16, moves: [] };
    worker.onmessage?.({ data: { type: 'katago:analyze_update', id: 1, ok: true, analysis } });
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: 1, ok: true, analysis } });
    expect(onProgress).not.toHaveBeenCalled();
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: 2, ok: true, analysis } });
    await expect(second).resolves.toEqual(analysis);
  });

  it('sends a search group as one request and answers each position under its own id', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const pending = client.analyzeGroup!({ entries: [{ ...analyzeArgs(), positionId: 'a' }, { ...analyzeArgs(), positionId: 'b' }] });
    const sent = vi.mocked(worker.postMessage).mock.calls[0]![0] as { type: string; id: number; entries: { id: number; positionId: string }[] };
    expect(sent).toMatchObject({ type: 'katago:analyze_group', analysisGroup: 'background' });
    expect(sent.entries.map((entry) => entry.positionId)).toEqual(['a', 'b']);
    const [a, b] = sent.entries.map((entry) => entry.id);
    // Answered out of order, each under its own id.
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: b, ok: true, analysis: { rootVisits: 2, moves: [] } } });
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: a, ok: true, analysis: { rootVisits: 1, moves: [] } } });
    expect((await pending).map((analysis) => analysis.rootVisits)).toEqual([1, 2]);
  });

  it('cancels every position of a group with one message naming the group', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const signal = new AnalysisQueueSignal();
    const pending = client.analyzeGroup!({ signal, entries: [analyzeArgs(), analyzeArgs()] });
    const sent = vi.mocked(worker.postMessage).mock.calls[0]![0] as { id: number; entries: { id: number }[] };
    signal.abort('Stopped');
    await expect(pending).rejects.toMatchObject({ canceled: true });
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'katago:cancel', id: sent.id, analysisGroup: 'background' });

    // A late answer for the canceled group is ignored; the next request is not confused by it.
    const next = client.analyze(analyzeArgs());
    const nextId = (vi.mocked(worker.postMessage).mock.calls.at(-1)![0] as { id: number }).id;
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: sent.entries[0]!.id, ok: true, analysis: { rootVisits: 9, moves: [] } } });
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: nextId, ok: true, analysis: { rootVisits: 3, moves: [] } } });
    await expect(next).resolves.toMatchObject({ rootVisits: 3 });
  });

  it('releases a stopped queue job without waiting for a worker acknowledgment', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const queue = new AnalysisQueue();
    const run = (ctx: { signal: AnalysisQueueSignal }) => client.analyze({ ...analyzeArgs(), signal: ctx.signal });
    const first = queue.enqueue({ group: 'study', priority: 1, run });
    const second = queue.enqueue({ group: 'next', priority: 1, run });
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    queue.cancelGroup('study');
    await expect(first).rejects.toMatchObject({ canceled: true });
    await flushMicrotasks();
    expect(worker.postMessage).toHaveBeenNthCalledWith(2, { type: 'katago:cancel', id: 1, analysisGroup: 'background' });
    expect(worker.postMessage).toHaveBeenNthCalledWith(3, expect.objectContaining({ type: 'katago:analyze', id: 2 }));
    worker.onmessage?.({ data: { type: 'katago:analyze_result', id: 2, ok: false, canceled: true } });
    await expect(second).rejects.toMatchObject({ canceled: true });
  });

  it.each(['result', 'error', 'crash', 'dispose'] as const)('removes the abort listener after %s', async (ending) => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const unsubscribe = vi.fn();
    const signal = { aborted: false, addAbortListener: vi.fn(() => unsubscribe) };
    const pending = client.analyze({ ...analyzeArgs(), signal });
    const outcome = pending.catch(() => undefined);
    if (ending === 'result') {
      worker.onmessage?.({ data: { type: 'katago:analyze_result', id: 1, ok: true, analysis: { rootVisits: 16, moves: [] } } });
    } else if (ending === 'error') {
      worker.onmessage?.({ data: { type: 'katago:analyze_result', id: 1, ok: false, error: 'Search failed' } });
    } else if (ending === 'crash') {
      worker.onerror?.({ message: 'Worker died' });
    } else {
      client.dispose();
    }
    await outcome;
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('settles cancellation even if posting its control message fails', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;
    const signal = new AnalysisQueueSignal();
    const pending = client.analyze({ ...analyzeArgs(), signal });
    vi.mocked(worker.postMessage).mockImplementationOnce(() => { throw new Error('Worker unavailable'); });
    expect(() => signal.abort('Stopped')).not.toThrow();
    await expect(pending).rejects.toThrow('Worker unavailable');
  });

  it('does not wedge init state when worker postMessage fails', async () => {
    class BlockedMessageWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage = vi.fn(() => {
        throw new Error('postMessage blocked');
      });
      terminate = vi.fn();
    }

    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: BlockedMessageWorker,
    });

    const client = getKataGoEngineClient();
    await expect(client.init('/models/katago-small.bin.gz')).rejects.toThrow(
      /KataGo worker message failed: postMessage blocked/
    );
    await expect(client.init('/models/katago-small.bin.gz')).rejects.toThrow(
      /KataGo worker message failed: postMessage blocked/
    );
  });

  it('rejects in-flight requests when the worker crashes instead of hanging forever', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();

    const first = client.analyze({
      modelUrl: '/models/katago-small.bin.gz',
      board: [[null]],
      currentPlayer: 'black',
      moveHistory: [],
      komi: 6.5,
    });
    const second = client.evaluate({
      modelUrl: '/models/katago-small.bin.gz',
      board: [[null]],
      currentPlayer: 'black',
      moveHistory: [],
      komi: 6.5,
    });
    await flushMicrotasks();
    expect(createdFakeWorkers).toHaveLength(1);

    createdFakeWorkers[0]!.onerror?.({ message: 'script load failed' });

    await expect(first).rejects.toThrow(/KataGo worker crashed: script load failed/);
    await expect(second).rejects.toThrow(/KataGo worker crashed: script load failed/);
  });

  it('replaces a crashed worker on the next request instead of failing until reload', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();

    const inFlight = client.analyze(analyzeArgs());
    await flushMicrotasks();
    createdFakeWorkers[0]!.onerror?.({ message: 'gone' });
    await expect(inFlight).rejects.toThrow(/KataGo worker crashed: gone/);
    // A dead worker never posts again, so waiting for it to recover meant
    // analysis stayed broken until the page was reloaded.
    expect(createdFakeWorkers[0]!.terminate).toHaveBeenCalledOnce();

    const afterCrash = client.analyze(analyzeArgs());
    await flushMicrotasks();
    expect(createdFakeWorkers).toHaveLength(2);
    expect(createdFakeWorkers[1]!.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'katago:analyze' }));
    // Late messages from the replaced worker are ignored.
    createdFakeWorkers[0]!.onmessage?.({ data: { type: 'katago:analyze_result', id: 2, ok: true, analysis: { rootVisits: 1, moves: [] } } });
    createdFakeWorkers[1]!.onmessage?.({ data: { type: 'katago:analyze_result', id: 2, ok: true, analysis: { rootVisits: 9, moves: [] } } });
    await expect(afterCrash).resolves.toMatchObject({ rootVisits: 9 });
  });

  it('treats a lost GPU device as fatal and starts a fresh worker', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const inFlight = client.analyze(analyzeArgs());
    await flushMicrotasks();
    createdFakeWorkers[0]!.onmessage?.({ data: { type: 'katago:fatal', message: 'WebGPU device lost' } });
    await expect(inFlight).rejects.toThrow(/WebGPU device lost/);
    void client.analyze(analyzeArgs()).catch(() => undefined);
    await flushMicrotasks();
    expect(createdFakeWorkers).toHaveLength(2);
  });

  it('stops restarting a worker that keeps crashing, and reports the crash', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    for (let i = 0; i < 3; i++) {
      const pending = client.analyze(analyzeArgs());
      await flushMicrotasks();
      createdFakeWorkers[i]!.onerror?.({ message: `crash ${i}` });
      await expect(pending).rejects.toThrow(new RegExp(`crash ${i}`));
    }
    // The first worker plus two replacements; a third replacement is refused.
    expect(createdFakeWorkers).toHaveLength(3);
    await expect(client.analyze(analyzeArgs())).rejects.toThrow(/crash 2/);
    await expect(client.init('/models/katago-small.bin.gz')).rejects.toThrow(/crash 2/);
    expect(createdFakeWorkers).toHaveLength(3);
  });

  it('tries again once the crash window has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      installFakeWorker();
      const client = getKataGoEngineClient();
      for (let i = 0; i < 3; i++) {
        const pending = client.analyze(analyzeArgs());
        createdFakeWorkers[i]!.onerror?.({ message: `crash ${i}` });
        await expect(pending).rejects.toThrow();
      }
      await expect(client.analyze(analyzeArgs())).rejects.toThrow(/crash 2/);
      vi.setSystemTime(Date.now() + 61_000);
      void client.analyze(analyzeArgs()).catch(() => undefined);
      expect(createdFakeWorkers).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects pending requests when disposed', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();

    const pending = client.analyze({
      modelUrl: '/models/katago-small.bin.gz',
      board: [[null]],
      currentPlayer: 'black',
      moveHistory: [],
      komi: 6.5,
    });
    await flushMicrotasks();

    client.dispose();

    await expect(pending).rejects.toThrow(/KataGo engine client was disposed/);
    expect(createdFakeWorkers[0]!.terminate).toHaveBeenCalled();
  });

  it('shares a single in-flight init across concurrent callers', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;

    const first = client.init('/models/katago-small.bin.gz');
    const second = client.init('/models/katago-small.bin.gz');
    expect(worker.postMessage).toHaveBeenCalledTimes(1);

    worker.onmessage?.({
      data: { type: 'katago:init_result', ok: true, backend: 'wasm', modelName: 'katago-small' },
    });

    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();

    // Once settled, a fresh init posts a new message instead of resolving instantly.
    const third = client.init('/models/katago-small.bin.gz');
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    worker.onmessage?.({
      data: { type: 'katago:init_result', ok: true, backend: 'wasm', modelName: 'katago-small' },
    });
    await expect(third).resolves.toBeUndefined();
  });

  it('still reports init failure to every concurrent caller', async () => {
    installFakeWorker();
    const client = getKataGoEngineClient();
    const worker = createdFakeWorkers[0]!;

    const first = client.init('/models/katago-small.bin.gz');
    const second = client.init('/models/katago-small.bin.gz');

    worker.onmessage?.({ data: { type: 'katago:init_result', ok: false, error: 'model missing' } });

    await expect(first).rejects.toThrow('model missing');
    await expect(second).rejects.toThrow('model missing');
  });
});
