/**
 * Runs the built C++ engine with its network on WebGPU (native/gpu.cpp) in
 * headless Chrome, and holds the search to the same one on the processor.
 *
 * The engine itself compares the GPU's answers with its own network's, once
 * per batch size, and leaves the GPU on a mismatch; this checks that it did
 * compare, stayed, and reached the same result. As in check-webgpu.mjs the GPU
 * is SwiftShader, which runs every shader but says nothing about speed.
 *
 *   npm run build && npm run test:gpu-bridge
 *
 * On a computer with a GPU, HEADED=1 opens a window and uses it, and
 * MODEL=models/<file> BOARD=19 VISITS=800 compare the two engines' speed.
 */
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromePath, chromeTarget, connectDevtools, evaluate, freePort, navigate } from './lib/browser.mjs';

const root = path.resolve(import.meta.dirname, '../dist');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const workerUrl = /content="([^"]*\/assets\/katago-engine-native-[\w-]+\.js)"/.exec(index)?.[1];
assert.ok(workerUrl, 'Build first with npm run build');
const base = workerUrl.slice(0, workerUrl.lastIndexOf('/assets/') + 1);
const model = process.env.MODEL ?? 'models/katago-small.bin.gz';
const size = Number(process.env.BOARD ?? 9);
const visits = Number(process.env.VISITS ?? 40);
const limitMs = Number(process.env.LIMIT_S ?? 240) * 1000;
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };

const server = http.createServer((request, response) => {
  const relative = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).slice(base.length);
  const headers = (file) => ({
    'Content-Type': types[path.extname(file)] ?? 'application/octet-stream',
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
  });
  if (relative === 'check.html') return response.writeHead(200, headers(relative)).end('<!doctype html><title>GPU bridge check</title>');
  const file = path.join(root, relative);
  if (!file.startsWith(root + path.sep)) return response.writeHead(403).end();
  fs.readFile(file, (error, body) => (error ? response.writeHead(404).end() : response.writeHead(200, headers(file)).end(body)));
});

