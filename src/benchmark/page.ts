import { GPU_MAX_BATCH, embeddedAvailable, type EmbeddedConfig } from '../engine/katago/embeddedConfig';
import { MODEL_TIERS } from '../engine/katago/modelTiers';
import { searchOnGpu, searchTurnsSideBySide } from '../engine/katago/embeddedEngine';
import { APP_INFO } from '../utils/appInfo';
import { fetchModelTierManifest } from '../utils/modelTierDownload';
import { publicUrl } from '../utils/publicUrl';
import { detectNativeThreadCount } from '../utils/workerThreads';
import type { GpuBenchmarkMessage, GpuBenchmarkRequest } from './gpuWorker';
import { RESULT_COLUMNS, formatResults, resultsIssueUrl, rowCells, type BenchmarkDevice, type BenchmarkRow } from './results';

/**
 * The device benchmark: which engine is fastest on the machine in front of
 * someone, and does it compute the right thing there. The app's own numbers
 * come from machines without a GPU, so this page is for people who have one.
 * It keeps everything on the page; sharing is the person's own click.
 */

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
/** `?quick` shortens the runs; the automated check uses it. */
const BUDGET_MS = params.has('quick') ? 300 : 3000;
const BATCHES = params.has('quick') ? [1, 4] : [1, 8, 16, 32];
const WITHIN_MS = 240_000;
const rows: BenchmarkRow[] = [];
let stopped = false;

interface Network { name: string; url: string; bytes: number }

/** Each has a checkbox under its id. */
const OPTIONAL_TIERS = MODEL_TIERS.filter((tier) => tier.id === 'strong' || tier.id === 'compact');

async function networks(): Promise<Network[]> {
  const quick = MODEL_TIERS[0]!;
  const list: Network[] = [{ name: quick.label, url: publicUrl(quick.bundledPath!), bytes: quick.approxBytes }];
  const served = (await fetchModelTierManifest())?.tiers ?? [];
  for (const { id, label } of OPTIONAL_TIERS) {
    const entry = served.find((tier) => tier.id === id);
    if (entry) list.push({ name: label, url: publicUrl(entry.path), bytes: entry.bytes });
  }
  return list;
}

async function describeGpu(): Promise<string> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<{ info?: Record<string, unknown> } | null> } }).gpu;
  if (!gpu) return 'no WebGPU in this browser';
  try {
    const info = (await gpu.requestAdapter())?.info;
    if (!info) return 'no WebGPU adapter';
    return [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ') || 'WebGPU, unnamed';
  } catch (error) {
    return `no WebGPU adapter (${error instanceof Error ? error.message : String(error)})`;
  }
}

/** Runs `body` with a worker that is ended afterwards, whatever happened. */
async function withWorker<T>(url: string, body: (worker: Worker, fail: (reason: string) => void) => Promise<T>): Promise<T> {
  const worker = new Worker(new URL(url, location.href), { type: 'module' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        worker.onerror = (e) => reject(new Error(e.message || 'The worker did not start.'));
        timer = setTimeout(() => reject(new Error('It took longer than four minutes.')), WITHIN_MS);
      }),
      new Promise<T>((resolve, reject) => { body(worker, (reason) => reject(new Error(reason))).then(resolve, reject); }),
    ]);
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}

/**
 * Real searches by the app's default engine: 24 positions as "Review game"
 * takes them, then one alone. With `gpu` its network runs on the GPU, which
 * the app offers as an experiment; it is then given more to do, as a review is.
 */
