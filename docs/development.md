# Development

## Requirements

- Node.js 24 or newer.
- npm.
- Chrome if you want to run the viewport smoke test.

Install dependencies once:

```sh
npm install
```

Start the app:

```sh
npm run dev
```

The Vite dev server sends the COOP/COEP headers required for threaded WASM.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite. Runs `copy:tfjs-wasm` and `fetch:model` first. |
| `npm run models:tiers` | Fetch, verify and convert the Balanced and Strong networks into `public/` so `npm run dev` offers them (`MODEL_TIERS=balanced` skips the 98 MB download). Sources are cached in `node_modules/.cache/web-katrain-models`. Not needed for tests. |
| `npm run verify` | **The one to run before pushing.** typecheck → test:typecheck → lint → test → build, with npm's `&&` so the first failure stops it. Runs the code checks used in CI; `npm audit` and the browser viewport suite run separately. |
| `npm test` | Run all Vitest tests. Note this typechecks nothing — Vitest transpiles without checking, so a test can pass while failing to compile. With `CI` set, tests that run a real MCTS search are skipped: seconds locally, minutes on a shared runner. `ENGINE_TESTS=1 npm test` runs them regardless. |
| `npm run typecheck` | Type-check the app and node projects. It runs `tsc -b`, and it has to: the root `tsconfig.json` has `"files": []` and only references the two project configs, so a bare `tsc --noEmit` here type-checks nothing at all and exits 0. |
| `npm run test:typecheck` | Type-check the test project. |
| `npm run test:viewport` | Check 11 desktop/mobile sizes and study workflows in Chrome with a fresh Vite cache and browser profile. Runs in CI and separately from `verify`; about 3 minutes locally. |
| `npm run test:responsiveness` | Measure how fast the app answers a click: first board move, board-move median, warm dialog open, INP p98, worst long task. **~15s**. Needs a current `npm run build` — it measures `dist/` through `vite preview` and refuses to fall back to dev, where React's instrumentation changes the numbers by an order of magnitude. Not in `verify` or CI. |
| `npm run test:analysis` | Stop real WASM analysis with Escape, require worker cancellation within 1 second, restart, and play a move. The obsolete search must cancel and the current position's evaluation must render within 2.5 seconds. Uses a production build, the bundled test model, and an isolated browser profile. Writes timing evidence and screenshots. Not in `verify` or CI. |
| `npm run bench` | Time the MCTS search. `BENCH_OUT=f.json` records a run, `BENCH_BASELINE=f.json` prints the delta against it. Needs a model. |
| `npm run test:study` | Reproduce large-study regressions in Chrome: marker edits, 12,000-node export and nested import, solution lookup, branch copy/paste, setup replay, and 10,000-entry library import naming. Uses an isolated profile and the dev store; reports operation timings separately from production INP. Not in `verify` or CI. |
| `npm run test:offline` | Check first-ever offline analysis and recovery in separate fresh profiles: cache the default board and unstarted engine, disable HTTP caches, cut page/service-worker networking and require real WASM results for newly played positions. An uncached worker fetch verifies the network boundary. Uses the deployment path in `dist/`; serves without COOP/COEP like GitHub Pages and requires the service worker to isolate the offline visit, so offline analysis runs on the threaded WASM build. Run `build` first. Not in `verify` or CI. |
| `npm run test:webgpu` | Run the built engine on WebGPU in headless Chrome (SwiftShader, through `--enable-unsafe-webgpu`) and require the worker's self-check against the CPU backend to run, pass and keep the engine on WebGPU; a second worker must reuse the stored pass, and a WebGPU search must land near a WASM one. Skips when Chrome exposes no adapter, unless `WEBGPU_REQUIRED=1`. Run `build` first. Not in `verify` or CI. |
| `npm run lint` | Run ESLint. |
| `npm run build` | Run `tsc -b` and build Vite output into `dist/`. |
| `npm run preview` | Serve `dist/` locally with preview headers. |
| `npm run fetch:model` | Ensure `public/models/katago-small.bin.gz` exists. |
| `npm run copy:tfjs-wasm` | Copy TensorFlow.js WASM binaries into `public/tfjs/`. |
| `npm run audit` | Run `npm audit --audit-level=moderate`. |

## Project Layout

| Path | Contents |
| --- | --- |
| `src/components/` | React UI, modals, dashboard, board, panels, and layout controls. |
| `src/store/gameStore.ts` | Global game state and actions. |
| `src/engine/katago/` | Browser KataGo parser, TensorFlow.js model, worker, search, and board logic. |
| `src/utils/` | SGF, storage, library, analysis helpers, PWA, shortcuts, board themes, and UI utilities. |
| `src/data/` | Bundled SGF games. |
| `public/` | Static assets, PWA files, board themes, model files, and service worker. |
| `scripts/` | Model/WASM setup and viewport checks. |
| `test/` | Vitest unit and component tests. |
| `docs/` | Project documentation. |

