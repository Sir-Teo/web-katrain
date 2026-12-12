/**
 * Runs the built engine on WebGPU in headless Chrome and checks that its
 * network agrees with the same network on WASM.
 *
 * The worker does the comparison itself before it uses a WebGPU network
 * (src/engine/katago/backendSelfCheck.ts), at the board size and batch the
 * search uses, and falls back to WASM on a mismatch. This drives that path end
 * to end: the check must run at the request's shapes, pass, and leave the
 * engine on WebGPU; a second worker must reuse the stored pass instead of
 * paying for the WASM reference again; a 19x19 board must be checked on its
 * own; and a search on WebGPU must land near one on WASM.
 *
 * Headless Chrome has no GPU here. With --enable-unsafe-webgpu it exposes
 * SwiftShader, a CPU implementation of the GPU API that still compiles and
 * runs every shader tfjs generates -- which is what can go wrong. A machine
 * with no adapter at all skips with a note, unless WEBGPU_REQUIRED=1.
 *
 *   npm run build && npm run test:webgpu
 */
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromePath, chromeTarget, connectDevtools, evaluate, freePort, navigate } from './lib/browser.mjs';

const TIMEOUT_MS = 300_000;
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.gz': 'application/gzip',
};
const PROBE_PAGE = '__webgpu-check.html';

const root = path.resolve(import.meta.dirname, '../dist');
const indexHtml = path.join(root, 'index.html');
assert.ok(fs.existsSync(indexHtml), 'No production build. Run npm run build before test:webgpu.');
const index = fs.readFileSync(indexHtml, 'utf8');
const workerUrl = /<meta name="web-katrain-offline-worker" content="([^"]+)"/.exec(index)?.[1];
assert.ok(workerUrl, 'The build does not name its engine worker');
const base = workerUrl.slice(0, workerUrl.lastIndexOf('/assets/') + 1);

function serveDist() {
  return http.createServer((request, response) => {
    const requested = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (!requested.startsWith(base)) return response.writeHead(404).end();
    const relative = requested.slice(base.length);
    // A blank page on the app's origin, so the module worker and its model and
    // WASM URLs resolve as they do in the app, without the app starting its own.
    if (relative === PROBE_PAGE) return response.writeHead(200, { 'Content-Type': CONTENT_TYPES['.html'] }).end('<!doctype html><title>WebGPU check</title>');
    const file = path.join(root, relative);
    if (!file.startsWith(`${root}${path.sep}`)) return response.writeHead(403).end();
    fs.readFile(file, (error, body) => {
      if (error) return response.writeHead(404).end();
      response.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
    });
  });
}

/** One worker, one request; resolves with every message up to the result. */
const RUN_ENGINE = `async ({ workerUrl, modelUrl, backend, size, moves }) => {
  const worker = new Worker(workerUrl, { type: 'module' });
  const board = Array.from({ length: size }, () => Array(size).fill(null));
  moves.forEach((m, i) => { board[m.y][m.x] = i % 2 ? 'white' : 'black'; });
  const moveHistory = moves.map((m, i) => ({ ...m, player: i % 2 ? 'white' : 'black' }));
  try {
    return await new Promise((resolve, reject) => {
      const seen = { checks: [], notices: [] };
      worker.onerror = (e) => reject(new Error(e.message || 'worker error'));
      worker.onmessage = ({ data }) => {
        if (data.type === 'katago:backend_check') seen.checks.push(data);
        if (data.type === 'katago:notice') seen.notices.push(data.message);
        if (data.type === 'katago:fatal') reject(new Error(data.message));
        if (data.type !== 'katago:analyze_result') return;
        if (!data.ok) return reject(new Error(data.error));
        const best = data.analysis.moves[0];
        resolve({ ...seen, backend: data.backend, best: best ? { x: best.x, y: best.y } : null, winRate: data.analysis.rootWinRate });
      };
      worker.postMessage({
        type: 'katago:analyze', id: 1, modelUrl, backend, board,
        currentPlayer: moves.length % 2 ? 'white' : 'black', moveHistory, komi: 7, rules: 'chinese',
        visits: 64, maxTimeMs: 120000, batchSize: 4, nnRandomize: false, ownershipMode: 'root', reuseTree: false,
      });
    });
  } finally {
    worker.terminate();
  }
}`;