async function measureBuiltIn(network: Network, gpu = false): Promise<void> {
  if (!embeddedAvailable()) throw new Error('This page is not cross-origin isolated, or the browser lacks WebAssembly threads.');
  const threads = detectNativeThreadCount();
  const config: EmbeddedConfig = {
    model: new URL(network.url, location.href).href, mode: 'parallel', cleanup: false, threads, randomize: true, overrides: '', boardSize: 19, ...(gpu ? { gpu } : {}),
  };
  const runtime = gpu ? 'builtin-gpu' : 'builtin-cpu';
  const quick = params.has('quick');
  // The engine holds the GPU's answers to its own network's, and says so.
  let checked = 0;
  await withWorker('./native.js', (worker, fail) => new Promise<void>((resolve) => {
    const startedAt = performance.now();
    let startupMs = 0;
    let phaseAt = 0;
    let left = 0;
    let visits = 0;
    const moves = ['Q16', 'D4', 'Q4', 'D16', 'R10', 'C10', 'K16', 'K4', 'F17', 'O3'].map((move, i) => [i % 2 ? 'W' : 'B', move]);
    const longer = [...moves, ...['C6', 'R6', 'O17', 'F3', 'R14', 'C14', 'K10', 'G10', 'N10', 'K7', 'K13', 'E10', 'P10', 'H4'].map((move, i) => [i % 2 ? 'W' : 'B', move])];
    const search = (id: string, turns: number[], maxVisits: number) => {
      left = turns.length;
      visits = 0;
      phaseAt = performance.now();
      const line = JSON.stringify({
        id, moves: longer, rules: 'japanese', komi: 6.5, boardXSize: 19, boardYSize: 19,
        maxVisits, analyzeTurns: turns, includeOwnership: true, overrideSettings: { maxTime: 20 },
      });
      worker.postMessage(gpu ? searchOnGpu(line) : searchTurnsSideBySide(line, threads));
    };
    worker.onmessage = ({ data }: MessageEvent<{ line?: string; error?: string; gpu?: boolean; note?: string }>) => {
      if (data.error) return fail(data.error);
      if (data.gpu === false) return fail(data.note ?? 'The engine did not use the GPU.');
      if (data.gpu && data.note !== 'started') checked += 1;
      if (!data.line?.startsWith('{')) return;
      const message = JSON.parse(data.line) as { id?: string; error?: string; rootInfo?: { visits: number }; models?: unknown[] };
      if (message.error) return fail(message.error);
      if (message.models) {
        startupMs = performance.now() - startedAt;
        search('game', longer.map((_, i) => i + 1).slice(0, gpu && quick ? 8 : undefined), gpu && !quick ? 25 : 3);
        return;
      }
      if (!message.rootInfo) return;
      visits += message.rootInfo.visits;
      left -= 1;
      if (left > 0) return;
      const outputs = !gpu ? 'reference' : checked > 0 ? 'match' : 'not checked';
      const perSecond = (visits * 1000) / (performance.now() - phaseAt);
      if (message.id === 'game') {
        add({ runtime, network: network.name, batch: gpu ? GPU_MAX_BATCH : threads, perSecond, startupMs, outputs });
        search('one', [longer.length], quick ? 20 : gpu ? 400 : 100);
      } else {
        add({ runtime, network: network.name, batch: 1, perSecond, startupMs, outputs });
        resolve();
      }
    };
    worker.postMessage({ command: 'analysis', options: config });
    worker.postMessage(JSON.stringify({ id: 'init', action: 'query_models' }));
  }));
}

const measureGpu = (runtime: GpuBenchmarkRequest['runtime'], network: Network) =>
  withWorker('./gpu.js', (worker, fail) => new Promise<void>((resolve) => {
    worker.onmessage = ({ data }: MessageEvent<GpuBenchmarkMessage>) => {
      if ('row' in data) add(data.row);
      else if ('error' in data) fail(data.error);
      else resolve();
    };
    const request: GpuBenchmarkRequest = {
      runtime, network: network.name, modelUrl: new URL(network.url, location.href).href,
      tfjsWasmPath: new URL(publicUrl('tfjs/'), location.href).href, batches: BATCHES, budgetMs: BUDGET_MS,
    };
    worker.postMessage(request);
  }));

