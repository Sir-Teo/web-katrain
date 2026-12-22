import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

type Listener = (event: never) => void;

type FakeResponse = {
  status: number;
  body: string;
  type?: string;
  headers?: Headers;
  clone: () => FakeResponse;
  text: () => Promise<string>;
};
const response = (body: string, status = 200, headers?: Headers, type?: string): FakeResponse => ({
  status,
  body,
  type,
  headers,
  clone: () => response(body, status, headers, type),
  text: () => Promise.resolve(body),
});

/** `new Response(body, init)` as sw.js calls it, producing another fake. */
function FakeResponseConstructor(body: string, init: { status: number; headers: Headers }): FakeResponse {
  return response(body, init.status, init.headers);
}

/**
 * Runs public/sw.js with a stub `self` and `caches` and returns what `install`
 * did. The worker only registers listeners at load time — every use of
 * `self.location`, `fetch` and `clients` sits inside a handler — so a plain
 * function wrapper is enough to reach the install path.
 */
/**
 * What index.html looks like after a build: hashed bundles, and the
 * `crossorigin` attribute Vite puts on the module script.
 */
const BUILT_INDEX_HTML = `<!doctype html><html><head>
  <link rel="modulepreload" crossorigin href="/assets/react-vendor-AAA.js">
  <link rel="stylesheet" crossorigin href="/assets/main-BBB.css">
  <link rel="icon" href="/pwa/icon.svg">
  <script type="module" crossorigin src="/assets/main-CCC.js"></script>
  <meta name="web-katrain-offline-worker" content="/assets/katago-worker-DDD.js">
  <meta name="web-katrain-offline-engine-chunk" content="/assets/katago-engine-wasm-EEE.js">
  <meta name="web-katrain-offline-engine-chunk" content="/assets/katago-engine-pako.esm-FFF.js">
  <script src="https://cdn.example.com/other.js"></script>
</head><body></body></html>`;

function runInstall(options: { failing?: string[]; indexHtml?: string; connection?: Record<string, unknown> } = {}) {
  const failing = new Set(options.failing ?? []);
  const indexHtml = options.indexHtml ?? BUILT_INDEX_HTML;
  const added: string[] = [];
  const listeners = new Map<string, Listener>();
  let skipWaitingCalls = 0;

  const cache = {
    add: (url: string) =>
      failing.has(url)
        ? Promise.reject(new Error(`offline: ${url}`))
        : Promise.resolve(added.push(url) && undefined),
    addAll: (urls: string[]) =>
      Promise.all(urls.map((url) => cache.add(url))).then(() => undefined),
    // Install reads index.html back out to learn its bundles' hashed names,
    // and reported assets are skipped when already present.
    match: (url: string) =>
      Promise.resolve(
        url === './index.html' || url === './'
          ? response(indexHtml)
          : added.includes(url)
            ? response('cached')
            : undefined,
      ),
  };

  const selfStub = {
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: () => { skipWaitingCalls += 1; },
    clients: { claim: () => Promise.resolve() },
    location: { origin: 'https://example.test', href: 'https://example.test/' },
    navigator: options.connection ? { connection: options.connection } : {},
  };
  const cachesStub = { open: () => Promise.resolve(cache), keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) };

  const source = readFileSync('public/sw.js', 'utf8');
  new Function('self', 'caches', source)(selfStub, cachesStub);

  const install = listeners.get('install') as unknown as (e: { waitUntil: (p: Promise<unknown>) => void }) => void;
  expect(install, 'sw.js registered no install listener').toBeTruthy();
  let waited: Promise<unknown> = Promise.resolve();
  install({ waitUntil: (p) => { waited = p; } });

  return waited.then(() => ({
    added,
    skipWaitingCalls: () => skipWaitingCalls,
    /**
     * Deliver a `postMessage` from the page, as the update banner does, and
     * settle whatever the handler passed to `waitUntil` so a test can assert
     * on what it cached.
     */
    postMessage: (data: unknown) => {
      const listener = listeners.get('message') as unknown as
        | ((e: { data: unknown; waitUntil: (p: Promise<unknown>) => void }) => void)
        | undefined;
      expect(listener, 'sw.js registered no message listener').toBeTruthy();
      const pending: Promise<unknown>[] = [];
      listener!({ data, waitUntil: (p) => { pending.push(p); } });
      return Promise.all(pending);
    },
  }));
}