async function main() {
  const server = serveDist();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const runDir = fs.mkdtempSync(path.resolve(import.meta.dirname, '../node_modules/.web-katrain-webgpu-'));
  const debugPort = await freePort();
  const ciFlags = process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
  const chrome = spawn(chromePath, [
    '--headless=new', '--enable-unsafe-webgpu', '--no-first-run', '--no-default-browser-check', ...ciFlags,
    `--user-data-dir=${path.join(runDir, 'chrome')}`, `--remote-debugging-port=${debugPort}`, 'about:blank',
  ], { stdio: 'ignore' });
  let cdp;
  try {
    cdp = connectDevtools(await chromeTarget(debugPort));
    await cdp.ready;
    // http://127.0.0.1 is a secure context, which WebGPU requires.
    const origin = `http://127.0.0.1:${server.address().port}`;
    await navigate(cdp, `${origin}${base}${PROBE_PAGE}`);
    const adapter = await evaluate(cdp, `(async () => {
      const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      return a ? [a.info?.vendor, a.info?.architecture].filter(Boolean).join(' ') || 'unnamed adapter' : null;
    })()`);
    if (!adapter) {
      if (process.env.WEBGPU_REQUIRED === '1') throw new Error('No WebGPU adapter, and WEBGPU_REQUIRED=1');
      console.log('Skipped: this Chrome exposes no WebGPU adapter.');
      return;
    }
    console.log(`WebGPU adapter: ${adapter}`);

    const run = async (args) => {
      const expression = `(${RUN_ENGINE})(${JSON.stringify({ workerUrl, modelUrl: `${base}models/katago-small.bin.gz`, ...args })})`;
      return Promise.race([
        evaluate(cdp, expression),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`No result within ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS).unref()),
      ]);
    };
    // A 9x9 middle game: the board size issue #22 was reported on.
    const position = { size: 9, moves: [[4, 4], [2, 2], [6, 6], [2, 6], [6, 2], [2, 4], [4, 6], [3, 3], [5, 3]].map(([x, y]) => ({ x, y })) };

    const first = await run({ backend: 'webgpu', ...position });
    assert.deepEqual(first.notices, [], `The engine left WebGPU: ${first.notices.join(' / ')}`);
    assert.equal(first.backend, 'webgpu');
    assert.equal(first.checks.length, 1, 'The worker did not compare WebGPU with WASM');
    const [check] = first.checks;
    assert.equal(check.cached, false);
    assert.equal(check.passed, true, `WebGPU failed the self-check: ${check.failure} ${JSON.stringify(check.report)}`);
    // The request's own board and its search's largest batch (RUN_ENGINE sends 4).
    assert.deepEqual([check.size, check.batches, check.reference], [9, [1, 4], 'wasm']);
    const r = check.report;
    console.log(`Self-check passed at 9x9: policy ${r.policy.toExponential(1)}, value ${r.value.toExponential(1)}, ownership ${r.ownership.toExponential(1)}, score ${r.score.toExponential(1)}`);

    const second = await run({ backend: 'webgpu', ...position });
    assert.deepEqual(second.checks.map((c) => [c.passed, c.cached]), [[true, true]], 'A second worker did not reuse the stored pass');
    console.log('A second worker reused the stored pass');

    // The full board runs shader variants 9x9 never reaches, so it is checked
    // on its own.
    const full = await run({ backend: 'webgpu', size: 19, moves: [[3, 3], [15, 15], [15, 3], [3, 15]].map(([x, y]) => ({ x, y })) });
    assert.deepEqual(full.notices, [], `The engine left WebGPU at 19x19: ${full.notices.join(' / ')}`);
    assert.deepEqual(full.checks.map((c) => [c.size, c.passed, c.cached]), [[19, true, false]], 'The 19x19 board was not checked on its own');
    const f = full.checks[0].report;
    console.log(`Self-check passed at 19x19: policy ${f.policy.toExponential(1)}, value ${f.value.toExponential(1)}, ownership ${f.ownership.toExponential(1)}, score ${f.score.toExponential(1)}`);

    const wasm = await run({ backend: 'wasm', ...position });
    assert.equal(wasm.backend, 'wasm');
    assert.deepEqual(wasm.checks, [], 'WASM is not GPU-driven and should not be checked');
    // Not equal: the root averages eight symmetries on WebGPU and four on WASM
    // (rootSymmetrySamplesForBackend), so the searches see slightly different
    // priors. A wrong network is off by far more than that.
    assert.ok(Math.abs(first.winRate - wasm.winRate) < 0.1, `WebGPU and WASM disagree: ${first.winRate} vs ${wasm.winRate}`);
    console.log(`WebGPU and WASM searches: ${JSON.stringify(first.best)} at ${first.winRate.toFixed(3)}, ${JSON.stringify(wasm.best)} at ${wasm.winRate.toFixed(3)}`);
  } finally {
    cdp?.close?.();
    chrome.kill();
    server.close();
    // Chrome's helper processes can still be writing the profile after the
    // browser exits (ENOTEMPTY). A leftover temporary folder is no reason to
    // fail a check, or to hide the error of one that did.
    try {
      fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.warn(`Could not remove ${runDir}: ${error.code ?? error.message}`);
    }
  }
}

await main();
