# Runtime decision

Spike for [#45](https://github.com/sir-teo/web-katrain/issues/45): should the
browser engine leave TensorFlow.js 4.22 for ONNX Runtime Web? This is about the
TypeScript engine; [Built-in KataGo](../native/README.md), now the default, uses
neither.

TensorFlow.js has had no release since 4.22 (October 2024); its WebGPU backend
never asks for `shader-f16` and has no graph capture. ONNX Runtime Web (1.31.1
here) is released about monthly and has WASM (SIMD, threads) and WebGPU
execution providers, the latter with IO binding and graph capture. The issue's
bar for migrating is 2x on target devices; this spike's bar for adding even an
opt-in ONNX path to the worker was 1.5x at equal threads on WASM.

## Answer

**Stay on TensorFlow.js for the next milestone. No ONNX path in the app yet.**

- On WASM, one thread, ONNX Runtime is level with TensorFlow.js on the bundled
  b6c96 (0.81x to 1.06x) and 1.04x to 1.42x faster on the b18 (Strong tier),
  over three runs in Node and Chrome.
  That b18 lead is how the export writes Mish, not the runtime: with Mish
  written the same way in the tfjs graph (1.16x faster by itself), the two are
  level on the b18 too (0.97x to 1.11x). Nowhere near 2x, and under the 1.5x
  bar for an opt-in path.
- Threaded WASM could not be measured fairly on this shared machine: neither
  runtime got faster from one thread to two. The threaded rows are reported,
  but they measure contention.
- ONNX Runtime's WASM runtime is a 3.8 MB gzipped download against
  TensorFlow.js's 0.14 MB.
- WebGPU, the only place ONNX Runtime has features TensorFlow.js lacks (fp16,
  graph capture, IO binding), needs a real GPU. With the exporter and the
  benchmark built here, that measurement is mostly a matter of running them on
  the devices; it is the decision to make next.

## What was built

- `src/engine/katago/onnxExport.ts` writes any parsed residual network (model
  versions 8 to 16, and 17 without transformer blocks) as an ONNX ModelProto,
  opset 17, with a hand-written protobuf encoder (no dependency). Same inputs
  and output layouts as `KataGoModelV8Tf`; NCHW inside; a batch norm that
  follows a convolution is folded into it (and into the global-pooling bias
  that joins it); symbolic batch and board size by default, fixed on request;
  Mish as `x * n / (n + 2)` with `n = e^x (e^x + 2)`, plain elementwise ops
  every execution provider has. The bundled b6c96 exports in about 40 ms
  (4.1 MB), the b18 in 0.4 s (105 MB). Nothing in the app imports it, so it is
  in no bundle.
- `test/onnxExport.test.ts` holds the export, run by ONNX Runtime's WASM
  backend, to KataGo and to the TensorFlow.js graph (below). It runs in
  `npm test`.
- `test/helpers/runtimeBench.ts`, run in Node by `test/runtimeBench.test.ts`
  and in Chrome by `npm run bench:runtimes`: the comparison below.
- `onnxruntime-web` 1.31.1 as a dev dependency, for those tests only.

Hugging Face's `kaya-go/kaya` (MIT) hosts ONNX KataGo networks, but only
b28c512 ones, an architecture none of the app's tiers use, so the app's own
networks were exported instead and compared like with like. No code or weights
from Kaya were used; its finding that Softplus falls back to the CPU on WebGPU
is why the export writes Mish without it.

## Equivalence

ONNX Runtime WASM against the TensorFlow.js CPU backend, which
`test/engineGolden.test.ts` pins to KataGo:

| Network | Check | Largest difference |
| --- | --- | --- |
| b6c96 | KataGo's recorded 5x5 output (`runNNOnTinyBoardTest`) | inside the golden test's bands (win rate 1e-3, policy and ownership 3 permille) |
| b6c96 | raw outputs, 19x19, 13x13 and 9x9, batches of 1 to 3 | logits 3.2e-5; move probabilities 2.4e-7, win/loss 3.1e-7, ownership 1.0e-6 |
| b18c384nbt | raw outputs, 9x9 and 5x5, batch 2 | logits 6.5e-5 (score head); probabilities 1.6e-6, ownership 2.3e-6 |
| random net | nested bottlenecks, dilation, metadata encoder, v15 pass head, Mish both ways, ReLU | inside the test's bands: logits 2e-4, probabilities 1e-5 |

That is float32 reassociation (folded batch norms, another convolution
algorithm): a thousand times inside what the WebGPU self-check accepts.

## Speed

**Method.** The same parsed network, the same inputs (`selfCheckInputs`) and the
same thread count. A timed run is what a search batch does: build the input
tensors, run every head (ownership included), read every output back to typed
arrays. The first run of each shape is discarded; then the runtimes alternate,
order swapped each round, for 3 to 15 rounds (or 20 s), and medians are
compared. ONNX Runtime gets `graphOptimizationLevel: 'all'`; TensorFlow.js is
the app's graph as it ships.

**Machine.** 4 vCPUs (Intel Xeon, 2.1 GHz), Chrome 158 headless, Node 22,
shared with other agents' builds and browser checks: load average 4 during the
Node runs and 8 to 12 during the Chrome ones. Alternating runs means a busy
spell slows both sides of a single-thread comparison about equally; treat
differences under about 10% as noise. No GPU, so WebGPU is not compared:
SwiftShader would time a CPU pretending to be one.

### One thread

Milliseconds per position, median; speed-up is tfjs time over ONNX Runtime
time, so above 1 means ONNX Runtime is faster.

| Network | Board | Batch | Node: tfjs | Node: ORT | Node speed-up | Chrome: tfjs | Chrome: ORT | Chrome speed-up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| b6c96 | 19x19 | 1 | 37.8 | 36.6 | 1.03x | 45.4 | 44.5 | 1.02x |
| b6c96 | 19x19 | 8 | 32.7 | 38.6 | 0.85x | 31.3 | 29.5 | 1.06x |
| b6c96 | 19x19 | 16 | 33.5 | 36.6 | 0.92x | 31.5 | 32.2 | 0.98x |
| b6c96 | 9x9 | 1 | 10.5 | 10.2 | 1.03x | 9.7 | 9.4 | 1.03x |
| b6c96 | 9x9 | 8 | 7.7 | 9.4 | 0.81x | 7.2 | 7.8 | 0.93x |
| b6c96 | 9x9 | 16 | 8.2 | 10.1 | 0.82x | 7.1 | 8.0 | 0.89x |
| b18c384nbt | 19x19 | 1 | 1319 | 1025 | 1.29x | 1143 | 814 | 1.40x |
| b18c384nbt | 19x19 | 8 | 1319 | 962 | 1.37x | 1153 | 845 | 1.37x |
| b18c384nbt | 19x19 | 16 | 1223 | 967 | 1.27x | 1167 | 820 | 1.42x |
| b18c384nbt | 9x9 | 1 | 277 | 246 | 1.12x | 266 | 222 | 1.20x |
| b18c384nbt | 9x9 | 8 | 302 | 251 | 1.20x | 259 | 207 | 1.25x |
| b18c384nbt | 9x9 | 16 | 257 | 234 | 1.10x | 255 | 217 | 1.17x |

The two environments agree, and a second Chrome run (batches 1 and 8) gave
0.86x to 1.03x on the b6c96 and 1.04x to 1.28x on the b18. On WASM the
search's batch is held to what finishes in 250 ms (`adaptiveBatch.ts`), so
these are the batches it uses: about 8 for the b6c96 at 19x19, and 1 for the
b18.

### Like for like: Mish

The b18 lead is mostly Mish. Profiled on tfjs WASM (b18, 9x9, batch 4),
convolution is 69% of the time and Mish's Softplus and Tanh kernels 26%; on
the b6c96, which uses ReLU, convolution is 93%, and in ONNX Runtime 95%
(`FusedConv` and `Conv`). The export writes Mish as exp ops because ONNX
Runtime's Softplus is slow too: with `softplus` Mish, ONNX Runtime ran the b18
at 9x9 batch 8 in 299 ms per position, against 247 ms with `exp` (tfjs took
301 and 280 ms in those two runs).

The same rewrite in TensorFlow.js (a scratch copy of `modelV8.ts`; outputs
within 1e-6 of the shipped graph) ran that case 1.16x faster than the shipped
graph, interleaved in one process: 2155 ms to 1866 ms a batch. Benchmarked
against ONNX Runtime as above (Node, one thread), the rewritten graph leaves
the runtimes level on the b18; this is the gap that is the runtimes
themselves:

| Board | Batch | tfjs, exp Mish (ms/pos) | ORT (ms/pos) | Speed-up |
| --- | --- | --- | --- | --- |
| 19x19 | 1 | 994 | 893 | 1.11x |
| 19x19 | 8 | 970 | 916 | 1.06x |
| 9x9 | 1 | 254 | 251 | 1.01x |
| 9x9 | 8 | 226 | 233 | 0.97x |

The app's graph has since taken that rewrite (`mish` in `modelV8.ts`), so the
b18 lead above is gone from the shipped engine too.

### Threads

Chrome, both runtimes in the same worker set-up, under cross-origin isolation.
These rows do not measure the runtimes: on this machine neither got faster
from one thread to two (b18 19x19 batch 1: tfjs 1143 ms at one thread, 1483 to
1656 ms at two; ONNX Runtime 814 ms, 955 ms), because other agents held the
cores. They are here so that nobody needs to repeat them on a shared machine.

| Network | Board | Batch | Run | tfjs ms/pos | ORT ms/pos | Speed-up |
| --- | --- | --- | --- | --- | --- | --- |
| b6c96 | 19x19 | 1 | 1 / 2 | 86.8 / 118.4 | 56.6 / 70.8 | 1.53x / 1.67x |
| b6c96 | 19x19 | 8 | 1 / 2 | 45.2 / 39.6 | 46.8 / 36.9 | 0.97x / 1.07x |
| b6c96 | 9x9 | 1 | 1 / 2 | 71.6 / 53.1 | 21.5 / 16.4 | 3.33x / 3.23x |
| b6c96 | 9x9 | 8 | 1 / 2 | 13.8 / 14.7 | 11.5 / 13.5 | 1.20x / 1.09x |
| b18c384nbt | 19x19 | 1 | 1 / 2 | 1656 / 1483 | 955 / 955 | 1.73x / 1.55x |
| b18c384nbt | 19x19 | 8 | 1 / 2 | 1165 / 1562 | 1136 / 1035 | 1.03x / 1.51x |
| b18c384nbt | 9x9 | 1 | 1 / 2 | 596 / 663 | 379 / 549 | 1.57x / 1.21x |
| b18c384nbt | 9x9 | 8 | 1 / 2 | 393 / 374 | 457 / 546 | 0.86x / 0.69x |

Two threads, two runs, load average 8 to 12. Batches of 16 went the same way
as batches of 8 (0.74x to 1.13x).

Two things in them are worth following up on real devices:

- At batch 1, TensorFlow.js suffered more from the contention than ONNX
  Runtime did: on the b6c96 at 9x9 its fastest run took 8.4 ms and its median
  53 ms, against 10.4 and 16.4 ms. A browser tab competes for cores too (the
  page, other tabs), and on WASM the b18 runs at batch 1.
- Asked for 4 threads on this 4-vCPU machine, TensorFlow.js started 2
  (`getThreadsCount()`), while ONNX Runtime was given 4. The 4-thread run was
  therefore not at equal threads and is left out. The app asks for cores minus
  two, up to 8 (`utils/workerThreads.ts`); whether tfjs honours that on an
  8-core machine is worth checking, since it bounds the engine on every
  desktop.

## Costs besides speed

| | TensorFlow.js WASM | ONNX Runtime Web WASM |
| --- | --- | --- |
| Runtime download (threaded SIMD build) | 0.44 MB, 0.14 MB gzipped | 14.8 MB, 3.8 MB gzipped |
| WebGPU | in the tfjs chunk | another build of the runtime: 29.5 MB, 7.0 MB gzipped (JSEP) |
| Network set-up | tensors from the parsed weights | export (0.04 s b6c96, 0.4 s b18) + session (0.4 s, 1.1 s; Node) |
| Peak memory at load | the weights | the weights plus the serialized model (105 MB for the b18) until the session exists |

ONNX Runtime's WASM file alone is as large as the bundled network, gzipped.

## Recommendation for the next milestone

1. **Do not migrate, and do not ship an ONNX path for WASM.** Single-thread
   ONNX Runtime is level on ReLU networks, and on Mish ones once Mish is
   written the same way (within about 10%), for 3.7 MB more download.
2. **Take the cheap TensorFlow.js wins.** Done: Mish as `x * n / (n + 2)`,
   `n = e^x (e^x + 2)`, 1.16x on the b18 on WASM (9x9, batch 8), outputs within
   1e-6. Left: folding batch norms into the convolutions before them, as the
   export does, is worth at most about 5%
   (elementwise ops are 6% of the b6c96's tfjs time) and can use
   `tf.fused.conv2d` with a bias and ReLU.
3. **Check threads on real multi-core devices** before trusting either
   runtime's threading: how many threads tfjs actually starts against what the
   app asks for, and both runtimes' batch-1 latency at 2, 4 and 6 threads with
   the page busy. If ONNX Runtime's batch-1 lead under load holds up there
   (1.5x or more on the b18), that is the case for an opt-in WASM path, and
   this spike's exporter and tests are most of it.
4. **Decide WebGPU on real GPUs** (next section). That, not WASM, is where
   ONNX Runtime could clear 2x.
5. **LiteRT.js: not yet.** Its CPU path is built on XNNPACK, as tfjs WASM's
   is, so expect parity there; its GPU path would need a TFLite (FlatBuffers)
   exporter, a larger job than this one. Revisit only if ONNX Runtime's WebGPU
   disappoints.

If WebGPU does clear the bar, the app-side work is: an evaluator interface in
the search (today `analyzeMcts.ts` takes `KataGoModelV8Tf` and tfjs tensors;
it needs `evaluate(spatial, global, batch, size) -> Promise<NetOutputs>`),
then a lazily imported ONNX evaluator in the worker built from
`exportKataGoOnnx`, behind the backend setting.

## What must be measured on real GPUs

On each device: TensorFlow.js WebGPU as shipped, against ONNX Runtime's WebGPU
execution provider with the exported network in fp32; in fp16 where the
adapter has `shader-f16` (weights stored as float16 with casts at the inputs
and outputs: an exporter option to add); and with graph capture
(`enableGraphCapture`, which needs fixed shapes: `boardSize` and `batchSize`
in the export options, one session per batch size) and outputs left on the GPU
(`preferredOutputLocation: 'gpu-buffer'`).

- **Devices.** An Intel or AMD integrated laptop GPU, an Apple M-series Mac
  (Chrome, and Safari 26), a discrete NVIDIA or AMD desktop GPU, an Android
  phone (Adreno and Mali) in Chrome. The issue's 2x is on these, not on the
  fastest one.
- **Networks and shapes.** b6c96, the Balanced b10c128 and the Strong b18; 19x19
  and 9x9; batches 1, 8, 16, 32, 64, since the search's batch grows to what
  fits in 250 ms.
- **Numbers.** Steady-state milliseconds per position; first-run time per
  shape (shader compilation); session creation; time to read results back; GPU
  memory; and visits per second of a real search, which is what the user
  feels.
- **Correctness.** Every node on the WebGPU provider (session log at verbose
  level: no CPU fallback), and the outputs inside `backendSelfCheck.ts`'s
  bands against the CPU on every device, fp16 included.
- **Cost.** The WebGPU build of ONNX Runtime is 7.0 MB gzipped, on top of
  whatever stays for WASM.

The [device benchmark page](device-benchmark.md) takes the first of these on any
device that opens it: both runtimes in fp32, batches 1 to 32, checked against
the CPU.

Migrate only if a search runs at least 2x the visits per second on those
devices and every one of them passes the self-check.

## Reproducing

```sh
# Equivalence (part of npm test)
npx vitest run test/onnxExport.test.ts

# Node, one thread (tfjs WASM has no threads in Node)
RUNTIME_BENCH=1 RUNTIME_BENCH_MODELS=public/models/katago-small.bin.gz,/path/to/b18.bin.gz \
  npx vitest run test/runtimeBench.test.ts --reporter=verbose

# Chrome, threaded, in a module worker under cross-origin isolation
RUNTIME_BENCH_MODELS=public/models/katago-small.bin.gz,/path/to/b18.bin.gz \
  RUNTIME_BENCH_THREADS=1,2,4 npm run bench:runtimes
```

Both take `RUNTIME_BENCH_SIZES`, `RUNTIME_BENCH_BATCHES` and
`RUNTIME_BENCH_OUT=rows.json`; the Node one also `RUNTIME_BENCH_STATIC=1`
(fixed shapes in the export; no difference on WASM) and
`RUNTIME_BENCH_MISH=softplus`. Each row also records the fastest run of each
runtime, the better statistic when the machine is busy. The b18 is
`kata1-b18c384nbt-s9996604416-d4316597426`, the Strong tier's source
(`FETCH_KATRAIN_MODEL=1 npm run fetch:model`).
