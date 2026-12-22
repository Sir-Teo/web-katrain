# Built-in KataGo

Open **Settings → AI/Engine → Engine → Built-in KataGo**. This runs the
[upstream C++ engine](https://github.com/lightvector/KataGo/tree/0dc9b4d84cb0f48deac406c6cd97acc532fb0185)
locally with Eigen on the CPU. The model selector controls the network.
The bundled b6 is small enough for an offline installation. Playing strength
and speed depend on weights, hardware and the search budget.

## Which settings to use

| Goal | Setting | Behavior |
| --- | --- | --- |
| Compare a position to a desktop reference | Reference search | One search thread, one analysis worker, fixed seed and symmetry, one view, no root noise, NN cache or evaluation cache. Analysis runs to the visit cap. Stop still cancels a search. |
| Interactive analysis | Parallel search | Threads chosen for the device by default (two fewer than its cores, from two to eight, two where the browser reports under 4 GB of memory), or a fixed number from one to eight. NN cache enabled. Honors time and visit limits. Thread scheduling and symmetry choices can change results. |
| Try the GPU | Parallel search, Use the GPU (experimental) | The same C++ search with its network on WebGPU. See [below](#the-network-on-the-gpu). |
| Replay Japanese cleanup | Allow territory cleanup phases | Lets the analysis engine enter encore during replay. Off matches the default KataGo JSON protocol. |
| Let KataGo choose moves | Use KataGo genmove | Full strength, human, handicap and anti-mirror strategies use GTP. The AI move time cap still applies in reference mode. A per-side game budget sends absolute time and remaining clock. |
| Special rules, clocks or reports | KataGo console | Sends raw JSON lines or GTP commands to an independent engine instance. Load current position copies the game into the input. Edit and run it to inspect rules, scores, search or clock behavior. The commands never change the displayed game. |
| TensorFlow.js and browser GPU | Browser | Uses the separate TypeScript implementation. This path retains its own approximations and rejects unsupported pass-alive and atari model options. |
| Desktop backends and hardware | Local KataGo | Connect to an installed engine and use its own models and backend. See [bridge instructions](../docs/engine.md#local-katago). |

New isolated browser profiles use parallel search. Existing choices stay
saved, except that two threads, the old default, becomes automatic once.
The built-in engine requires a secure context, cross-origin isolation,
WebAssembly SIMD, exception handling and shared memory. On a static host
without COOP/COEP headers, open the engine settings and choose **Reload
to enable shared memory** after the service worker activates. Save the
game before reloading. A saved engine choice is kept, so select
**Built-in KataGo** after reloading if another engine was previously
saved. An unsupported first visit uses the Browser option. A failed C++
model load or GTP move reports an error. Pick another engine explicitly
to change paths.

## What is native

The Emscripten worker starts KataGo's own analysis or GTP command loop on
a pthread. The board, history, rules, graph, neural features, model parser,
Eigen inference, search, time management and reporting come from that build.
The TypeScript adapter translates records, budgets and results. The app
retains the game tree, square editor, interactive scoring UI, teaching
strategies and grading. For rectangular positions, open **Rectangular board** under
Built-in KataGo or Local KataGo. Pick two dimensions from 2 through 19,
or open an SGF with setup at the root. Play stones, pass, move along the
timeline or analyze any turn. Each numbered point on the grid matches a
move in the results. Select either to play the move. With a keyboard, Tab
to the board, move with the arrows and play with Enter or Space. Use the
expand button for larger touch targets on a phone. Fit mode adjusts to the
available space as you resize or rotate the screen.

The study shows live visit counts during a long search. It keeps its own
engine ready for 30 seconds after a result, so you can analyze the next
turn without reloading the network. Closing the study or changing engines
releases it immediately. Playing or reviewing another move during a search
cancels that search.

Playing from an earlier turn replaces the rest of the line. **Restore
previous line** recovers the last line you replaced, including after opening
a different SGF or starting a new board. The main game stays unchanged.

The study survives closing Settings in the same tab. Choose **Download SGF**
before reloading or closing the page. The SGF contains the
initial stones, player, rules, komi, handicap and moves through the current
turn. Annotations, variations and analysis are omitted. The editor checks
ordinary captures, suicide and ko. Use the console for territory encore
and other special game states.

The web worker can send new requests and cancellation while search is
running. An edit starts a new setup segment. Within a segment the app rejects
a truncated move replay for built-in analysis or move generation. A
continuing GTP line can reuse its subtree. Undo or a different branch causes
a reset and replay. A canceled genmove discards the session. Idle GTP
sessions release memory after five minutes. Analyses and GTP use separate
workers. Large networks in both workers, a human network, or an additional
console can consume substantial memory. Each module has a 2 GiB heap limit.

KataGo networks in binary and text format, with or without gzip, use the
native loader. The app's mixed half-precision tiers are expanded to regular
binary arrays before loading. This preserves the stored half values, so
compare with the **same expanded weights**. A full-precision download has
more information. Remote URLs require the host to allow cross-origin reads.
Upload a local file if a remote service blocks browser fetches.

Extra search options accept one numeric, boolean or player setting per line.
The [allowlist](../src/engine/katago/embeddedConfig.ts) excludes includes,
filesystem directives, thread pool sizes and internal parameters. The
engine validates values. The selected mode and per-query controls take
precedence over startup options. GTP-only options include pondering and
resignation. Human exploration settings require the human model. The
console accepts the unmodified [analysis protocol](https://github.com/lightvector/KataGo/blob/0dc9b4d84cb0f48deac406c6cd97acc532fb0185/docs/Analysis_Engine.md)
and [GTP extensions](https://github.com/lightvector/KataGo/blob/0dc9b4d84cb0f48deac406c6cd97acc532fb0185/docs/GTP_Extensions.md).
File commands see only the worker's virtual filesystem. Press **Ctrl+Enter**
or **⌘+Enter** to run the input. Switching between GTP and JSON keeps each
draft while the console is mounted and starts a fresh session. Closing the
panel stops its worker. For example, load a position in GTP mode, then append

```text
kata-get-rules
kata-time_settings byoyomi 300 30 5
time_left B 250 0
kata-set-params {"maxVisits":128}
genmove B
final_score
```

Use the side to play for that position. GTP also supports Canadian and
Fischer clocks, analysis, undo and stopping. The regular AI clock UI sends
absolute time. Read all output through the console for fields beyond those
displayed in the review.

## Speed

Nearly all of a search is the network, and nearly all of the network is one
matrix kernel. Three things set how fast it runs.

- **Kernel shape.** Eigen sizes its kernel from the pointer width, which on
  32-bit WebAssembly gives two rows where the engine underneath has registers
  for five. The build widens a private copy of KataGo's kernel to five.
- **Multiply-add.** `katago-relaxed.wasm` is the same program with that kernel
  using relaxed SIMD's fused multiply-add. A browser that validates the
  instruction loads it for parallel search; others, and reference search
  always, load `katago.wasm`. Fused rounding differs in the last bits, so
  values can move by about 0.000001. If the relaxed module fails to load, the
  worker falls back to the other.
- **Board size.** KataGo pads every position to the size its network buffer was
  opened at. The app opens it at the size on screen and reopens it when that
  changes: at once for a larger board, after five seconds for a smaller one.

Measured in Node on a shared 4-vCPU x86-64 machine, one search thread, with
runs of the two builds interleaved. "Before" is the two-row kernel with a
19x19 buffer:

| Network | Board | Visits a second, before | After |
| --- | --- | --- | --- |
| b6 (Quick) | 19x19 | 77 | 122 (1.6x) |
| b6 (Quick) | 13x13 | 84 | about 200 (2.4x) |
| b6 (Quick) | 9x9 | 82 | about 330 (4x) |
| b18 (Strong) | 19x19 | 2.6 | 3.3 (1.3x) |

The machine's load moves these: earlier runs of b6 at 19x19 gave 1.3x to 1.5x.
Without multiply-add the wider kernel alone gave 1.1x at 19x19; the rest of
the gain on small boards is the buffer.

Starting the engine matters too: a first analysis, another network and a larger
board each wait for it. The network is unpacked as it downloads, while the
module compiles beside it. In the module, the build removes work that KataGo's
command line can afford and a page cannot: reading the file 4 KB at a time
across threads, hashing it, evaluating a board to warm up, trying 100,000 names
of an option the app never sets, and writing the convolution weights in an order
that defeats the cache. None of it changes a result.

Medians in headless Chromium on the same machine, two threads, from starting the
worker to the first evaluated position:

| Network | Before | After |
| --- | --- | --- |
| b6 (Quick), cached | 459 ms | 206 ms |
| b6 (Quick), first visit at 20 Mbit/s | 2.8 s | 1.8 s |
| b18 (Strong), cached | 4.5 s | 1.5 s |

The same machine and threads in other browsers. Later starts reuse the compiled
module:

| Browser | b6 later starts | b18 starts | b18 visits a second |
| --- | --- | --- | --- |
| Chromium 158 | 0.2 s | 1.7 s | 4.5 |
| Firefox 162 | 0.25 s | 2.1 s | 3.9 |
| WebKitGTK 2.52 | 0.5 to 0.7 s | 2.5 s | 2.5 |

WebKit has no relaxed SIMD, so it runs `katago.wasm`. WebKitGTK is Safari's
engine on Linux, not Safari, and needed `JSC_useSharedArrayBuffer=1` for the
memory threads share, which Safari turns on for an isolated page. ARM devices,
phones and Safari itself have not been measured.

## The network on the GPU

**Experimental and off by default.** With **Use the GPU** on, the search stays
in C++ and only the network moves, to the TensorFlow.js WebGPU model the
Browser engine uses. The parts are `gpu.cpp` here, and `gpuBridge.ts` and
`gpuBridgeWorker.ts` in `src/engine/katago/`.

- **How a batch travels.** The Eigen backend's `getOutput` offers each batch to
  the GPU first. A network thread writes the addresses of its inputs and
  outputs into shared memory, sends the module's worker a message that is
  passed on to the GPU worker, and sleeps on a futex. The GPU worker reads the
  inputs, writes the answers in place and wakes it. Both sides lay tensors out
  the same way. Nothing in C++ waits for a JavaScript promise, so this needs
  neither Asyncify nor JavaScript Promise Integration.
- **Checked by KataGo.** The CPU network stays loaded. The first batch of each
  size (1, 2, 3-4, 5-8, 9-16) has up to two rows evaluated on both, with the tolerances of
  `backendSelfCheck.ts`, before the GPU's answer is used.
- **When it fails.** On a mismatch, a lost device or no answer in time, the
  batch in hand and all later ones run on the CPU, so the search completes. The
  next search starts an engine set up for the CPU, and the status says why. A
  position on a board smaller than the engine was opened for also runs there.
- **Batches.** A GPU needs many positions at once. 32 search threads and one
  network thread feed batches of up to 16. A query gets one thread per eight
  visits, up to those 32, or its share of them when several positions are
  searched together.

The thread counts come from a stand-in for a GPU: real answers from
TensorFlow.js WASM, held back to 60 ms plus 10 ms a position, one batch at a
time (b6, 9x9, one position, 300 visits; full batches would be 73 a second):

| Search threads | Network threads | Mean batch | Visits a second |
| --- | --- | --- | --- |
| 16 | 1 | 8.1 | 45 |
| 16 | 2 | 5.3 | 40 |
| 32 | 2 | 10.6 | 60 |
| **32** | **1** | **14.3** | **69** |

What is verified, and what is not: `npm run test:gpu-bridge` runs this in
Chrome on SwiftShader, a software GPU. The network's answers match the CPU's to
about 1e-6 there. Making the stand-in fail, or answer wrongly, part way through
a search moved it to the CPU and it finished with the same evaluation. **No
speed has been measured on a real GPU.** To do that, run the
`benchmark/` page of a deployed build, or on a computer with a GPU:

```sh
npm run build && HEADED=1 BOARD=19 VISITS=800 npm run test:gpu-bridge
```

Costs: a second copy of the network in GPU memory, 4 MB of stack for each extra
thread, and a slower start, because the GPU is made ready first.

## Memory and shutdown

The Strong network's weights are 100 MB as float32 and four times that once
prepared for the 3x3 convolutions. The build frees each layer's file weights as
it prepares them, and stores a prepared layer in 36 pieces that fit the space
this leaves. In Node, that network with four threads peaks at 750 MB for the
whole process instead of 840 MB.

An engine is one worker and the threads it started. Ending it asks KataGo to
exit and terminates the worker once it has, or after three seconds. WebKit
needs this: it does not stop the sleeping threads of a terminated worker, so
each engine ended that way kept its memory. Five restarts of the Strong network
reached 4 GB there and then hung; they now stay under 300 MB. Closing the input
would not be enough: GTP chooses a move on the thread that reads its input. The
build therefore gives `entry.cpp` a `katago_stop`, which every search checks
between playouts.

WebKit also loses some of the wake-ups that Emscripten's threads send each other
with `Atomics.waitAsync`, which hung about one start in three. The build makes
the loader use messages instead.

## Build

The checked-in loader and modules under `public/native/` are sufficient for
`npm run build`. To rebuild them, use Python 3.10+, Git, Emscripten 4.0.21
with its zlib port, and Eigen 3.4.0. The reference build used the Debian
`libeigen3-dev` 3.4.0-4 headers. Activate the Emscripten SDK, then run

```sh
export EIGEN_INCLUDE=/usr/include/eigen3
npm run build:native
npm run build
npm run test:embedded
npm run test:offline
```

The builder fetches a pinned checkout in `.external/native/KataGo` if absent.
Set `KATAGO_SRC` to reuse a clean local checkout. `JOBS` controls concurrent
compilers. The build compiles the dependencies of both commands and supplies a
browser stdin queue and the original version functions. It disables an x86
inline-assembly workaround in a private copy of Eigen. It edits private copies
of a few KataGo files for speed, and links the program a second time with
relaxed SIMD, as [Speed](#speed) describes; `native/build.py` explains each
edit and stops if the upstream text it expects has changed. Both links must
produce the same loader. It also makes the order of the two search seed draws
in analysis.cpp explicit to match the GCC x86-64 desktop build. The expression
has unspecified operand order in C++. This matters for human-policy sampling
even with fixed seeds. The build also compiles a private copy of the Emscripten
4.0.21 proxy runtime. It signals completion and cancellation while holding the
synchronous context lock. Otherwise a caller can reclaim the context before
notification, causing an intermittent unaligned atomic access on startup. Pass
`--stress` to the comparison script for 32 additional cold launches of both
protocols. Upstream and SDK checkout files stay untouched. [Licenses and
sources](../public/native/NOTICE.txt).

## Reproduce the comparison

Build a separate desktop GCC Eigen binary at the same revision. Use the
unmodified upstream source and the normal Release configuration, without
native architecture or floating-point optimizations beyond the defaults.

```sh
export KATAGO_SRC="$PWD/.external/native/KataGo"
cmake -S "$KATAGO_SRC/cpp" -B .external/desktop -DUSE_BACKEND=EIGEN -DCMAKE_BUILD_TYPE=Release
cmake --build .external/desktop --parallel 2
export KATAGO_BINARY="$PWD/.external/desktop/katago"
export PARITY_OUTPUT="$PWD/.external/comparison"
npm run test:parity -- --full
```

These commands check `katago.wasm`. Add `--relaxed` to check
`katago-relaxed.wasm` against the same tolerances.

The short run compares 15 searches and an 18-command GTP game. The full
run compares 611 searches including both cache settings on a 232-position
line, deep searches through 5,000 visits, endgames, passes, cleanup, b10,
transformer inputs and a modified v17 scoring flag. These are repeated
conditions on overlapping positions. The script generates each query from
[test fixtures](../test/fixtures/embedded.jsonl), records the effective
configuration and raw replies, and fails on any first move, first-move visit
count, top PV or legal-policy mask mismatch. Lead tolerance is 0.0001 points.
Win probability and ownership tolerances are 0.00001. The GTP transcript
must be identical. The browser check independently exercises real workers
and the AI button on the built site. It does not replay all 611 queries.

Optional `KATAGO_B18` and `KATAGO_HUMAN` paths add one two-network JSON
search, human policy comparison and a second GTP game. Use the b18 and
Human SL networks from [modelDefaults.ts](../src/engine/katago/modelDefaults.ts).
No optional weights are packaged in this repository.

The comparison tests CPU search at a fixed budget. It does not measure Elo,
physical mobile performance, equal-clock strength, desktop GPU throughput,
or every legal Go history. CUDA, OpenCL, TensorRT, ONNX, training and
distributed contribution tools are outside this WebAssembly build.

## Timed CPU matches

With the desktop binary above, run the following from the project root.

```sh
KATAGO_BINARY="$PWD/.external/desktop/katago" node scripts/match-native.mjs 0.2 > matches.jsonl
```

The argument is the time cap in seconds per move. Both GTP engines use
one CPU search thread with the bundled b6 model and no pondering or
resignation. Four 9×9 openings are played with both color assignments,
Tromp–Taylor rules and 7.5 komi. Each side must accept every move and
agree on the final score after two passes. The output records all moves,
elapsed milliseconds for each generated move, results and a summary.
The WASM player runs in Node. These eight games exercise clocked play
and scoring. A strength comparison needs a larger sample across time
controls and board sizes on the target hardware.
