# Deployment

Web KaTrain is a static Vite app. A production build emits `dist/`, which can be
served by GitHub Pages or any static host that can serve JavaScript, WASM,
compressed model files, and the service worker.

## Build

```sh
npm ci
npm run build
```

The build runs:

- TypeScript project build.
- Vite production build.
- Version metadata generation at `dist/version.json`.
- Copy/download prebuild hooks for TensorFlow.js WASM files and the small model.

Preview the result:

```sh
npm run preview
```

## Base Path

`vite.config.ts` computes the Vite base path in this order:

1. `VITE_BASE_URL`
2. `BASE_URL`
3. The GitHub repository name from `GITHUB_REPOSITORY`
4. `/`

The value is normalized to start and end with `/`. For a repository named
`web-katrain`, GitHub Pages builds use `/web-katrain/`.

Use an explicit base path when deploying somewhere unusual:

```sh
VITE_BASE_URL=/my/path/ npm run build
```

## GitHub Pages

The repository includes `.github/workflows/deploy-pages.yml`. On pushes to
`main` or manual dispatch, it:

1. Checks out the repository with LFS enabled.
2. Sets up Node 24 with npm caching.
3. Runs `npm ci`.
4. Runs `npm run audit`, `npm run lint`, `npm test`, and
   `npm run test:typecheck`. A failure in any of them stops the deploy.
5. Runs `npm run build`.
6. Uploads `dist/` as a Pages artifact.
7. Deploys through `actions/deploy-pages`.

The gates in step 4 are the same checks `npm run` offers locally, in the same
order web-chess uses, so a green local run means a green deploy. Note that
gating on `npm run audit` means a new advisory in a dependency can block a
release without any app code changing — if that happens, it is a real signal,
but it is not a build failure.

The current live URL is:

https://sir-teo.github.io/web-katrain/

## Headers

For best WASM performance, serve these headers:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

They enable `SharedArrayBuffer`, which TensorFlow.js WASM uses for threaded
execution.

The Vite dev and preview servers set the headers. The production build ships
`public/_headers`:

```text
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
```

Hosts such as Netlify and Cloudflare Pages can honor that file. GitHub Pages
does not support custom response headers, so the service worker adds them
instead: every response it serves carries COOP `same-origin` and COEP
`require-corp`, which makes every page it controls cross-origin isolated. A
first visit is not controlled yet, so it runs WASM single-threaded; the worker
does not reload the page to change that, because a reload would discard what the
reader did in the first seconds of the visit. Later visits, offline ones
included, run threaded. WebGPU is unaffected either way.

`require-corp` blocks cross-origin subresources loaded without CORS unless they
send `Cross-Origin-Resource-Policy`. The app loads none: model downloads, OGS
games and SGF URLs are CORS fetches, and other outside hosts are links. Keep it
that way when adding features, or the subresource will fail on every visit
after the first.

## Model Tiers

The deploy runs `node scripts/fetch-model-tiers.mjs dist` after the build. It
downloads the Balanced (`g170e-b10c128`, CC0) and Strong
(`kata1-b18c384nbt-s9996604416-d4316597426`, KataGo network license) networks,
refuses either if its SHA-256 differs from the one pinned in
`src/engine/katago/modelTiers.ts`, rewrites their large weight arrays in half
precision, and writes:

- `models/<network>.<sha12>.half.bin.gz`: 5.6 MB and 49 MB. The name carries
  the content hash, so a cached copy can never disagree with the manifest.
- `model-tiers.json`: sizes and hashes, for the file as served and decompressed
  (some hosts send `.gz` with `Content-Encoding: gzip`).
- `models/NETWORK-LICENSES.txt`: the notice the kata1 license requires.

The sources are cached between runs with `actions/cache`. Neither network can be
loaded from its upstream host in the browser, because neither host sends CORS
headers; serving them from this site is what makes them usable.

GitHub Pages has a soft bandwidth limit of 100 GB a month. Each first download
of Strong is 49 MB, so about 2,000 of them a month reach it. The service worker
caches the file, so a reader downloads it once.

## Service Worker and Offline Cache

The production app registers `sw.js` after page load. Development builds do not
register the service worker.

The service worker precaches:

- The app shell.
- The manifest and the PWA icons. Not the manifest screenshots: they are 504 kB
  shown by the browser, the OS or a crawler, never by the running app.
- The small default model.
- The analysis worker, even before the first analysis. The build records its
  hashed filename in `index.html`; caching it does not start the engine. Like
  the model, a failed worker download leaves the offline board available.
- One TensorFlow.js WASM build, `tfjs-backend-wasm-threaded-simd.wasm`. TFJS
  chooses one of the three at runtime. An offline launch is always a page the
  service worker served, and so always isolated, so the threaded build is the
  one it asks for. The SIMD build is what an uncontrolled first visit uses,
  online; it is cached when used. The non-SIMD build is for browsers older than
  this app supports.

With Save-Data on, or on a 2G connection, the worker skips the engine part of
the precache (the model, the wasm build and the worker bundle) and leaves it to
be cached on first use.
- The board and stone images the *default* theme draws. The other themes are
  cached the first time they are used.

Everything left out stays cache-first at runtime, so anything actually used is
kept offline after the first time it loads.

Navigation requests fall back to the cached app shell when offline. Static
assets are cache-first. Other same-origin GET requests are cached at runtime.

## Updates

The build emits `version.json` with package version, git hash, commit date, and
build date. Production clients poll that file periodically and on window focus.
When a new git hash is detected, the app can show an update-ready banner.

The service worker also listens for `SKIP_WAITING`, allowing the UI to activate
a waiting worker and reload.

## Static Host Checklist

- Serve `index.html`, `404.html`, `manifest.webmanifest`, `sw.js`, model files,
  WASM files, and generated JS/CSS from the same origin.
- Preserve `.gz` model files as files; do not decompress or block them.
- Use the correct Vite base path for subdirectory deployments.
- Add COOP/COEP headers when the host supports them.
- Make sure `404.html` is deployed for SPA fallback on hosts that need it.
