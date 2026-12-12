import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  chromePath,
  chromeTarget,
  connectDevtools,
  evaluate,
  freePort,
  navigate,
  setViewport,
  waitForExpression,
} from './lib/browser.mjs';

/**
 * A first visit must leave the board and engine usable without the network.
 * Put the page and service worker offline and disable HTTP caches. Dedicated
 * workers inherit the page's network conditions; an uncached CORS endpoint
 * verifies that inheritance rather than trusting navigator.onLine.
 *
 * Exercise both a first-ever analysis and recovery of an analyzed game. Play a
 * new position offline and require a real worker result. A cached win rate or
 * a shortcut ignored behind the recovery dialog cannot pass this check.
 */
const TIMEOUT_MS = 60_000;
const OFFLINE = { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm', '.gz': 'application/gzip',
  '.svg': 'image/svg+xml', '.png': 'image/png',
};

// Observe metadata only; the real worker runs unchanged and keeps its buffers.
const FIXTURE_SCRIPT = `
  if (!localStorage.getItem('web-katrain:settings:v3')) {
    localStorage.setItem('web-katrain:settings:v3', JSON.stringify({
      engineSource: 'browser', katagoBackend: 'wasm', katagoVisits: 16, katagoMaxTimeMs: 1000,
      soundEnabled: false, timerMainTimeMinutes: 0, timerByoPeriods: 0,
      autoSaveRecovery: true, trainerSaveAnalysis: true, loadSgfFastAnalysis: false,
    }));
  }
  localStorage.setItem('web-katrain:pwa-install-dismissed:v1', 'true');
  window.offlineCheckTrace = { requests: [], results: [], workers: [], errors: [] };
  window.Worker = new Proxy(window.Worker, {
    construct(Type, args) {
      const worker = Reflect.construct(Type, args);
      offlineCheckTrace.workers.push(String(args[0]));
      worker.addEventListener('error', () => offlineCheckTrace.errors.push(String(args[0])));
      const post = worker.postMessage.bind(worker);
      worker.postMessage = (message, ...rest) => {
        if (typeof message === 'string' && message.startsWith('{')) {
          const q = JSON.parse(message);
          if (q.moves) offlineCheckTrace.requests.push({
            id:q.id, stones:q.moves.length, player:q.moves.at(-1)?.[0]==='B'?'white':'black'
          });
        }
        if (message?.type === 'katago:analyze') offlineCheckTrace.requests.push({
          id: message.id, position: message.positionId,
          stones: message.board.flat().filter(Boolean).length, player: message.currentPlayer,
        });
        return post(message, ...rest);
      };
      worker.addEventListener('message', event => {
        const data = event.data;
        if (data?.line?.startsWith('{')) {
          const r=JSON.parse(data.line);
          if (r.rootInfo) offlineCheckTrace.results.push({ id:r.id,ok:true,backend:'embedded',visits:r.rootInfo.visits });
        }
        if (data?.error) offlineCheckTrace.errors.push(data.error);
        if (data?.type === 'katago:analyze_result') offlineCheckTrace.results.push({
          id: data.id, ok: data.ok, canceled: data.canceled, backend: data.backend,
          visits: data.analysis?.rootVisits, error: data.error,
        });
      });
      return worker;
    },
  });
`;

function deploymentBase(index) {
  const entry = /<script\b[^>]*\bsrc="([^"]+)"[^>]*>/.exec(index)?.[1];
  assert.ok(entry, 'The production entry script is missing');
  const pathname = new URL(entry, 'http://localhost').pathname;
  const assets = pathname.lastIndexOf('/assets/');
  assert.ok(assets >= 0, `Unexpected production entry: ${entry}`);
  return decodeURIComponent(pathname.slice(0, assets + 1));
}

/**
 * Match GitHub Pages: no COOP/COEP. The service worker adds them to what it
 * serves, so the offline visit is cross-origin isolated and TFJS asks for the
 * precached threaded WASM build; the first visit, not yet controlled, is not.
 */
