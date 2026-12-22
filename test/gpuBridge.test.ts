import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMBEDDED_BACKEND, EMBEDDED_GPU_BACKEND, GPU_MAX_BATCH, embeddedConfig, gpuThreadsFor, nativeConfigFile } from '../src/engine/katago/embeddedConfig';
import { createEmbeddedClient, searchOnGpu } from '../src/engine/katago/embeddedEngine';
import { answerGpuRequest, gpuBatchSize, type GpuBatch } from '../src/engine/katago/gpuBridge';
import { nativeRecord } from '../src/utils/nativeRecord';
import { defaultSettings } from '../src/store/settingsPersistence';

const SIZE = 3;
const AREA = SIZE * SIZE;
const CHANNELS = 22;
const ROW = AREA * 2 + 2 + 3 + 6 + AREA;

/** A request in shared memory, as native/gpu.cpp writes one. */
function request(rows: number) {
  const memory = { buffer: new SharedArrayBuffer(1 << 16) };
  let free = 256;
  const alloc = (length: number) => { const at = free; free += length * 4; return at; };
  const lengths = [rows * AREA * CHANNELS, rows * 19, 0, rows * AREA * 2, rows * 2, rows * 3, rows * 6, rows * AREA];
  const at = lengths.map((length) => (length ? alloc(length) : 0));
  const words = new Int32Array(memory.buffer, 64, 15);
  words.set([0, rows, SIZE, SIZE, CHANNELS, 2, 6, ...at]);
  const spatial = new Float32Array(memory.buffer, at[0]!, lengths[0]!).map((_, i) => i);
  new Float32Array(memory.buffer, at[0]!, lengths[0]!).set(spatial);
  return { memory, words, read: (i: number) => Array.from(new Float32Array(memory.buffer, at[i]!, lengths[i]!)) };
}