## Model Assets

Normal dev and build commands keep two generated asset groups ready:

- `public/models/katago-small.bin.gz`: a small KataGo test model.
- `public/tfjs/*.wasm`: copied from `@tensorflow/tfjs-backend-wasm`.

These files are runtime assets, not application source. If they are missing,
rerun `npm run fetch:model` or `npm run copy:tfjs-wasm`.

To test with the stronger b18 browser model:

```sh
FETCH_KATRAIN_MODEL=1 npm run fetch:model
```

That command prefers a sibling `../katrain-ref/` checkout and falls back to
downloading from KataGo training media.

## Testing

Use focused tests while developing, then run the broader checks before handing
off larger changes:

```sh
npm test
npm run test:typecheck
npm run lint
npm run build
```

Browser checks cover rendered layout, real interactions, and study operations.
The viewport suite runs in CI; responsiveness, analysis, and study checks run locally.
All four run separately from `verify`:

```sh
npm run test:viewport         # layout, breakpoints, board sizing, contrast
npm run build                # response and analysis checks measure dist/, not dev
npm run test:responsiveness   # click-to-response budgets
npm run test:analysis         # evaluation catches up after a move during search
npm run test:study            # deep branch correctness and operation timings
npm run test:offline          # first-ever WASM analysis and game recovery offline
npm run test:webgpu           # WebGPU network matches the CPU's; no fallback
```

Reach for `test:viewport` after a layout, breakpoint or board-sizing change, and
for `test:responsiveness` after anything that runs during a click or an open —
a new `lazy()` dialog, work moved into an event handler, a heavier render. Both
regressions its budgets guard were real: dialogs that took ~317ms to open
whatever their size, and a first stone that cost 85-100ms because
`new AudioContext()` was built inside the click.

Run `test:analysis` after search scheduling, worker messaging, or analysis queue
changes. It also stops immediately after a move and waits past the deferred
analysis callback to catch unwanted restarts. It uses 50,000-visit / 8-second searches so finishing obsolete work
cannot masquerade as prompt cancellation. `ANALYSIS_CPU_THROTTLE=6` slows the
renderer; it does not simulate a slower inference worker. Evidence goes to
`web-katrain-analysis-check` in the system temporary directory, or
`ANALYSIS_SCREENSHOT_DIR` when set.

All four launch Chrome through the DevTools protocol. On macOS they default to
`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. Override with
`CHROME_PATH` (or `CHROME_BIN`):

```sh
CHROME_PATH=/path/to/chrome npm run test:viewport
```

Viewport screenshots go to `/tmp/web-katrain-viewport-check` unless
`VIEWPORT_SCREENSHOT_DIR` is set. CI uploads them on viewport failure. Each
viewport run prepares its own cold dependency cache under `node_modules`, so
first-use analysis must work without a development-server reload. Navigation
waits for the requested document; interrupted interaction expressions fail
instead of being silently replayed.

## Local Storage During Development

Browser state can affect manual testing. Useful storage locations:

- Settings: versioned `web-katrain:settings:*` localStorage keys.
- Library: IndexedDB `web-katrain-library`, with a localStorage fallback.
- Uploaded model: IndexedDB `web-katrain-models`.
- Auto-save: web-katrain localStorage keys managed by `src/utils/autoSave.ts`.

Use the app UI when possible to clear analysis cache or uploaded model state.
For stubborn manual-test state, clear site data in browser devtools.

## Common Troubleshooting

**Model fetch fails**

Run `npm run fetch:model`, then restart Vite. If testing a custom URL, make sure
the server allows browser fetches from the app origin.

**WebGPU is unavailable**

The worker should fall back to WASM or CPU. You can also pin the backend in
Settings.

**The engine left WebGPU for WASM with "gave different results from the CPU"**

Before a network runs on WebGPU, the worker evaluates two small positions on
both WebGPU and the CPU backend and compares them
(`src/engine/katago/backendSelfCheck.ts`). Float32 backends that agree differ by
about 1e-5; the bands are a point of move probability or win rate and 0.05 of
ownership. A failure means this GPU's driver computed the network wrongly, and
the engine runs on WASM instead of answering wrongly. The browser console has a
`[katago] webgpu self-check` line with the measured differences, which is what
a bug report needs. A pass is stored per network and GPU in the
`web-katrain-engine-checks` cache, and every app update clears it, so each
release checks once more. The check costs about 0.2 s for the bundled network
and about five seconds for the 18-block one, once.

**Threaded WASM is unavailable**

Check that `crossOriginIsolated` is true in the page. Vite dev and preview send
COOP/COEP themselves. In production the service worker adds them, so the first
visit to a host without the headers is single-threaded until the next load.

**Production app looks stale**

The production service worker caches aggressively for offline use. Use the
in-app update prompt when it appears, or clear site data during development.
