/**
 * TensorFlow.js WASM against ONNX Runtime Web WASM in headless Chrome, at
 * equal thread counts, for the runtime decision (docs/runtime-decision.md).
 *
 * The network the app parses is exported to ONNX in the page
 * (src/engine/katago/onnxExport.ts) and both runtimes run it in a module
 * worker, as the engine does, under cross-origin isolation so both can start
 * their WASM threads. test/helpers/runtimeBench.ts does the timing; the Node
 * version of the same comparison is test/runtimeBench.test.ts.
 *
 *   npm run bench:runtimes
 *   RUNTIME_BENCH_MODELS=public/models/katago-small.bin.gz,/path/to/b18.bin.gz \
 *   RUNTIME_BENCH_THREADS=1,2,4 RUNTIME_BENCH_SIZES=19,9 RUNTIME_BENCH_BATCHES=1,8,16 \
 *   RUNTIME_BENCH_OUT=/tmp/runtimes.json npm run bench:runtimes
 *
 * There is no GPU here, so WebGPU is not compared: SwiftShader would time a
 * CPU pretending to be one.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { chromePath, chromeTarget, connectDevtools, evaluate, freePort, navigate, sleep } from './lib/browser.mjs';

const root = path.resolve(import.meta.dirname, '..');
const list = (value, fallback) => (value || fallback).split(',').map((v) => v.trim()).filter(Boolean);
const models = list(process.env.RUNTIME_BENCH_MODELS, 'public/models/katago-small.bin.gz').map((p) => path.resolve(root, p));
const threadCounts = list(process.env.RUNTIME_BENCH_THREADS, '1,2,4').map(Number);
const sizes = list(process.env.RUNTIME_BENCH_SIZES, '19,9').map(Number);
const batches = list(process.env.RUNTIME_BENCH_BATCHES, '1,8,16').map(Number);
const cases = sizes.flatMap((size) => batches.map((batch) => ({ size, batch })));
const budgetMs = Number(process.env.RUNTIME_BENCH_BUDGET_MS ?? 20000);

for (const model of models) if (!fs.existsSync(model)) throw new Error(`No model at ${model}`);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm', '.gz': 'application/gzip', '.bin': 'application/octet-stream',
};

/** URL prefix -> directory, or for /models/, index -> file. */
function serve(runDir) {
  const mounts = [
    ['/tfjs/', path.join(root, 'node_modules/@tensorflow/tfjs-backend-wasm/dist')],
    ['/ort/', path.join(root, 'node_modules/onnxruntime-web/dist')],
    ['/', runDir],
  ];
  return http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const headers = {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
    };
    let file = null;
    const modelMatch = /^\/models\/(\d+)$/.exec(pathname);
    if (modelMatch) file = models[Number(modelMatch[1])];
    else {
      const [prefix, dir] = mounts.find(([p]) => pathname.startsWith(p));
      file = path.join(dir, pathname.slice(prefix.length) || 'index.html');
      if (!file.startsWith(dir)) file = null;
    }
    if (!file) return response.writeHead(404, headers).end();
    fs.readFile(file, (error, body) => {
      if (error) return response.writeHead(404, headers).end();
      response.writeHead(200, { ...headers, 'Content-Type': CONTENT_TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
    });
  });
}

const PAGE = `<!doctype html><title>Runtime bench</title><script type="module">
window.__bench = { log: [], done: null };
window.runBench = (request) => new Promise((resolve, reject) => {
  const worker = new Worker('/bench.js', { type: 'module' });
  worker.onerror = (e) => reject(new Error(e.message || 'worker error'));
  worker.onmessage = ({ data }) => {
    if (data.type === 'log') window.__bench.log.push(data.line);
    if (data.type === 'error') reject(new Error(data.message));
    if (data.type === 'done') { worker.terminate(); window.__bench.done = data; resolve(data); }
  };
  worker.postMessage(request);
});
</script>`;

async function main() {
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-katrain-runtime-bench-'));
  await build({
    entryPoints: [path.join(root, 'test/helpers/runtimeBenchWorker.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    // ONNX Runtime loads its WASM glue from wasmPaths rather than from inside
    // the bundle, so its threads start from that file, not from this worker.
    conditions: ['onnxruntime-web-use-extern-wasm'],
    outfile: path.join(runDir, 'bench.js'),
    logLevel: 'warning',
  });
  fs.writeFileSync(path.join(runDir, 'index.html'), PAGE);

  const server = serve(runDir);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const debugPort = await freePort();
  const ciFlags = process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
  const chrome = spawn(chromePath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', ...ciFlags,
    `--user-data-dir=${path.join(runDir, 'chrome')}`, `--remote-debugging-port=${debugPort}`, 'about:blank',
  ], { stdio: 'ignore' });

  const allRows = [];
  let cdp;
  try {
    cdp = connectDevtools(await chromeTarget(debugPort));
    await cdp.ready;
    console.log(`Chrome ${await evaluate(cdp, 'navigator.userAgent')}; ${os.cpus().length} CPUs, load ${os.loadavg().map((l) => l.toFixed(2)).join(' ')}`);
    for (const threads of threadCounts) {
      // A fresh page per thread count: both runtimes fix theirs when they start.
      await navigate(cdp, `${origin}/index.html`);
      const request = {
        threads,
        modelUrls: models.map((_, i) => `/models/${i}`),
        cases,
        tfjsWasmPrefix: '/tfjs/',
        ortWasmPrefix: '/ort/',
        budgetMs,
      };
      const done = evaluate(cdp, `window.runBench(${JSON.stringify(request)}).then(() => true)`);
      let printed = 0;
      let finished = false;
      done.then(() => { finished = true; }, () => { finished = true; });
      while (!finished) {
        await sleep(1000);
        const lines = await evaluate(cdp, `window.__bench.log.slice(${printed})`);
        for (const line of lines) console.log(line);
        printed += lines.length;
      }
      await done;
      for (const line of await evaluate(cdp, `window.__bench.log.slice(${printed})`)) console.log(line);
      const result = await evaluate(cdp, 'window.__bench.done');
      if (!result.crossOriginIsolated) throw new Error('The page was not cross-origin isolated; threads would not start');
      allRows.push(...result.rows);
    }
  } finally {
    cdp?.close?.();
    chrome.kill();
    server.close();
    fs.rmSync(runDir, { recursive: true, force: true });
  }
  if (process.env.RUNTIME_BENCH_OUT) fs.writeFileSync(process.env.RUNTIME_BENCH_OUT, `${JSON.stringify(allRows, null, 2)}\n`);
}

await main();