/** In the page: one engine, a warm-up, one position searched deeply, then several side by side. */
async function run({ workerUrl, modelUrl, gpu, size, visits, limitMs }) {
  if (!crossOriginIsolated) throw new Error('The page is not isolated');
  const worker = new Worker(workerUrl, { type: 'module' });
  const notes = [];
  const waiting = new Map();
  const failed = new Promise((_, reject) => {
    setTimeout(() => reject(new Error(`No answer in ${limitMs / 1000} s; so far ${JSON.stringify(notes)}`)), limitMs);
    worker.onerror = (e) => reject(new Error(e.message || 'worker error'));
    worker.onmessage = ({ data }) => {
      if (data.error) return reject(new Error(data.error));
      if ('gpu' in data) return notes.push([data.gpu, data.note]);
      if (!data.line?.startsWith('{')) return;
      const reply = JSON.parse(data.line);
      if (reply.error) return reject(new Error(reply.error));
      waiting.get(reply.id)?.(reply);
    };
  });
  const letters = 'ABCDEFGHJKLMNOPQRST';
  const far = size - 3;
  const points = [[2, 2], [far, far], [2, far], [far, 2], [4, 2], [2, 4], [far, 4], [4, far]];
  const moves = points.map(([x, y], i) => [i % 2 ? 'W' : 'B', letters[x] + (y + 1)]);
  const query = (id, extra, replies = 1) => {
    const got = [];
    const all = new Promise((resolve) => waiting.set(id, (r) => { got.push(r); if (got.length === replies) resolve(got); }));
    worker.postMessage(JSON.stringify({
      id, moves, rules: 'chinese', komi: 7, boardXSize: size, boardYSize: size, includeOwnership: true, maxVisits: visits,
      overrideSettings: { wideRootNoise: 0 }, ...extra,
    }));
    return Promise.race([all, failed]);
  };
  const timed = async (work) => { const t = performance.now(); const out = await work; return [out, performance.now() - t]; };
  try {
    const started = performance.now();
    worker.postMessage({ command: 'analysis', options: {
      model: modelUrl, mode: 'parallel', cleanup: false, threads: Math.min(8, Math.max(2, navigator.hardwareConcurrency - 2)),
      randomize: false, overrides: '', boardSize: size, ...(gpu ? { gpu: true } : {}),
    } });
    await query('warm', { maxVisits: 40, moves: moves.slice(0, 3) });
    const startupMs = performance.now() - started;
    const [[one], oneMs] = await timed(query('one', {}));
    // One visit is the network's own answer, the same however many threads search.
    const [root] = await query('root', { maxVisits: 1, includePolicy: true, overrideSettings: { wideRootNoise: 0, numSearchThreads: 1 } });
    const turns = moves.map((_, i) => i);
    const [many, manyMs] = await timed(query('many', {
      analyzeTurns: turns, maxVisits: Math.ceil(visits / 8), overrideSettings: { wideRootNoise: 0, numSearchThreads: gpu ? 4 : 1 },
    }, turns.length));
    return {
      notes, startupMs,
      one: { winrate: one.rootInfo.winrate, lead: one.rootInfo.scoreLead, move: one.moveInfos[0].move },
      root: [root.rootInfo.winrate, root.rootInfo.scoreLead / 10, ...root.policy, ...root.ownership],
      visitsPerSecond: (one.rootInfo.visits * 1000) / oneMs,
      sideBySidePerSecond: (many.reduce((sum, r) => sum + r.rootInfo.visits, 0) * 1000) / manyMs,
    };
  } finally {
    worker.terminate();
  }
}

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const profile = fs.mkdtempSync(path.resolve(import.meta.dirname, '../node_modules/.web-katrain-gpu-'));
const port = await freePort();
const chrome = spawn(chromePath, [
  ...(process.env.HEADED === '1' ? [] : ['--headless=new', '--enable-unsafe-webgpu']), '--no-first-run', '--no-default-browser-check',
  ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
  `--user-data-dir=${path.join(profile, 'chrome')}`, `--remote-debugging-port=${port}`, 'about:blank',
], { stdio: 'ignore' });
let cdp;
try {
  cdp = connectDevtools(await chromeTarget(port));
  await cdp.ready;
  await navigate(cdp, `http://127.0.0.1:${server.address().port}${base}check.html`);
  const adapter = await evaluate(cdp, `navigator.gpu?.requestAdapter().then((a) => a ? [a.info?.vendor, a.info?.architecture].join(' ') : null)`);
  if (!adapter) {
    if (process.env.WEBGPU_REQUIRED === '1') throw new Error('No WebGPU adapter, and WEBGPU_REQUIRED=1');
    console.log('Skipped: this Chrome exposes no WebGPU adapter.');
  } else {
    console.log(`WebGPU adapter: ${adapter}; ${model}, ${size}x${size}, ${visits} visits`);
    const engine = async (gpu) => {
      const result = await evaluate(cdp, `(${run})(${JSON.stringify({ workerUrl, modelUrl: base + model, gpu, size, visits, limitMs })})`);
      console.log(`${gpu ? 'GPU' : 'CPU'}: ready in ${(result.startupMs / 1000).toFixed(1)} s, ${result.visitsPerSecond.toFixed(0)} visits/s on one position, `
        + `${result.sideBySidePerSecond.toFixed(0)} on eight; best ${result.one.move}, win rate ${result.one.winrate.toFixed(3)}, lead ${result.one.lead.toFixed(2)}`);
      return result;
    };
    const gpu = await engine(true);
    for (const [, note] of gpu.notes) console.log(`  ${note}`);
    assert.deepEqual(gpu.notes.filter(([inUse]) => !inUse), [], 'The engine left the GPU');
    assert.equal(gpu.notes[0]?.[1], 'started');
    assert.ok(gpu.notes.length > 2, 'The engine did not check the GPU at one row and at more');
    const cpu = await engine(false);
    assert.deepEqual(cpu.notes, []);
    // Two parallel searches never match exactly; a wrong network is far outside this.
    assert.ok(Math.abs(gpu.one.winrate - cpu.one.winrate) < 0.08, 'Win rates differ');
    assert.ok(Math.abs(gpu.one.lead - cpu.one.lead) < 1.5, 'Score leads differ');
    const apart = Math.max(...gpu.root.map((v, i) => Math.abs(v - cpu.root[i])));
    assert.ok(apart < 1e-3, `The network's policy, ownership or values differ by ${apart}`);
    console.log(`The searches agree, and the network's answers to ${apart.toExponential(1)}`);
  }
} finally {
  cdp?.close?.();
  chrome.kill();
  server.close();
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    console.warn(`Could not remove ${profile}: ${error.code ?? error.message}`);
  }
}
