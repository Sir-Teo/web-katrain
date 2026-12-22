import { afterEach, describe, expect, it, vi } from 'vitest';
import { embeddedConfig, nativeConfigFile, nativeModule, parseEmbeddedOverrides } from '../src/engine/katago/embeddedConfig';
import { createEmbeddedClient, searchTurnsSideBySide, startNativeWorker } from '../src/engine/katago/embeddedEngine';
import { defaultSettings, normalizeStoredSettings } from '../src/store/settingsPersistence';
import { nativeRecord } from '../src/utils/nativeRecord';
import { persistedEvaluationModelId } from '../src/utils/analysisPersistence';

const settings = { ...defaultSettings, engineSource: 'embedded' as const, embeddedMode: 'reference' as const };
const options = embeddedConfig(settings);

afterEach(() => vi.unstubAllGlobals());

describe('built-in upstream engine', () => {
  it('separates reproducible review from parallel, time-limited search', () => {
    const cfg = nativeConfigFile({ ...options, overrides: 'cpuctExploration = 0.95\nwideRootNoise = 0.5' }, 'analysis');
    for (const entry of ['nnCacheSizePowerOfTwo = -1', 'wideRootNoise = 0', 'numSearchThreads = 1',
      'cpuctExploration = 0.95', 'forDeterministicTesting = true', 'preventCleanupPhase = true']) {
      expect(cfg).toContain(entry+'\n');
    }
    const fast = { ...settings, embeddedMode:'parallel' as const, embeddedCleanup:true, embeddedThreads:4 };
    expect(persistedEvaluationModelId(settings)).not.toBe(persistedEvaluationModelId(fast));
    expect(nativeConfigFile(embeddedConfig(fast),'analysis')).toContain('preventCleanupPhase = false');
    expect(nativeConfigFile(embeddedConfig(fast),'gtp')).toContain('numSearchThreads = 4');
    expect(nativeConfigFile(embeddedConfig(fast),'gtp')).not.toContain('forDeterministicTesting');
  });

  it('searches a game’s positions side by side, and a single one with every thread', () => {
    const fast = embeddedConfig({ ...settings, embeddedMode: 'parallel', embeddedThreads: 4 });
    expect(nativeConfigFile(fast, 'analysis')).toContain('numAnalysisThreads = 4\n');
    expect(nativeConfigFile(options, 'analysis')).toContain('numAnalysisThreads = 1\n');
    const query = (analyzeTurns: number[]) => JSON.stringify({ id: 'g', analyzeTurns, overrideSettings: { maxTime: 0.3, wideRootNoise: 0 } });
    expect(JSON.parse(searchTurnsSideBySide(query([1, 2, 3, 4, 5, 6, 7, 8]), 4)).overrideSettings)
      .toEqual({ maxTime: 1.2, wideRootNoise: 0, numSearchThreads: 1 });
    expect(JSON.parse(searchTurnsSideBySide(query([1, 2]), 4)).overrideSettings.maxTime).toBe(0.6);
    expect(searchTurnsSideBySide(query([1]), 4)).toBe(query([1]));
    expect(searchTurnsSideBySide(query([1, 2]), 1)).toBe(query([1, 2]));
    expect(searchTurnsSideBySide('{"id":"x"}', 4)).toBe('{"id":"x"}');
  });

  it('filters executable, file, internal and malformed configuration in stored preferences', () => {
    for (const raw of ['@include = 1','logDir = 123','numThreads=4096','avoidMYTDaggerHackPla=B',
      'antiMirror=1\nantiMirror=0','maxVisits=2','cpuctExploration=1,logToStderr=true','cpuctExploration=1\rlogDir=1']) {
      expect(() => parseEmbeddedOverrides(raw)).toThrow();
      expect(normalizeStoredSettings({embeddedOverrides:raw})?.embeddedOverrides).toBeUndefined();
    }
    expect(parseEmbeddedOverrides('visitCapContemptPla = W # select side\nantiMirror=true')).toEqual({
      visitCapContemptPla:'W', antiMirror:'true',
    });
  });

  it('runs fused multiply-adds only where the browser has them and the search need not be reproducible', () => {
    const validate = vi.spyOn(WebAssembly, 'validate').mockReturnValue(true);
    try {
      expect(nativeModule('parallel')).toBe('katago-relaxed.wasm');
      expect(nativeModule('reference')).toBe('katago.wasm');
      validate.mockReturnValue(false);
      expect(nativeModule('parallel')).toBe('katago.wasm');
    } finally { validate.mockRestore(); }
  });

  it('sizes the network for the board, and picks threads when the setting is automatic', () => {
    const sized = { ...options, boardSize: 9 };
    expect(nativeConfigFile(sized,'analysis')).toContain('maxBoardSizeForNNBuffer = 9\n');
    expect(nativeConfigFile(sized,'gtp')).toContain('defaultBoardSize = 9\n');
    expect(nativeConfigFile(options,'analysis')).not.toContain('NNBuffer');
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
    expect(embeddedConfig({ ...settings, embeddedThreads: 0 }).threads).toBe(6);
    expect(embeddedConfig({ ...settings, embeddedThreads: 3 }).threads).toBe(3);
    expect(normalizeStoredSettings({ embeddedThreads: 0 })?.embeddedThreads).toBe(0);
  });

  describe('across board sizes', () => {
    type Query = { id: string; action?: string; moves?: unknown; terminateId?: string };
    class FakeEngine {
      static all: FakeEngine[] = [];
      onmessage?: (e: {data:{line:string}|{exited:true}}) => void;
      size?: number;
      terminated = false;
      queries: Query[] = [];
      constructor() { FakeEngine.all.push(this); }
      terminate() { this.terminated = true; }
      reply(r: object) { this.onmessage?.({data:{line:JSON.stringify(r)}}); }
      postMessage(raw: unknown) {
        if (raw === null) { this.onmessage?.({data:{exited:true}}); return; }
        if (typeof raw !== 'string') { this.size = (raw as {options:{boardSize?:number}}).options.boardSize; return; }
        const q = JSON.parse(raw) as Query;
        if (q.action === 'query_models') queueMicrotask(() => this.reply({id:q.id, models:[{internalName:'b6'}]}));
        else if (q.action) queueMicrotask(() => this.reply({id:q.id}));
        else this.queries.push(q);
      }
      answer() {
        const q = this.queries.shift()!;
        this.reply({ id:q.id, turnNumber:0, moveInfos:[], rootInfo:{ winrate:0.5, scoreLead:0, scoreSelfplay:0, scoreStdev:1, visits:1, currentPlayer:'B' } });
      }
    }
    const at = (size: number) => nativeRecord(`(;SZ[${size}])`,'japanese').at(0);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const start = () => {
      FakeEngine.all = [];
      vi.stubGlobal('crossOriginIsolated', true);
      vi.stubGlobal('Worker', FakeEngine);
      return createEmbeddedClient(options);
    };
    const finish = async (client: ReturnType<typeof createEmbeddedClient>, size: number) => {
      const before = FakeEngine.all.length;
      const result = client.analyze({ ...at(size), analysisGroup: 'interactive' });
      await settle();
      const used = FakeEngine.all.find((e) => e.queries.length)!;
      used.answer();
      await result;
      return { used, started: FakeEngine.all.length - before };
    };

    it('starts one engine at the size in play and keeps it for that size', async () => {
      const client = start();
      expect((await finish(client, 9)).used.size).toBe(9);
      expect((await finish(client, 9)).started).toBe(0);
      const larger = await finish(client, 19);
      expect(larger.used.size).toBe(19);
      expect(FakeEngine.all[0]!.terminated).toBe(true);
      client.dispose();
      expect(FakeEngine.all.every((e) => e.terminated)).toBe(true);
    });

    it('answers a smaller board from the engine it has until that has been idle, then shrinks', async () => {
      const client = start();
      const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
      try {
        await finish(client, 19);
        now.mockReturnValue(3000);
        // Alternating sizes reload nothing.
        expect((await finish(client, 9)).used.size).toBe(19);
        expect((await finish(client, 19)).started).toBe(0);
        now.mockReturnValue(7000);
        expect((await finish(client, 9)).used.size).toBe(19);
        now.mockReturnValue(9000);
        expect((await finish(client, 9)).used.size).toBe(9);
        expect(FakeEngine.all.map((e) => e.terminated)).toEqual([true, false]);
      } finally { now.mockRestore(); client.dispose(); }
    });

    it('lets the other group finish on the engine a larger board replaces', async () => {
      const client = start();
      let review: unknown;
      const reviewing = client.analyze({ ...at(9), analysisGroup: 'background' }).then((r) => { review = r; });
      await settle();
      const live = client.analyze({ ...at(9), analysisGroup: 'interactive' });
      const canceled = expect(live).rejects.toMatchObject({ canceled: true });
      await settle();
      const small = FakeEngine.all[0]!;
      const next = client.analyze({ ...at(13), analysisGroup: 'interactive' });
      await canceled;
      await settle();
      expect(small.terminated).toBe(false);
      small.answer();
      await reviewing;
      expect(review).toBeTruthy();
      expect(small.terminated).toBe(true);
      FakeEngine.all[1]!.answer();
      await next;
      client.dispose();
    });

    it('stops everything on dispose', async () => {
      const client = start();
      const pending = client.analyze(at(9));
      const canceled = expect(pending).rejects.toMatchObject({ canceled: true });
      await settle();
      client.dispose();
      await canceled;
      await expect(client.analyze(at(9))).rejects.toMatchObject({ canceled: true });
      expect(FakeEngine.all).toHaveLength(1);
    });
  });

  it('stops a model load promptly when the engine changes', async () => {
    const terminate = vi.fn();
    vi.stubGlobal('crossOriginIsolated',true);
    vi.stubGlobal('Worker',class {
      onmessage?: (e: {data:{exited:true}}) => void;
      terminate = terminate;
      postMessage(raw: unknown) { if (raw === null) this.onmessage?.({data:{exited:true}}); }
    });
    const client = createEmbeddedClient(options);
    const connecting = client.init();
    client.dispose();
    await expect(connecting).rejects.toMatchObject({canceled:true});
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  describe('ending an engine', () => {
    const started = () => {
      const worker = { onmessage: undefined as ((e: {data:unknown}) => void) | undefined, terminate: vi.fn(), postMessage: vi.fn() };
      vi.stubGlobal('crossOriginIsolated',true);
      vi.stubGlobal('Worker',function () { return worker; });
      const receive = vi.fn(), fail = vi.fn();
      const engine = startNativeWorker('analysis',options,receive,fail);
      vi.useFakeTimers();
      engine.terminate();
      return { engine, worker, receive, fail };
    };
    afterEach(() => { vi.useRealTimers(); });

    it('lets KataGo end its threads before the worker goes', () => {
      const { engine, worker, receive, fail } = started();
      expect(worker.postMessage).toHaveBeenLastCalledWith(null);
      expect(worker.terminate).not.toHaveBeenCalled();
      // What it was still saying is no longer wanted.
      worker.onmessage!({data:{line:'{}'}});
      expect(worker.terminate).not.toHaveBeenCalled();
      worker.onmessage!({data:{exited:true}});
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      engine.terminate();
      vi.runAllTimers();
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      expect(receive).not.toHaveBeenCalled();
      expect(fail).not.toHaveBeenCalled();
    });

    it('does not wait for one that never answers, or breaks', () => {
      const silent = started();
      vi.advanceTimersByTime(3000);
      expect(silent.worker.terminate).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
      const broken = started();
      broken.worker.onmessage!({data:{error:'KataGo aborted'}});
      expect(broken.worker.terminate).toHaveBeenCalledTimes(1);
      expect(broken.fail).not.toHaveBeenCalled();
    });
  });

  it('sends a complete game and visit limit, and rejects a broken replay', async () => {
    vi.stubGlobal('crossOriginIsolated',true);
    const requests: Record<string, unknown>[] = [];
    vi.stubGlobal('Worker',class {
      onmessage?: (e: {data:{line:string}}) => void;
      terminate() {}
      postMessage(raw: unknown) {
        if (typeof raw !== 'string') return;
        const q = JSON.parse(raw);
        const reply = (r: object) => queueMicrotask(() => this.onmessage?.({data:{line:JSON.stringify({id:q.id,...r})}}));
        if (q.action === 'query_models') reply({models:[{internalName:'b6'}]});
        else if (q.action === 'query_version') reply({version:'test'});
        else if (q.moves) {
          requests.push(q);
          reply({error:'history refused',field:'moves'});
        }
      }
    });
    const client = createEmbeddedClient(options);
    const game = nativeRecord('(;SZ[9]AB[cc];W[gg];B[fg])','japanese');
    try {
      await expect(client.analyze({...game.at(2), visits:128, maxTimeMs:10, wideRootNoise:0.6}))
        .rejects.toThrow('history refused');
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({maxVisits:128, initialStones:[['B','C7']],moves:[['W','G3'],['B','F3']],
        overrideSettings:{wideRootNoise:0,rootNumSymmetriesToSample:1}});
      expect(requests[0]!.overrideSettings).not.toHaveProperty('maxTime');
    } finally { client.dispose(); }
  });
});
