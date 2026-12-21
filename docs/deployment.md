# Deployment

A static Vite app: `npm run build` emits `dist/`, servable by GitHub Pages or
any static host. The build also writes `dist/version.json` (version, git hash,
dates), which production clients poll to offer updates.

## Base path

`vite.config.ts` takes the base from `VITE_BASE_URL`, then `BASE_URL`, then the
repository name in `GITHUB_REPOSITORY`, then `/`. For another subdirectory:

```sh
VITE_BASE_URL=/my/path/ npm run build
```

## GitHub Pages

`.github/workflows/deploy-pages.yml` runs on pushes to `main`: `npm ci`, then
audit, lint, test, test:typecheck and build (any failure stops the deploy),
then fetches the model tiers into `dist/` and publishes it. `ci.yml` runs
`verify`, `test:embedded` and the viewport suite on pull requests and pushes to
`main`; it does not block the deploy. See [Gates and parity](parity.md).

Live: https://sir-teo.github.io/web-katrain/

## Headers

Threaded WASM needs `SharedArrayBuffer`, which needs cross-origin isolation:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Vite dev and preview send them, and `public/_headers` covers hosts such as
Netlify and Cloudflare Pages. GitHub Pages cannot send headers, so the service
worker adds them to every response it serves. A first visit is not yet
controlled and runs WASM single-threaded (the page is not reloaded to change
that); later visits, offline ones included, run threaded. WebGPU is unaffected.

`require-corp` blocks cross-origin subresources fetched without CORS. The app
loads none (models, OGS and SGF URLs are CORS fetches); keep it that way.

## Model tiers

After the build, `node scripts/fetch-model-tiers.mjs dist` downloads the
Balanced (`g170e-b10c128`, CC0) and Strong
(`kata1-b18c384nbt-s9996604416-d4316597426`, KataGo network license) networks,
refuses either if its SHA-256 differs from the pin in
`src/engine/katago/modelTiers.ts`, rewrites their large weight arrays in half
precision, and writes:

- `models/<network>.<sha12>.half.bin.gz` (5.6 MB and 49 MB), named by content
  hash so a cached copy cannot disagree with the manifest;
- `model-tiers.json` with sizes and hashes;
- `models/NETWORK-LICENSES.txt`, which the kata1 license requires.

Neither upstream host sends CORS headers, which is why the site serves them.
GitHub Pages' soft limit of 100 GB a month is about 2,000 first downloads of
Strong; the service worker keeps each reader to one.

## Service worker and offline cache

Production registers `sw.js` after load; development does not. It precaches:

- the app shell, manifest and PWA icons (not the manifest screenshots);
- the analysis worker, the chunks it imports on demand (one per TensorFlow.js
  backend, and pako), and the small default model. The build names the worker
  and its chunks in `index.html` (`web-katrain-offline-worker` and
  `web-katrain-offline-engine-chunk` meta tags), since their names are hashed;
- the built-in C++ worker, `native/katago.mjs`, and the module its default
  search loads: `native/katago-relaxed.wasm` where the browser has relaxed SIMD,
  `native/katago.wasm` elsewhere. Reference search always uses the second, so
  with relaxed SIMD it works offline once it has been used online.
  Serve the loader with a JavaScript MIME type and the modules as
  `application/wasm`. Browser threads require an isolated page.
- one TensorFlow.js WASM build, `tfjs-backend-wasm-threaded-simd.wasm`: an
  offline launch is always a controlled, isolated page, so that is the build it
  asks for;
- the default board theme's images.

With Save-Data on, or on 2G, the engine parts (model, WASM, worker) are left to
be cached on first use. Everything else is cache-first at runtime, so whatever
is used once stays available offline. Navigations fall back to the cached shell.
The worker accepts `SKIP_WAITING` so the update banner can activate it.

## Host checklist

- Serve `index.html`, `404.html`, `manifest.webmanifest`, `sw.js`, models, WASM
  and the built JS/CSS from one origin.
- Serve `.gz` model files as files.
- Set the base path for subdirectory deployments.
- Send COOP/COEP where the host allows it.