function add(row: BenchmarkRow): void {
  rows.push(row);
  const tr = document.createElement('tr');
  for (const text of rowCells(row)) tr.append(Object.assign(document.createElement('td'), { textContent: text }));
  element('rows').append(tr);
}

function say(text: string): void {
  element('state').textContent = text;
}

async function run(device: BenchmarkDevice, chosen: Network[]): Promise<void> {
  element<HTMLButtonElement>('start').disabled = true;
  element('results').hidden = false;
  const gpuReason = device.gpu.startsWith('no WebGPU') ? device.gpu : null;
  for (const network of chosen) {
    const steps: Array<[BenchmarkRow['runtime'], () => Promise<void>]> = [['builtin-cpu', () => measureBuiltIn(network)]];
    if (!gpuReason) {
      steps.push(['builtin-gpu', () => measureBuiltIn(network, true)], ['tfjs-webgpu', () => measureGpu('tfjs-webgpu', network)]);
      // The ONNX export writes residual networks only.
      if (network.name !== 'Compact') steps.push(['ort-webgpu', () => measureGpu('ort-webgpu', network)]);
    }
    for (const [runtime, measure] of steps) {
      if (stopped) break;
      say(`Measuring ${network.name}, ${runtime}. Keep this tab in front.`);
      try {
        await measure();
      } catch (error) {
        add({ runtime, network: network.name, batch: 0, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  const text = formatResults(device, rows, APP_INFO.commit);
  element<HTMLTextAreaElement>('text').value = text;
  element<HTMLAnchorElement>('issue').href = resultsIssueUrl(text);
  element('share').hidden = false;
  say(gpuReason ? `Done. Only the CPU was measured: ${gpuReason}.` : 'Done.');
  document.body.dataset.benchmark = 'done';
}

/** Built-in KataGo needs isolation, which the app's service worker supplies on hosts that cannot. */
async function isolate(): Promise<void> {
  if (crossOriginIsolated || !('serviceWorker' in navigator) || params.has('reloaded')) return;
  await navigator.serviceWorker.register(publicUrl('sw.js'));
  await navigator.serviceWorker.ready;
  // Marked in the address, so a browser that stays unisolated reloads once.
  params.set('reloaded', '1');
  location.search = params.toString();
  await new Promise(() => {});
}

async function main(): Promise<void> {
  await isolate().catch(() => undefined);
  const head = document.createElement('tr');
  for (const text of RESULT_COLUMNS) head.append(Object.assign(document.createElement('th'), { textContent: text, scope: 'col' }));
  element('columns').append(head);
  const device: BenchmarkDevice = {
    userAgent: navigator.userAgent,
    cores: navigator.hardwareConcurrency,
    memoryGB: (navigator as { deviceMemory?: number }).deviceMemory,
    isolated: crossOriginIsolated,
    gpu: await describeGpu(),
  };
  element('device').textContent = `GPU: ${device.gpu}. CPU threads: ${device.cores}.`;
  const available = await networks();
  for (const { id, label } of OPTIONAL_TIERS) {
    const network = available.find((n) => n.name === label);
    element<HTMLInputElement>(id).disabled = !network;
    element(`${id}-size`).textContent = network ? `${Math.round(network.bytes / 1e6)} MB download` : 'not on this site';
  }
  element('start').addEventListener('click', () => {
    const unticked = new Set(OPTIONAL_TIERS.filter(({ id }) => !element<HTMLInputElement>(id).checked).map(({ label }) => label));
    void run(device, available.filter((n) => !unticked.has(n.name)));
  });
  element('stop').addEventListener('click', () => { stopped = true; say('Stopping after this measurement.'); });
  element('copy').addEventListener('click', () => {
    const text = element<HTMLTextAreaElement>('text');
    void navigator.clipboard.writeText(text.value).then(() => say('Copied.'), () => text.select());
  });
  element<HTMLButtonElement>('start').disabled = false;
}

void main();
