/**
 * Opens the device benchmark page from a build and runs it on the bundled
 * network: every engine must finish, and both WebGPU ones must give the CPU's
 * answers. Without a GPU, Chrome's SwiftShader runs the same shaders on the
 * CPU, so the speeds here mean nothing.
 *
 *   npm run build && npm run test:benchmark
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { preview } from 'vite';
import { chromePath, chromeTarget, connectDevtools, evaluate, freePort, navigate, waitForExpression } from './lib/browser.mjs';

const outDir = path.resolve(process.argv[2] ?? 'dist');
execFileSync(process.execPath, [path.join(import.meta.dirname, 'build-benchmark.mjs'), outDir], { stdio: 'inherit' });
const base = /content="([^"]*\/)assets\/katago-worker-/.exec(fs.readFileSync(path.join(outDir, 'index.html'), 'utf8'))[1];

const server = await preview({ base, build: { outDir }, preview: { host: '127.0.0.1', port: await freePort(), strictPort: true } });
const profile = fs.mkdtempSync(path.resolve('node_modules/.test-benchmark-'));
const port = await freePort();
const chrome = spawn(chromePath, [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--enable-unsafe-webgpu', '--enable-features=Vulkan',
  '--use-webgpu-adapter=swiftshader', ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
  `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, 'about:blank',
], { stdio: 'ignore' });
let cdp;
try {
  cdp = connectDevtools(await chromeTarget(port));
  await cdp.ready;
  await cdp.send('Page.enable');
  await navigate(cdp, `http://127.0.0.1:${server.httpServer.address().port}${base}benchmark/index.html?quick`);
  await waitForExpression(cdp, '!document.getElementById("start").disabled', { label: 'Benchmark page ready', timeoutMs: 20_000 });
  assert.equal(await evaluate(cdp, 'crossOriginIsolated'), true, 'The page is not cross-origin isolated');
  const gpu = !(await evaluate(cdp, 'document.getElementById("device").textContent')).includes('no WebGPU');
  await evaluate(cdp, 'document.getElementById("strong").checked=false,document.getElementById("start").click()');
  await waitForExpression(cdp, 'document.body.dataset.benchmark==="done"', { label: 'Benchmark run', timeoutMs: 240_000 });
  const text = await evaluate(cdp, 'document.getElementById("text").value');
  console.log(text);
  assert.doesNotMatch(text, /failed:/, 'An engine failed');
  assert.equal(text.match(/\| Built-in KataGo, CPU \| Quick \| \d+ \| [\d.]+ \|/g)?.length, 2, 'The built-in engine was not measured twice');
  if (gpu) {
    for (const runtime of ['Built-in KataGo, WebGPU', 'TensorFlow.js, WebGPU', 'ONNX Runtime, WebGPU']) {
      const rows = text.split('\n').filter((line) => line.startsWith(`| ${runtime} |`));
      assert.equal(rows.length, 2, `${runtime} was not measured`);
      for (const row of rows) assert.match(row, /\| match \|$/, `${runtime} disagrees with the CPU`);
    }
  } else {
    assert.notEqual(process.env.WEBGPU_REQUIRED, '1', 'No WebGPU adapter');
    console.log('No WebGPU adapter here: only the CPU was checked.');
  }
  assert.equal(new URL(await evaluate(cdp, 'document.getElementById("issue").href')).hostname, 'github.com');
  console.log('Benchmark page passed.');
} finally {
  cdp?.close();
  chrome.kill();
  await server.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
