import { GPU_MAX_BATCH, nativeConfigFile, nativeModule, type EmbeddedConfig, type NativeCommand } from './embeddedConfig';
import { readMaybeGzip } from './gunzip';
import { expandHalfModel } from './modelHalf';
import { looksLikeMarkup } from './modelResponse';
import { publicUrl } from '../../utils/publicUrl';
import type { GpuBridgeMessage, GpuBridgeReply } from './gpuBridgeWorker';

interface Module {
  FS: { writeFile(path: string, data: Uint8Array | string, options?: { canOwn: boolean }): void; unlink(path: string): void };
  wasmMemory: WebAssembly.Memory;
  ccall(fn: string, result: null, types: string[], args: string[]): void;
}
type Start = { command: NativeCommand; options: EmbeddedConfig };
let engine: Promise<Module> | undefined;
let launched = false;
let ending = false;
let detail = '';
const exited = () => self.postMessage({ exited: true });
const fail = (e: unknown) => self.postMessage({ error: detail || (e instanceof Error ? e.message : String(e)) });

async function load(url: string, file: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch KataGo weights (HTTP ${response.status}).`);
  const decoded = await readMaybeGzip(response, () => fetch(url));
  if (!decoded.length || looksLikeMarkup(decoded)) throw new Error('Expected a KataGo network file.');
  const prefix = new TextDecoder().decode(decoded.subarray(0, 65536));
  // Most half networks have a float32 first convolution, so the first marker
  // by itself is insufficient. Blob uploads need content-based detection too.
  const half = url.includes('.half.bin') || prefix.includes('@HALF@');
  const data = half ? expandHalfModel(decoded) : decoded;
  return { path: '/' + file + (half || prefix.includes('@BIN@') ? '.bin' : '.txt'), data };
}

async function compile(name: ReturnType<typeof nativeModule>): Promise<WebAssembly.Module> {
  const url = new URL(publicUrl('native/' + name), self.location.origin).href;
  try {
    return await WebAssembly.compileStreaming(fetch(url));
  } catch (error) {
    // A host may serve it without the MIME type streaming insists on.
    const response = await fetch(url);
    if (!response.ok) throw error;
    return WebAssembly.compile(await response.arrayBuffer());
  }
}

/** The module for `mode`, or the one every browser can run: offline, a service
 * worker from before there were two has only that one. */
async function engineModule(mode: EmbeddedConfig['mode']): Promise<WebAssembly.Module> {
  const name = nativeModule(mode);
  return name === 'katago.wasm' ? compile(name) : compile(name).catch(() => compile('katago.wasm'));
}

/** Says whether the GPU evaluates the network, and why not when it was asked to. */
const reportGpu = (gpu: boolean, note: string) => self.postMessage({ gpu, note });

/** A GPU worker with the networks loaded, or null where it cannot be had. */
function startGpu(models: Uint8Array[], boardSize: number): Promise<Worker | null> {
  const worker = new Worker(new URL('./gpuBridgeWorker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve) => {
    const without = (reason: string) => { worker.terminate(); reportGpu(false, reason); resolve(null); };
    worker.onmessage = ({ data }: MessageEvent<GpuBridgeReply>) => {
      if ('ready' in data) { reportGpu(true, 'started'); resolve(worker); } else without(data.unavailable);
    };
    worker.onerror = (e) => without(e.message || 'the GPU worker did not start');
    worker.postMessage({ models, boardSize, maxBatch: GPU_MAX_BATCH } satisfies GpuBridgeMessage);
  });
}

async function start({ command, options }: Start): Promise<Module> {
  const entry = new URL(publicUrl('native/katago.mjs'), self.location.origin).href;
  const [factory, wasm, model, human] = await Promise.all([
    import(/* @vite-ignore */ entry), engineModule(options.mode), load(options.model, 'model'),
    options.human ? load(options.human, 'human') : undefined,
  ]);
  const args = [command, '-config', '/engine.cfg', '-model', model.path];
  if (command === 'analysis') args.push('-quit-without-waiting');
  if (human) args.push('-human-model', human.path);
  const gpu = options.gpu
    ? await startGpu([model.data, ...(human ? [human.data] : [])], options.boardSize ?? 19) : null;
  if (gpu) args.push('-browser-gpu');
  const cfg = nativeConfigFile({ ...options, gpu: !!gpu }, command);
  let released = false;
  launched = true;
  const mod: Module = await factory.default({
    arguments: args,
    instantiateWasm: (imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => {
      WebAssembly.instantiate(wasm, imports).then((instance) => ready(instance, wasm)).catch(fail);
    },
    preRun: [(m: Module) => {
      m.FS.writeFile('/engine.cfg', cfg);
      m.FS.writeFile(model.path, model.data, { canOwn: true });
      model.data = new Uint8Array();
      if (human) {
        m.FS.writeFile(human.path, human.data, { canOwn: true });
        human.data = new Uint8Array();
      }
    }],
    print: (line: string) => {
      // Analysis holds parsed models for its lifetime. GTP can reopen the
      // files when changing board size, so keep those in its virtual FS.
      if (!released && command === 'analysis' && line.startsWith('{')) {
        released = true;
        queueMicrotask(() => {
          mod.FS.unlink(model.path);
          if (human) mod.FS.unlink(human.path);
        });
      }
      self.postMessage({ line });
    },
    // Called for a network thread that wants a batch evaluated (native/gpu.cpp).
    gpuRequest: (request: number) => gpu?.postMessage(request satisfies GpuBridgeMessage),
    printErr: (line: string) => {
      const note = /^BrowserGpu (off|checked):? (.*)/.exec(line);
      if (note) reportGpu(note[1] === 'checked', note[2]!);
      if (/error|exception|unexpected|failed|^KataGo:|could not|invalid/i.test(line)) detail = line.slice(0, 500);
    },
    onAbort: fail,
    onExit: (code: number) => { if (ending) exited(); else fail(`KataGo exited with status ${code}.`); },
  });
  gpu?.postMessage({ memory: mod.wasmMemory } satisfies GpuBridgeMessage);
  // A protocol reply, not WASM instantiation, signals that both networks
  // have actually been loaded and initialization succeeded.
  return mod;
}

/** The first message starts KataGo, a line is its input, and null stops it. */
self.onmessage = ({ data }: MessageEvent<Start | string | null>) => {
  if (data === null) {
    ending = true;
    // There are no threads to end before the network has arrived.
    if (!launched) exited();
    else engine?.then((mod) => mod.ccall('katago_stop', null, [], [])).catch(exited);
    return;
  }
  if (typeof data !== 'string') {
    engine = start(data);
    engine.catch(fail);
    return;
  }
  engine?.then((mod) => mod.ccall('katago_input', null, ['string'], [data])).catch(fail);
};
