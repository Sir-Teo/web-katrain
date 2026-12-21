import { nativeConfigFile, nativeModule, type EmbeddedConfig, type NativeCommand } from './embeddedConfig';
import { isGzip, gunzipBytes } from './gunzip';
import { expandHalfModel } from './modelHalf';
import { looksLikeMarkup } from './modelResponse';
import { publicUrl } from '../../utils/publicUrl';

interface Module {
  FS: { writeFile(path: string, data: Uint8Array | string): void; unlink(path: string): void };
  ccall(fn: string, result: null, types: string[], args: string[]): void;
}
type Start = { command: NativeCommand; options: EmbeddedConfig };
let engine: Promise<Module> | undefined;
let detail = '';
const fail = (e: unknown) => self.postMessage({ error: detail || (e instanceof Error ? e.message : String(e)) });

async function load(url: string, file: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch KataGo weights (HTTP ${response.status}).`);
  const raw = new Uint8Array(await response.arrayBuffer());
  const decoded = isGzip(raw) ? await gunzipBytes(raw) : raw;
  if (!decoded.length || looksLikeMarkup(decoded)) throw new Error('Expected a KataGo network file.');
  const prefix = new TextDecoder().decode(decoded.subarray(0, 65536));
  // Most half networks have a float32 first convolution, so the first marker
  // by itself is insufficient. Blob uploads need content-based detection too.
  const half = url.includes('.half.bin') || prefix.includes('@HALF@');
  const data = half ? expandHalfModel(decoded) : decoded;
  return { path: '/' + file + (half || prefix.includes('@BIN@') ? '.bin' : '.txt'), data };
}

async function start({ command, options }: Start): Promise<Module> {
  const cfg = nativeConfigFile(options, command);
  const entry = new URL(publicUrl('native/katago.mjs'), self.location.origin).href;
  const [factory, model, human] = await Promise.all([
    import(/* @vite-ignore */ entry), load(options.model, 'model'),
    options.human ? load(options.human, 'human') : undefined,
  ]);
  const args = [command, '-config', '/engine.cfg', '-model', model.path];
  if (human) args.push('-human-model', human.path);
  let released = false;
  let mod!: Module;
  const instantiate = (wasm: string): Promise<Module> => factory.default({
    arguments: args,
    locateFile: () => new URL(publicUrl('native/' + wasm), self.location.origin).href,
    preRun: [(m: Module) => {
      m.FS.writeFile('/engine.cfg', cfg);
      m.FS.writeFile(model.path, model.data);
      model.data = new Uint8Array();
      if (human) {
        m.FS.writeFile(human.path, human.data);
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
    printErr: (line: string) => {
      if (/error|exception|unexpected|failed|^KataGo:|could not|invalid/i.test(line)) detail = line.slice(0, 500);
    },
    // Until the module is up, the rejected promise reports it.
    onAbort: (reason: unknown) => { if (mod) fail(reason); },
    onExit: (code: number) => fail(`KataGo exited with status ${code}.`),
  });
  const wasm = nativeModule(options.mode);
  try {
    mod = await instantiate(wasm);
  } catch (error) {
    // Offline, a service worker from before this module existed has only the
    // one every browser can run.
    if (wasm === 'katago.wasm') throw error;
    detail = '';
    mod = await instantiate('katago.wasm');
  }
  // A protocol reply, not WASM instantiation, signals that both networks
  // have actually been loaded and initialization succeeded.
  return mod;
}

self.onmessage = ({ data }: MessageEvent<Start | string>) => {
  if (typeof data !== 'string') {
    engine = start(data);
    engine.catch(fail);
    return;
  }
  engine?.then((mod) => mod.ccall('katago_input', null, ['string'], [data])).catch(fail);
};