function serveDist(root, base) {
  return http.createServer((request, response) => {
    const requested = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (!requested.startsWith(base)) return response.writeHead(404).end();
    const relative = requested.slice(base.length) + (requested.endsWith('/') ? 'index.html' : '');
    const file = path.join(root, relative);
    if (!file.startsWith(`${root}${path.sep}`)) return response.writeHead(403).end();
    fs.readFile(file, (error, body) => {
      if (error) return response.writeHead(404).end();
      response.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
    });
  });
}

async function command(client, method, params = {}, sessionId) {
  const reply = await client.send(method, params, sessionId);
  assert.ok(!reply.error, `${method}: ${JSON.stringify(reply.error)}`);
  return reply.result;
}

const wait = (cdp, expression, label = 'Offline check') =>
  waitForExpression(cdp, expression, { label, timeoutMs: TIMEOUT_MS });

async function click(cdp, expression) {
  const point = await wait(cdp, `(async()=>{
    const e=${expression};if(!e)return false;e.scrollIntoView({block:'nearest'});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if(!e.isConnected)return false;
    const a=e.getBoundingClientRect(),x=a.x+a.width/2,y=a.y+a.height/2;
    return !e.disabled&&a.width&&a.height&&e.contains(document.elementFromPoint(x,y))?{x,y}:false;
  })()`, 'Offline native control');
  for (const type of ['mousePressed', 'mouseReleased']) {
    await command(cdp, 'Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
}

async function analyzePosition(cdp, stones, backend = 'wasm') {
  if (await evaluate(cdp, 'document.querySelector("button.analyze-toggle")?.getAttribute("aria-pressed")!=="true"')) {
    await click(cdp, 'document.querySelector("button.analyze-toggle")');
  }
  const proof = await wait(cdp, `(()=>{
    const t=offlineCheckTrace;
    for(const request of t.requests.filter(r=>r.stones===${stones})){
      const result=t.results.find(r=>r.id===request.id&&r.ok&&!r.canceled&&r.visits>=16);
      if(result)return {request,result};
    }
    return t.errors.length||t.results.some(r=>!r.ok&&!r.canceled)?{error:t}:false;
  })()`, `Fresh analysis of ${stones} stones`);
  assert.ok(!proof.error, JSON.stringify(proof));
  assert.equal(proof.result.backend, backend);
  return proof;
}

async function configureOffline(cdp, devtoolsPort, controlUrl) {
  const version = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`)).json();
  const browser = connectDevtools(version.webSocketDebuggerUrl);
  await browser.ready;
  const pending = new Set(), configured = new Map(), workers = new Map(), errors = [];
  const configure = async (client, sessionId, info) => {
    await command(client, 'Network.enable', {}, sessionId);
    await command(client, 'Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
    // Dedicated workers reject this CDP command. They inherit page emulation;
    // the worker's positive/negative fetch controls below prove the boundary.
    if (info.type !== 'worker') await command(client, 'Network.emulateNetworkConditions', OFFLINE, sessionId);
    // Threaded WASM starts its pthreads as workers of the engine worker, which
    // the page's auto-attach does not reach. Attach them too, so every target
    // is accounted for, but without pausing them: see the listener below.
    if (info.type === 'worker') {
      await command(client, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
    }
    configured.set(info.targetId, info.type);
  };
  const unsubscribe = cdp.on(message => {
    if (message.method !== 'Target.attachedToTarget') return;
    const { sessionId, targetInfo } = message.params;
    // A worker's own worker: a pthread of threaded WASM, from a blob URL, with
    // nothing to fetch. Its debugger session runs on the engine worker's
    // thread, which blocks until its pthreads start, so a Network command sent
    // to it never returns. Like the dedicated worker, it inherits the page's
    // network emulation; the engine worker's fetch control below proves that.
    if (message.sessionId) {
      configured.set(targetInfo.targetId, 'nested-worker');
      return;
    }
    if (targetInfo.type === 'worker') workers.set(targetInfo.targetId, sessionId);
    let job;
    job = (async () => {
      try { await configure(cdp, sessionId, targetInfo); }
      catch (error) { errors.push(String(error)); }
      finally { await command(cdp, 'Runtime.runIfWaitingForDebugger', {}, sessionId); }
    })().catch(error => errors.push(String(error))).finally(() => pending.delete(job));
    pending.add(job);
  });
  const fetchControl = async sessionId => {
    assert.ok(sessionId, 'The dedicated worker debugger session is missing');
    const reply = await command(cdp, 'Runtime.evaluate', {
      expression: `fetch(${JSON.stringify(controlUrl)},{cache:'no-store'}).then(async r=>({ok:r.ok,text:await r.text()}),e=>({ok:false,error:String(e)}))`,
      awaitPromise: true, returnByValue: true,
    }, sessionId);
    assert.ok(!reply.exceptionDetails, JSON.stringify(reply.exceptionDetails));
    return reply.result.value;
  };
  try {
    // Pause newly created workers before execution, including after the reload.
    await command(cdp, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await Promise.all([...pending]);
    const onlineControl = await fetchControl([...workers.values()][0]);
    assert.equal(onlineControl.text, 'network-control', 'The worker cannot reach the online control');
    const targets = (await command(browser, 'Target.getTargets')).targetInfos;
    for (const info of targets) {
      if (!['page', 'service_worker', 'worker'].includes(info.type) || configured.has(info.targetId)) continue;
      const { sessionId } = await command(browser, 'Target.attachToTarget', { targetId: info.targetId, flatten: true });
      await configure(browser, sessionId, info);
    }
    assert.deepEqual(errors, []);
    return {
      async verify() {
        await Promise.all([...pending]);
        assert.deepEqual(errors, []);
        const targets = (await command(browser, 'Target.getTargets')).targetInfos.filter(t => ['page', 'worker', 'service_worker'].includes(t.type));
        assert.deepEqual(targets.filter(t => !configured.has(t.targetId)).map(t => t.type), [], 'A new target was not configured');
        const currentWorker = [...workers.entries()].reverse().find(([id]) => targets.some(t => t.targetId === id));
        const offlineControl = await fetchControl(currentWorker?.[1]);
        assert.equal(offlineControl.ok, false, 'The dedicated worker still reaches the uncached endpoint');
        console.log('Worker network control: reachable online and blocked offline');
        const workerIsolation = await command(cdp, 'Runtime.evaluate', {
          expression: 'self.crossOriginIsolated === true', returnByValue: true,
        }, currentWorker?.[1]);
        assert.equal(workerIsolation.result.value, true, 'The engine worker is not cross-origin isolated offline');
      },
      close() { unsubscribe(); browser.close(); },
    };
  } catch (error) {
    unsubscribe();
    browser.close();
    throw error;
  }
}

async function stopChrome(chrome) {
  if (!chrome || chrome.exitCode !== null) return;
  await new Promise(resolve => {
    const timer = setTimeout(() => { chrome.kill('SIGKILL'); resolve(); }, 2000);
    timer.unref();
    chrome.once('exit', () => { clearTimeout(timer); resolve(); });
    chrome.kill();
  });
}

async function main({ coldStart, embedded = false }) {
  const root = path.resolve(import.meta.dirname, '../dist'), index = path.join(root, 'index.html');
  assert.ok(fs.existsSync(index), 'No production build. Run npm run build before test:offline.');
  const base = deploymentBase(fs.readFileSync(index, 'utf8'));
  const runDir = fs.mkdtempSync(path.resolve(import.meta.dirname, '../node_modules/.web-katrain-offline-'));
  const server = serveDist(root, base);
  let controlRequests = 0;
  // A second origin is outside the app worker's scope and allows CORS. Failure
  // there after a successful online fetch proves an actual network boundary.
  const controlServer = http.createServer((request, response) => {
    if (request.url !== '/network-control') return response.writeHead(404).end();
    controlRequests++;
    response.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }).end('network-control');
  });
  let chrome, cdp, network;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    await new Promise(resolve => controlServer.listen(0, '127.0.0.1', resolve));
    const debugPort = await freePort();
    const ciFlags = process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
    chrome = spawn(chromePath, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', ...ciFlags,
      `--user-data-dir=${path.join(runDir, 'chrome')}`, `--remote-debugging-port=${debugPort}`, 'about:blank',
    ], { stdio: 'ignore' });
    cdp = connectDevtools(await chromeTarget(debugPort));
    await cdp.ready;
    await command(cdp, 'Page.enable');
    await command(cdp, 'Network.enable');
    await command(cdp, 'Network.setCacheDisabled', { cacheDisabled: true });
    await command(cdp, 'Emulation.setFocusEmulationEnabled', { enabled: true });
    await command(cdp, 'Page.addScriptToEvaluateOnNewDocument', { source: FIXTURE_SCRIPT });
    await setViewport(cdp, { width: 1280, height: 900, mobile: false });
    const url = `http://127.0.0.1:${server.address().port}${base}`;
    await navigate(cdp, url);
    await wait(cdp, '!!document.querySelector("[data-board-snapshot=true]")');
    await wait(cdp, 'navigator.serviceWorker.controller?.state==="activated"', 'First-visit service worker');
    // The worker cannot change the headers of a page it did not serve, and the
    // first visit does not reload to fix that.
    assert.equal(await evaluate(cdp, 'crossOriginIsolated'), false, 'A first visit cannot be isolated by its worker');
    await wait(cdp, `(async()=>{
      const urls=performance.getEntriesByType('resource').map(e=>e.name).filter(u=>{
        const pathname=new URL(u).pathname;return pathname.includes('/themes/')||pathname.includes('/katrain/');
      });
      return urls.length>0&&(await Promise.all(urls.map(u=>caches.match(u)))).every(Boolean);
    })()`, 'First-visit board assets');
    console.log(`First visit cached the board at ${base}`);
    const workers = await evaluate(cdp, `(async()=>{
      const urls=[...document.querySelectorAll('meta[name=web-katrain-offline-worker]')].map(e=>new URL(e.content,location.href).href);
      return Promise.all(urls.map(async url=>({url,cached:!!await caches.match(url)})));
    })()`);
    assert.equal(workers.length, 1, 'The build must identify its offline engine worker');
    assert.ok(workers.every(worker => worker.cached), 'The engine worker is missing from the first-visit cache');
    // The worker imports its TensorFlow.js backends and pako on demand.
    const chunks = await evaluate(cdp, `(async()=>{
      const urls=[...document.querySelectorAll('meta[name=web-katrain-offline-engine-chunk]')].map(e=>new URL(e.content,location.href).href);
      return Promise.all(urls.map(async url=>({url,cached:!!await caches.match(url)})));
    })()`);
    assert.ok(chunks.length > 0, 'The build must identify the chunks its engine worker imports');
    const uncached = chunks.filter(chunk => !chunk.cached).map(chunk => chunk.url);
    assert.deepEqual(uncached, [], 'Engine chunks are missing from the first-visit cache');
    if (embedded) {
      const openSettings = async () => {
        for (const type of ['keyDown', 'keyUp']) {
          await command(cdp, 'Input.dispatchKeyEvent', {type,key:'F8',code:'F8',windowsVirtualKeyCode:119});
        }
        await wait(cdp, '!!document.querySelector("#tab-ai")');
        await evaluate(cdp, 'document.querySelector("#tab-ai").click()');
        await wait(cdp, '!!document.querySelector("[data-engine-source-option=embedded]")');
      };
      await openSettings();
      assert.equal(await evaluate(cdp, 'document.querySelector("[data-engine-source-option=embedded]").disabled'), true);
      await click(cdp, 'document.querySelector("[data-engine-reload]")');
      await wait(cdp, 'crossOriginIsolated && !!document.querySelector("[data-board-snapshot]")', 'Opt-in isolation');
      await openSettings();
      await click(cdp, 'document.querySelector("[data-engine-source-option=embedded]")');
      await wait(cdp, `JSON.parse(localStorage.getItem('web-katrain:settings:v3')).engineSource === 'embedded'`);
      console.log('Enabled built-in KataGo on a first visit through Settings');
    }
    if (coldStart) {
      assert.deepEqual(await evaluate(cdp, 'offlineCheckTrace.workers'), [], 'The cold fixture already started a worker');
      assert.deepEqual(await evaluate(cdp, 'offlineCheckTrace.requests'), []);
      // Reach the online canary in a separate, test-owned worker. Starting the
      // real engine here would conceal a missing first-install worker cache.
      await evaluate(cdp, `new Promise(resolve=>{
        const url=URL.createObjectURL(new Blob(['postMessage("ready")'],{type:'text/javascript'}));
        const worker=new Worker(url);window.offlineControlWorker=worker;
        worker.onmessage=()=>{URL.revokeObjectURL(url);resolve(true)};
      })`);
    } else {
      const online = await analyzePosition(cdp, 0);
      console.log(`Online control: ${online.result.visits} WASM visits`);
      await click(cdp, 'document.querySelector("button.analyze-toggle")');
    }
    network = await configureOffline(cdp, debugPort, `http://127.0.0.1:${controlServer.address().port}/network-control`);
    assert.equal(controlRequests, 1);
    // The warm run analysed an empty board online. Analysis is not unsaved
    // work, so the reload offers no recovery: it once did, because analysis
    // marked the game changed, and this check restored that "game".
    await navigate(cdp, url, 15_000, { acceptBeforeUnload: true });
    await wait(cdp, '!!document.querySelector("[data-board-snapshot=true]")');
    await wait(cdp, '!document.querySelector("[role=dialog]")&&!history.state?.webKatrainOverlay');
    assert.equal(await evaluate(cdp, 'crossOriginIsolated'), true, 'The service worker did not isolate the offline page');
    const before = await evaluate(cdp, 'document.querySelector("[data-board-snapshot]").dataset.boardStones');
    const point = await evaluate(cdp, `(()=>{
      const e=document.querySelector('[data-board-snapshot]'),r=e.getBoundingClientRect();
      return {x:r.x+Number(e.dataset.boardOriginX)+3*Number(e.dataset.boardCellSize),y:r.y+Number(e.dataset.boardOriginY)+3*Number(e.dataset.boardCellSize)};
    })()`);
    assert.ok(await evaluate(cdp, `document.querySelector('[data-board-snapshot]').contains(document.elementFromPoint(${point.x},${point.y}))`));
    await command(cdp, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await command(cdp, 'Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
    await wait(cdp, `document.querySelector('[data-board-snapshot]').dataset.boardStones!==${JSON.stringify(before)}`);
    const offline = await analyzePosition(cdp, 1, embedded ? 'embedded' : 'wasm');
    assert.equal(offline.request.player, 'white');
    // Long after the launch's recovery check: still nothing offered.
    assert.equal(await evaluate(cdp, '!!document.querySelector("#auto-save-recovery-title")'), false, 'An analysed, unchanged board was offered for recovery');
    await network.verify();
    assert.equal(controlRequests, 1, 'An offline fetch reached the control server');
    const failed = await evaluate(cdp, `performance.getEntriesByType('resource').filter(e=>e.responseStatus===0).map(e=>new URL(e.name).pathname)`);
    assert.deepEqual(failed, [], `Requests failed offline: ${JSON.stringify(failed)}`);
    console.log(`Offline check passed: ${coldStart ? 'first-ever analysis' : 'reload after online analysis'}, cached board and a fresh ${offline.result.visits}-visit threaded ${offline.result.backend} result for White on an isolated page`);
  } catch (error) {
    if (cdp) console.error('Offline UI:', await evaluate(cdp, `(()=>({
      dialogs:[...document.querySelectorAll('[role=dialog]')].map(e=>e.getAttribute('aria-labelledby')),
      focus:document.activeElement?.outerHTML.slice(0,180),trace:window.offlineCheckTrace,
      text:document.body.innerText.slice(0,300),
    }))()`).catch(cause => String(cause)));
    throw error;
  } finally {
    network?.close();
    cdp?.close();
    await stopChrome(chrome);
    server.close();
    controlServer.close();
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

await main({ coldStart: true });
await main({ coldStart: false });
await main({ coldStart: true, embedded: true });