/** Answers every value with 1000 * row + its place in the row. */
const numbered = async ({ size }: GpuBatch) => Float32Array.from({ length: size * ROW }, (_, i) => 1000 * Math.floor(i / ROW) + (i % ROW));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the built-in engine’s network on the GPU', () => {
  it('puts each output of each position where the search reads it, and wakes the search', async () => {
    const { memory, words, read } = request(3);
    const notify = vi.spyOn(Atomics, 'notify');
    let seen: GpuBatch | undefined;
    const evaluate = (batch: GpuBatch) => { seen = batch; return numbered(batch); };
    expect(await answerGpuRequest(memory, 64, { maxBatch: 16, evaluate: () => evaluate })).toBe(true);
    // Three positions run as four, the last one twice.
    expect(seen).toMatchObject({ rows: 3, size: 4, boardSize: SIZE, meta: null });
    const row = AREA * CHANNELS;
    expect(Array.from(seen!.spatial.subarray(3 * row))).toEqual(Array.from(seen!.spatial.subarray(2 * row, 3 * row)));
    expect(read(3)).toEqual([0, 1, 2].flatMap((r) => Array.from({ length: AREA * 2 }, (_, i) => r * 1000 + i)));
    expect(read(4)).toEqual([18, 19, 1018, 1019, 2018, 2019]);
    expect(read(5).slice(3, 6)).toEqual([1020, 1021, 1022]);
    expect(read(7).slice(0, 2)).toEqual([29, 30]);
    expect(words[0]).toBe(2);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('always finishes a request it took: a failure, a short answer, a hung GPU, a missing network', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const outcomes = [
      () => Promise.reject(new Error('device lost')),
      async () => new Float32Array(5),
      () => new Promise<Float32Array>(() => undefined),
      undefined,
    ];
    for (const evaluate of outcomes) {
      const { memory, words, read } = request(1);
      expect(await answerGpuRequest(memory, 64, { maxBatch: 16, limitMs: 5, evaluate: () => evaluate })).toBe(false);
      expect(words[0]).toBe(3);
      expect(read(5)).toEqual([0, 0, 0]);
    }
  });

  it('leaves alone a request the search gave up on', async () => {
    const { memory, words } = request(1);
    words[0] = 4;
    const evaluate = vi.fn(numbered);
    expect(await answerGpuRequest(memory, 64, { maxBatch: 16, evaluate: () => evaluate })).toBe(false);
    expect(evaluate).not.toHaveBeenCalled();
    expect(words[0]).toBe(4);
  });

  it('runs few batch shapes', () => {
    expect([1, 2, 3, 5, 8, 9, 16].map((rows) => gpuBatchSize(rows, 16))).toEqual([1, 2, 4, 8, 8, 16, 16]);
    expect(gpuBatchSize(11, 12)).toBe(12);
  });

  it('searches with more threads the more visits there are, divided among positions', () => {
    expect([1, 25, 100, 800].map((visits) => gpuThreadsFor(visits))).toEqual([1, 4, 13, 32]);
    expect(gpuThreadsFor(800, 8)).toBe(4);
    expect(gpuThreadsFor(800, 200)).toBe(4);
    const settings = (query: object) => JSON.parse(searchOnGpu(JSON.stringify(query))).overrideSettings;
    expect(settings({ id: 'a', maxVisits: 25, analyzeTurns: [1, 2, 3, 4, 5, 6, 7, 8, 9], overrideSettings: { maxTime: 0.4 } })).toEqual({ maxTime: 3.2, numSearchThreads: 4 });
    expect(settings({ id: 'a', maxVisits: 800 })).toEqual({ numSearchThreads: 32 });
    expect(searchOnGpu('{"id":"a","action":"terminate"}')).toBe('{"id":"a","action":"terminate"}');
  });

  it('is opt-in, and never used for reproducible searches', () => {
    const fast = { ...defaultSettings, embeddedMode: 'parallel' as const, embeddedGpu: true };
    expect(defaultSettings.embeddedGpu).toBe(false);
    expect(embeddedConfig({ ...fast, embeddedGpu: false }).gpu).toBeUndefined();
    expect(embeddedConfig({ ...fast, embeddedMode: 'reference' }).gpu).toBeUndefined();
    const cfg = nativeConfigFile(embeddedConfig(fast), 'analysis');
    for (const line of [`nnMaxBatchSize = ${GPU_MAX_BATCH}`, 'numEigenThreadsPerModel = 1', 'numAnalysisThreads = 8']) expect(cfg).toContain(`${line}\n`);
  });

  it('keeps answering when the GPU is lost, and starts the next search on an engine set up for the CPU', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    type Reply = { line: string } | { gpu: boolean; note: string } | { exited: true };
    class FakeEngine {
      static all: FakeEngine[] = [];
      onmessage?: (e: { data: Reply }) => void;
      gpu?: boolean;
      constructor() { FakeEngine.all.push(this); }
      terminate() {}
      say(data: Reply) { this.onmessage?.({ data }); }
      postMessage(raw: unknown) {
        if (raw === null) return this.say({ exited: true });
        if (typeof raw !== 'string') { this.gpu = (raw as { options: { gpu?: boolean } }).options.gpu; return; }
        const { id, action } = JSON.parse(raw) as { id: string; action?: string };
        queueMicrotask(() => {
          if (action === 'query_models') {
            if (this.gpu) this.say({ gpu: true, note: 'started' });
            this.say({ line: JSON.stringify({ id, models: [{ internalName: 'b6' }] }) });
          } else this.say({ line: JSON.stringify({ id, turnNumber: 0, moveInfos: [], rootInfo: { winrate: 0.5, scoreLead: 0, scoreSelfplay: 0, scoreStdev: 1, visits: 1, currentPlayer: 'B' } }) });
        });
      }
    }
    vi.stubGlobal('crossOriginIsolated', true);
    vi.stubGlobal('Worker', FakeEngine);
    const client = createEmbeddedClient(embeddedConfig({ ...defaultSettings, embeddedMode: 'parallel', embeddedGpu: true }));
    const position = nativeRecord('(;SZ[9])', 'japanese').at(0);
    await client.analyze(position);
    expect(client.getEngineInfo().backend).toBe(EMBEDDED_GPU_BACKEND);
    FakeEngine.all[0]!.say({ gpu: false, note: 'device lost' });
    expect(client.getEngineInfo()).toMatchObject({ backend: EMBEDDED_BACKEND, backendNote: expect.stringContaining('device lost') });
    await client.analyze(position);
    await client.analyze(position);
    expect(FakeEngine.all.map((engine) => engine.gpu)).toEqual([true, undefined]);
    client.dispose();
  });
});
