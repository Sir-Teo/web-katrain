# Development

Node.js 24 or newer, npm, and Chrome for the browser checks.

```sh
npm install
npm run dev
```

The dev server sends the COOP/COEP headers threaded WASM needs. `predev` and
`prebuild` copy the TensorFlow.js WASM files into `public/tfjs/` and fetch the
small test network into `public/models/`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite. |
| `npm run verify` | **Run before pushing.** typecheck → test:typecheck → lint → test → build; the first failure stops it. This is CI's code gate. |
| `npm test` | Vitest. Typechecks nothing. With `CI` set, tests that run a real search are skipped; `ENGINE_TESTS=1` runs them anyway, and then a search the machine cut short fails instead of skipping. `nightly-engine.yml` runs them every night. |
| `npm run typecheck` | `tsc -b` over the app and node projects. A bare `tsc --noEmit` checks nothing here: the root config is a solution file. |
| `npm run test:typecheck` | Type-check `test/`, which `tsc -b` does not include. |
| `npm run lint` | ESLint. |
| `npm run build` | Typecheck and build `dist/`. |
| `npm run build:native` | Rebuild the [built-in C++ module](../native/README.md) from pinned sources with Emscripten. |
| `npm run test:embedded` | Exercise production C++ workers, AI moves, study worker reuse, board reflow and simulated keyboard occlusion in Chrome. Build first. |
| `npm run test:parity` | Compare both protocols to a pinned Eigen binary supplied via `KATAGO_BINARY`. Append `-- --full` for the larger corpus, `-- --relaxed` for the relaxed SIMD module. |
| `npm run preview` | Serve `dist/` with the same headers. |
| `npm run audit` | `npm audit --audit-level=moderate`; runs in CI and deploy, not in `verify`. |
| `npm run test:viewport` | Layout and interaction checks in Chrome at 11 viewport sizes, with a fresh Vite cache and profile. Runs in CI. Several minutes. |
| `npm run test:responsiveness` | Click-to-response budgets (first move, dialog open, INP p98, long tasks) against `dist/`. Build first. |
| `npm run test:analysis` | Stop a real WASM search with Escape, require cancellation within 1 s and the new position's evaluation within 2.5 s. Build first. |
| `npm run test:study` | Large-study correctness and timings: 12,000-node export and import, copy/paste, setup replay, 10,000-game library import. |
| `npm run test:offline` | First-ever offline analysis and recovery with networking cut, served like GitHub Pages. Build first. |
| `npm run test:webgpu` | The built engine on WebGPU must pass its self-check against WASM at 9x9 and 19x19 and stay on WebGPU. Skips without an adapter unless `WEBGPU_REQUIRED=1`. Build first. |
| `npm run test:gpu-bridge` | Built-in KataGo with its network on WebGPU must check the GPU itself, stay on it, and agree with the same search on the CPU. Same conditions. On a computer with a GPU, `HEADED=1` also measures speed. |
| `npm run bench` | Time the MCTS search on WASM: 9x9 and 19x19 through the bundled network, and 19x19 through a stub network that answers instantly (the search's own cost per visit). `BENCH_OUT=f.json` records, `BENCH_BASELINE=f.json` compares, `BENCH_BACKEND=cpu` uses the pure-JS backend. Needs a model. |
| `npm run test:benchmark` | Add the [device benchmark page](device-benchmark.md) to the build and run it in Chrome: every engine must finish and give the CPU's answers. Build first. |
| `npm run bench:runtimes` | TensorFlow.js WASM against ONNX Runtime WASM in Chrome at equal threads, on the network exported to ONNX. Minutes; see [Runtime decision](runtime-decision.md). |
| `npm run fetch:model` | Ensure the small test network exists. `FETCH_KATRAIN_MODEL=1` also fetches the b18. |
| `npm run copy:tfjs-wasm` | Copy the TensorFlow.js WASM builds into `public/tfjs/`. |
| `npm run models:tiers` | Fetch, verify and halve the Balanced, Compact and Strong networks into `public/` so dev offers them (`MODEL_TIERS=balanced` skips the 98 MB source). |

CI runs `test:embedded` and `test:viewport`. Run the first after changes to the
built-in engine, the second after layout or board-sizing changes,
`test:responsiveness` after anything on a click path, and `test:analysis` after
search, worker or queue changes.

The browser checks drive Chrome over the DevTools protocol. Set `CHROME_PATH`
if Chrome is not in its default place. Viewport screenshots go to
`/tmp/web-katrain-viewport-check` (`VIEWPORT_SCREENSHOT_DIR` overrides); CI
uploads them on failure. `VIEWPORT_CPU_THROTTLE=6` slows the renderer.

Check a gate's exit code, not its output: `npm run verify | tail` reports
`tail`'s status.

## Writing tests

Test what code does, not how its source reads. A test that greps a file for a
call breaks when the code is moved and passes when it is wrong.

- **Logic:** import the module and call it.
- **Components:** start the file with `// @vitest-environment happy-dom` and
  use `@testing-library/react` (`render`, `fireEvent`, `act`). Mock
  `useGameStore` with a plain object when a component reads a slice of the
  store; `test/candidateMoveListClick.test.tsx` is the pattern. Markup alone
  can come from `renderToStaticMarkup` without a DOM.
- **Layout, real input and timing:** the browser checks (`scripts/lib/*-check.mjs`).

Reading a source file is right only for a rule about the code itself, such as
which modules may import which; say so in the test's name.

## Layout

| Path | Contents |
| --- | --- |
| `src/components/` | React UI: board, panels, dialogs, layouts. |
| `src/store/` | Game store, tree helpers, settings persistence, practice cards. |
| `src/engine/katago/` | The TensorFlow.js engine (model parser, graph, worker, search, board logic) and the clients for Built-in and Local KataGo. |
| `native/` | Build script and entry point of the built-in C++ engine; its output is in `public/native/`. |
| `src/utils/` | SGF, storage, library, analysis helpers, PWA, shortcuts, themes. |
| `src/i18n/` | Message catalogs and translator. |
| `public/` | Static assets, themes, models, service worker. |
| `scripts/` | Asset setup, browser checks, the Local KataGo bridge. |
| `test/` | Vitest tests; `test/helpers/` holds shared fixtures and the reference v7 input encoder. |

## Troubleshooting

**Model fetch fails.** Run `npm run fetch:model` and restart Vite. A custom URL
must allow fetches from the app's origin.

**The engine left WebGPU: "gave different results from WASM".** Before a
network runs on WebGPU the worker evaluates a few positions on both WebGPU and
WASM, at the board size in use and at batch 1 and the search's largest batch,
and compares them (`backendSelfCheck.ts`); a failure means this GPU computed the
network wrongly at those shapes, so the engine uses WASM. The console's
`[katago] webgpu self-check` line has the board size, batches, reference and
measured differences. Passes and failures are remembered per network, GPU,
board size and batch until the next app update; "remembered from an earlier
check" means a stored failure was reused. Clearing site data forgets them.

**Threaded WASM is unavailable.** `crossOriginIsolated` must be true. In
production the service worker provides it, so a first visit to a host without
the headers runs single-threaded.

**Stale production app.** Accept the in-app update prompt, or clear site data.