/**
 * The same wrapper, driving the fetch listener. Caches are plain Maps and the
 * network is whatever `network` returns, so a test can say "offline" by
 * throwing.
 */
function runFetch(options: {
  url: string;
  mode?: string;
  network?: (url: string) => FakeResponse;
  seeded?: Record<string, Record<string, FakeResponse>>;
}) {
  const stores: Record<string, Map<string, FakeResponse>> = {};
  for (const [name, entries] of Object.entries(options.seeded ?? {})) {
    stores[name] = new Map(Object.entries(entries));
  }
  const keyOf = (request: unknown) =>
    typeof request === 'string' ? request : (request as { url: string }).url;

  const openCache = (name: string) => {
    const store = (stores[name] ??= new Map());
    return {
      match: (request: unknown) => Promise.resolve(store.get(keyOf(request))),
      put: (request: unknown, value: FakeResponse) => Promise.resolve(store.set(keyOf(request), value) && undefined),
      keys: () => Promise.resolve([...store.keys()]),
      delete: (request: unknown) => Promise.resolve(store.delete(keyOf(request))),
      add: () => Promise.resolve(),
      addAll: () => Promise.resolve(),
    };
  };

  const listeners = new Map<string, Listener>();
  const selfStub = {
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: () => undefined,
    clients: { claim: () => Promise.resolve() },
    location: { origin: 'https://example.test', href: 'https://example.test/' },
  };
  const cachesStub = {
    open: (name: string) => Promise.resolve(openCache(name)),
    keys: () => Promise.resolve(Object.keys(stores)),
    delete: () => Promise.resolve(true),
    match: (request: unknown) => {
      for (const store of Object.values(stores)) {
        const hit = store.get(keyOf(request));
        if (hit) return Promise.resolve(hit);
      }
      return Promise.resolve(undefined);
    },
  };

  const network = options.network ?? ((url: string) => response(`network:${url}`));
  const fetchStub = (request: unknown) => {
    try {
      return Promise.resolve(network(keyOf(request)));
    } catch (error) {
      return Promise.reject(error);
    }
  };

  const source = readFileSync('public/sw.js', 'utf8');
  new Function('self', 'caches', 'fetch', 'Response', source)(selfStub, cachesStub, fetchStub, FakeResponseConstructor);

  const handler = listeners.get('fetch') as unknown as (e: {
    request: unknown;
    respondWith: (p: Promise<FakeResponse | undefined>) => void;
  }) => void;
  let answered: Promise<FakeResponse | undefined> | null = null;
  handler({
    request: { url: options.url, method: 'GET', mode: options.mode ?? 'no-cors', cache: 'default' },
    respondWith: (p) => { answered = p; },
  });

  return { answered: answered as Promise<FakeResponse | undefined> | null, stores };
}

describe('service worker install', () => {
  it('caches the whole list when every request succeeds', async () => {
    const { added } = await runInstall();

    expect(added).toContain('./');
    expect(added).toContain('./index.html');
    expect(added).toContain('./models/katago-small.bin.gz');
  });

  it('precaches the one TFJS build an offline launch asks for', () => {
    // TFJS picks exactly one of the three at runtime. An offline launch is
    // always a page this worker served, and this worker isolates every page it
    // serves, so TFJS asks for the threaded build. The SIMD build is what an
    // uncontrolled first visit uses -- online by definition -- and the non-SIMD
    // build is for browsers older than this app supports.
    const source = readFileSync('public/sw.js', 'utf8');
    const precache = source.slice(source.indexOf('PRECACHE_URLS'), source.indexOf('PRECACHE_REQUIRED'));
    const wasm = [...precache.matchAll(/'\.\/tfjs\/([^']+)'/g)].map((match) => match[1]);

    expect(wasm).toEqual(['tfjs-backend-wasm-threaded-simd.wasm']);
    // The other two must still be reachable, cached on first use like any
    // other asset, so the first visit's SIMD build is kept after one use.
    expect(source).toMatch(/isCacheFirstAsset[\s\S]*?\/tfjs\//);
  });

  it('leaves the engine to load on first use when the reader asked to save data', async () => {
    // A 3.8MB model and a wasm build fetched in the background on a guess is
    // the wrong spend on a metered or 2G connection.
    for (const connection of [{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) {
      const { added } = await runInstall({ connection });
      expect(added).toContain('./');
      expect(added).toContain('./themes/hikaru/board.svg');
      expect(added.some((url) => url.includes('/models/'))).toBe(false);
      expect(added.some((url) => url.endsWith('.wasm'))).toBe(false);
      expect(added.some((url) => url.includes('katago-worker'))).toBe(false);
      expect(added.some((url) => url.includes('katago-engine'))).toBe(false);
      // The bundles the page needs to start are not engine; they stay.
      expect(added).toContain('https://example.test/assets/main-CCC.js');
    }
  });

  it('precaches the engine on an ordinary connection', async () => {
    const { added } = await runInstall({ connection: { saveData: false, effectiveType: '4g' } });
    expect(added).toContain('./models/katago-small.bin.gz');
    expect(added).toContain('./tfjs/tfjs-backend-wasm-threaded-simd.wasm');
    expect(added).toContain('https://example.test/assets/katago-worker-DDD.js');
    // The worker imports its backends and pako on demand; an offline first
    // analysis needs whichever this browser picks.
    expect(added).toContain('https://example.test/assets/katago-engine-wasm-EEE.js');
    expect(added).toContain('https://example.test/assets/katago-engine-pako.esm-FFF.js');
  });

  it.each([
    [true, './native/katago-relaxed.wasm'],
    [false, './native/katago.wasm'],
  ])('precaches only the engine module this browser plays with (relaxed SIMD: %s)', async (supported, wanted) => {
    const validate = vi.spyOn(WebAssembly, 'validate').mockReturnValue(supported);
    try {
      const { added } = await runInstall({ connection: { saveData: false, effectiveType: '4g' } });
      expect(added.filter((url) => url.startsWith('./native/') && url.endsWith('.wasm'))).toEqual([wanted]);
      expect(added).toContain('./native/katago.mjs');
    } finally {
      validate.mockRestore();
    }
  });

  it('still installs when a large optional asset cannot be fetched', async () => {
    // `addAll` is atomic. Precaching the whole list through it meant one failed
    // request — the 3.7MB model over a bad connection, most likely — rejected
    // the install, so the worker never activated and the app had no offline
    // support at all, silently, and again on the next visit.
    const { added } = await runInstall({
      failing: ['./models/katago-small.bin.gz', './tfjs/tfjs-backend-wasm-simd.wasm', 'https://example.test/assets/katago-worker-DDD.js'],
    });

    expect(added).toContain('./');
    expect(added).toContain('./index.html');
    expect(added).toContain('./pwa/icon-192.png');
    expect(added).not.toContain('./models/katago-small.bin.gz');
    expect(added).not.toContain('https://example.test/assets/katago-worker-DDD.js');
  });

  it('leaves a replacement worker waiting for the page to accept the update', async () => {
    // Installing with skipWaiting() took the decision away from the reader:
    // `registration.waiting` was already null when the "Update ready" banner
    // was clicked, so requestPwaUpdateActivation's postMessage path never ran
    // and the new worker had claimed a page still running the old bundle.
    const { skipWaitingCalls } = await runInstall();

    expect(skipWaitingCalls()).toBe(0);
  });

  it('activates when the page accepts the update', async () => {
    const { skipWaitingCalls, postMessage } = await runInstall();

    postMessage({ type: 'SKIP_WAITING' });

    expect(skipWaitingCalls()).toBe(1);
  });

  it('ignores messages that are not the update request', async () => {
    const { skipWaitingCalls, postMessage } = await runInstall();

    postMessage({ type: 'something-else' });
    postMessage(null);

    expect(skipWaitingCalls()).toBe(0);
  });

  it('fails the install when the shell itself cannot be cached', async () => {
    // Half a shell serves a broken page offline, so this one is worth retrying
    // on the next visit rather than activating around.
    await expect(runInstall({ failing: ['./index.html'] })).rejects.toThrow(/index\.html/);
  });
});

const SHELL = 'web-katrain-v3:shell';
const RUNTIME = 'web-katrain-v3:runtime';
const ORIGIN = 'https://example.test';

describe('service worker fetch', () => {
  it('serves the cached shell when a navigation cannot reach the network', async () => {
    const { answered } = runFetch({
      url: `${ORIGIN}/`,
      mode: 'navigate',
      network: () => { throw new Error('offline'); },
      seeded: { [SHELL]: { './': response('cached shell') } },
    });

    expect((await answered!)?.body).toBe('cached shell');
  });

  it('does not let a failed navigation become the offline shell', async () => {
    // A transient 404 or 500 cached as './' would serve that error page to
    // every later offline visit.
    const { answered, stores } = runFetch({
      url: `${ORIGIN}/`,
      mode: 'navigate',
      network: () => response('server error', 500),
      seeded: { [SHELL]: { './': response('good shell') } },
    });

    expect((await answered!)?.body).toBe('server error');
    expect(stores[SHELL]!.get('./')!.body).toBe('good shell');
  });

  it('isolates the benchmark page without making it the offline app', async () => {
    const { answered, stores } = runFetch({
      url: `${ORIGIN}/benchmark/index.html`,
      mode: 'navigate',
      network: () => response('benchmark page'),
      seeded: { [SHELL]: { './': response('good shell') } },
    });
    const served = (await answered!)!;
    expect(served.body).toBe('benchmark page');
    expect(served.headers!.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
    expect(stores[SHELL]!.get('./')!.body).toBe('good shell');
  });

  it('answers a cache-first asset without touching the network', async () => {
    let networkCalls = 0;
    const { answered } = runFetch({
      url: `${ORIGIN}/models/katago-small.bin.gz`,
      network: () => { networkCalls += 1; return response('from network'); },
      seeded: { [SHELL]: { [`${ORIGIN}/models/katago-small.bin.gz`]: response('from cache') } },
    });

    expect((await answered!)?.body).toBe('from cache');
    expect(networkCalls).toBe(0);
  });

  it('keeps a range response out of the cache', async () => {
    // `cache.put()` throws on 206 Partial Content, and browsers issue Range
    // requests for exactly the assets this app is largest in. Caching on
    // `response.ok` alone rejected the promise on an ordinary request.
    const url = `${ORIGIN}/tfjs/tfjs-backend-wasm.wasm`;
    const { answered, stores } = runFetch({ url, network: () => response('partial', 206) });

    expect((await answered!)?.body).toBe('partial');
    expect(stores[SHELL]?.has(url) ?? false).toBe(false);
  });

  it('falls back to the runtime cache when a plain request goes offline', async () => {
    const url = `${ORIGIN}/assets/main-abc123.js`;
    const { answered } = runFetch({
      url,
      network: () => { throw new Error('offline'); },
      seeded: { [RUNTIME]: { [url]: response('cached bundle') } },
    });

    expect((await answered!)?.body).toBe('cached bundle');
  });

  /**
   * GitHub Pages cannot send COOP/COEP, so the engine ran on one core there.
   * The worker adds them to what it serves, which isolates every page it
   * controls and lets TFJS use its threaded build.
   */
  it('makes a page it serves cross-origin isolated', async () => {
    const { answered } = runFetch({ url: `${ORIGIN}/`, mode: 'navigate' });
    const headers = (await answered!)!.headers!;

    expect(headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
  });

  it('isolates the offline shell as well', async () => {
    // Offline is exactly when the threaded build has to come from the cache.
    const { answered } = runFetch({
      url: `${ORIGIN}/`,
      mode: 'navigate',
      network: () => { throw new Error('offline'); },
      seeded: { [SHELL]: { './': response('cached shell') } },
    });
    const served = (await answered!)!;

    expect(served.body).toBe('cached shell');
    expect(served.headers!.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
  });

  it('gives the engine worker\'s script the same embedder policy', async () => {
    // A dedicated worker takes its policy from its own script's response.
    const url = `${ORIGIN}/assets/katago-worker-abc123.js`;
    const { answered } = runFetch({ url });

    expect((await answered!)!.headers!.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
  });

  it('stores the response as the network sent it', async () => {
    const url = `${ORIGIN}/models/katago-small.bin.gz`;
    const { answered, stores } = runFetch({ url });
    await answered;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(stores[SHELL]!.get(url)!.headers).toBeUndefined();
  });

  it('passes a navigation redirect through untouched', async () => {
    // A rebuilt response would turn the browser's manual redirect into a page.
    const redirect = response('', 0, undefined, 'opaqueredirect');
    const { answered } = runFetch({ url: `${ORIGIN}/web-katrain`, mode: 'navigate', network: () => redirect });

    expect(await answered!).toBe(redirect);
  });

  it('keeps headers the host already sends', async () => {
    const sent = new Headers({
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    });
    const original = response('page', 200, sent);
    const { answered } = runFetch({ url: `${ORIGIN}/`, mode: 'navigate', network: () => original });

    expect(await answered!).toBe(original);
  });

  it('leaves another origin to the browser', async () => {
    const { answered } = runFetch({ url: 'https://senseis.xmp.net/?Tengen' });

    expect(answered).toBeNull();
  });
});

/**
 * The bundles are hashed by the build, so they cannot be named in sw.js's
 * static list; and runtime caching never sees them, because the page requests
 * them before the worker controls it. Measured with every target offline --
 * the worker's own included -- a first visit cached the model, the wasm and
 * every image, and not one line of the app's code: index.html was served from
 * the cache and then loaded nothing.
 */
describe('the app\'s own bundles', () => {
  it('caches the unstarted engine worker, including a deployment prefix', async () => {
    const { added } = await runInstall({
      indexHtml: '<meta name="web-katrain-offline-worker" content="/web-katrain/assets/katago-worker-DDD.js">',
    });
    expect(added).toContain('https://example.test/web-katrain/assets/katago-worker-DDD.js');
  });

  it('ignores an external offline worker or an asset outside build output', async () => {
    const { added } = await runInstall({ indexHtml: `
      <meta name="web-katrain-offline-worker" content="https://cdn.example.com/assets/worker.js">
      <meta name="web-katrain-offline-worker" content="/other/worker.js">
      <meta name="web-katrain-offline-engine-chunk" content="https://cdn.example.com/assets/chunk.js">
      <meta name="web-katrain-offline-engine-chunk" content="/other/chunk.js">
    ` });
    expect(added.some((url) => url.includes('worker.js') || url.includes('chunk.js'))).toBe(false);
  });

  it('precaches what index.html loads, by reading it', async () => {
    const { added } = await runInstall();
    expect(added).toContain('https://example.test/assets/main-CCC.js');
    expect(added).toContain('https://example.test/assets/react-vendor-AAA.js');
    expect(added).toContain('https://example.test/assets/main-BBB.css');
  });

  it('takes only this deployment\'s own build output', async () => {
    const { added } = await runInstall();
    // A cross-origin script tag, and an icon that is not a bundle.
    expect(added.some((url) => url.includes('cdn.example.com'))).toBe(false);
    expect(added.some((url) => url.includes('https://example.test/pwa/icon.svg'))).toBe(false);
  });

  it('still installs when index.html names no bundles', async () => {
    // An index.html that inlines everything must not fail the install.
    const { added } = await runInstall({ indexHtml: '<!doctype html><html></html>' });
    expect(added).toContain('./index.html');
    expect(added.some((url) => url.includes('/assets/'))).toBe(false);
  });
});

/**
 * The chunks of the first paint are requested while the worker is still
 * installing, so they are fetched past it and never seen again. Measured with
 * every target offline: without this, a first visit reached the error page
 * with `DesktopDashboard`, `ScoreWinrateGraph` and the dashboard CSS missing.
 * The page reports what it loaded once a worker is in charge.
 */
describe('assets the page reports having used', () => {
  const report = async (urls: unknown) => {
    const installed = await runInstall();
    const before = installed.added.length;
    await installed.postMessage({ type: 'CACHE_USED_ASSETS', urls });
    return installed.added.slice(before);
  };

  it('caches this deployment\'s own bundles', async () => {
    expect(await report([
      'https://example.test/assets/DesktopDashboard-XYZ.js',
      'https://example.test/assets/DesktopDashboard-XYZ.css',
    ])).toEqual([
      'https://example.test/assets/DesktopDashboard-XYZ.js',
      'https://example.test/assets/DesktopDashboard-XYZ.css',
    ]);
  });

  it('refuses anything that is not one', async () => {
    expect(await report([
      'https://cdn.example.com/assets/tracker.js',
      'https://example.test/models/katago-small.bin.gz',
      'not a url at all',
      42,
      null,
    ])).toEqual([]);
  });

  it('is unmoved by a message with nothing in it', async () => {
    expect(await report([])).toEqual([]);
    expect(await report(undefined)).toEqual([]);
    expect(await report('not an array')).toEqual([]);
  });

  it('does not re-add what install already cached', async () => {
    // index.html's own bundles are in the cache before the page reports them.
    expect(await report(['https://example.test/assets/main-CCC.js'])).toEqual([]);
  });
});

describe('service worker activation', () => {
  it("deletes this app's older caches and leaves other apps' caches alone", async () => {
    // GitHub Pages serves several apps from one origin, and CacheStorage is
    // per origin: the old filter deleted everything but our own.
    const listeners = new Map<string, Listener>();
    const existing = ['web-chess-v1:runtime', 'web-katrain-v2:shell', 'web-katrain-v3:shell', 'web-katrain-v30:shell'];
    const deleted: string[] = [];
    const selfStub = {
      addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
      skipWaiting: () => undefined,
      clients: { claim: () => Promise.resolve() },
      location: { origin: 'https://example.test', href: 'https://example.test/' },
    };
    const cachesStub = {
      open: () => Promise.reject(new Error('unused')),
      keys: () => Promise.resolve(existing),
      delete: (key: string) => Promise.resolve(deleted.push(key) > 0),
    };
    new Function('self', 'caches', readFileSync('public/sw.js', 'utf8'))(selfStub, cachesStub);

    const activate = listeners.get('activate') as unknown as (e: { waitUntil: (p: Promise<unknown>) => void }) => void;
    let waited: Promise<unknown> = Promise.resolve();
    activate({ waitUntil: (p) => { waited = p; } });
    await waited;

    expect(deleted.sort()).toEqual(['web-katrain-v2:shell', 'web-katrain-v30:shell']);
  });
});

describe('bundles reported across deployments', () => {
  it('keeps this deployment\'s and lets earlier ones go', async () => {
    const store = new Map<string, FakeResponse>([
      ['./index.html', response(BUILT_INDEX_HTML)],
      ['https://example.test/assets/main-CCC.js', response('entry')],
      ['https://example.test/assets/katago-worker-DDD.js', response('current engine')],
      ['https://example.test/assets/katago-worker-OLD.js', response('old engine')],
      ['https://example.test/assets/katago-engine-wasm-EEE.js', response('current backend')],
      ['https://example.test/assets/katago-engine-wasm-OLD.js', response('old backend')],
      ['https://example.test/assets/Dashboard-OLD.js', response('old deploy')],
      ['https://example.test/assets/Dashboard-OLD.css', response('old deploy')],
      ['https://example.test/assets/board-texture-OLD.png', response('image')],
    ]);
    const cache = {
      match: (url: string) => Promise.resolve(store.get(url)),
      add: (url: string) => Promise.resolve(store.set(url, response('fetched')) && undefined),
      keys: () => Promise.resolve([...store.keys()].map((url) => ({ url: new URL(url, 'https://example.test/').href }))),
      delete: (request: { url: string }) => Promise.resolve(store.delete(request.url)),
    };
    const listeners = new Map<string, Listener>();
    const selfStub = {
      addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
      skipWaiting: () => undefined,
      clients: { claim: () => Promise.resolve() },
      location: { origin: 'https://example.test', href: 'https://example.test/' },
    };
    const cachesStub = { open: () => Promise.resolve(cache), keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) };
    new Function('self', 'caches', readFileSync('public/sw.js', 'utf8'))(selfStub, cachesStub);

    const message = listeners.get('message') as unknown as (e: { data: unknown; waitUntil: (p: Promise<unknown>) => void }) => void;
    let waited: Promise<unknown> = Promise.resolve();
    message({ data: { type: 'CACHE_USED_ASSETS', urls: ['https://example.test/assets/Dashboard-NEW.js'] }, waitUntil: (p) => { waited = p; } });
    await waited;

    expect(store.has('https://example.test/assets/Dashboard-NEW.js')).toBe(true);
    expect(store.has('https://example.test/assets/main-CCC.js')).toBe(true);
    expect(store.has('https://example.test/assets/katago-worker-DDD.js')).toBe(true);
    expect(store.has('https://example.test/assets/katago-worker-OLD.js')).toBe(false);
    expect(store.has('https://example.test/assets/katago-engine-wasm-EEE.js')).toBe(true);
    expect(store.has('https://example.test/assets/katago-engine-wasm-OLD.js')).toBe(false);
    expect(store.has('https://example.test/assets/Dashboard-OLD.js')).toBe(false);
    expect(store.has('https://example.test/assets/Dashboard-OLD.css')).toBe(false);
    expect(store.has('https://example.test/assets/board-texture-OLD.png')).toBe(true);
  });
});
