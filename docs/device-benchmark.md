# Device benchmark

`/benchmark/` on the deployed site (<https://sir-teo.github.io/web-katrain/benchmark/>)
measures the engines on the machine that opens it. It exists because the
decision between TensorFlow.js and ONNX Runtime on a GPU
([Runtime decision](runtime-decision.md)) needs numbers from real GPUs, and the
machines this project is built on have none.

The page sends nothing. It ends with the results as text, and a link that opens
a GitHub issue with that text filled in for the person to read and submit.

## What it measures

All on 19x19, for the Quick network, Strong unless unticked, and Compact (a
transformer) when ticked:

| Row | Meaning |
| --- | --- |
| Built-in KataGo, CPU | Visits a second of a real search by the default engine: 24 positions side by side as "Review game" takes them (batch = threads), then one position alone (batch 1). |
| TensorFlow.js, WebGPU | Network evaluations a second of the runtime the app ships, at batches 1, 8, 16 and 32, outputs read back. |
| ONNX Runtime, WebGPU | The same positions through the network exported by `onnxExport.ts`, fp32. Not for Compact: the export has no transformer blocks. |

"Start" is the time from the parsed network to its first answer, shaders
included. "Outputs" compares the GPU's answers with the CPU's, inside the bands
of `backendSelfCheck.ts`; anything but `match` rules that runtime out on that
device, however fast.

The two GPU rows compare with each other. They do not compare directly with the
CPU row, which is a whole search and not just the network.

It does not cover everything the runtime decision asks for: fp16, graph
capture, outputs left on the GPU, 9x9 and batch 64 are not measured, and nor is
a real search on ONNX Runtime, which has no search built on it. Its use is to
show whether the network alone is near the 2x that a migration needs. If it is
not, the rest need not be built.

## Building it

`scripts/build-benchmark.mjs` adds the page to a finished build, and the Pages
workflow runs it. It is apart from the app's own build because it carries ONNX
Runtime (29 MB), which the app neither links nor precaches.

```sh
npm run build
npm run test:benchmark   # adds the page to dist/ and runs it in Chrome
npm run preview          # then open /benchmark/index.html
```

In CI the GPU is SwiftShader, a processor pretending to be one: the check there
is that every engine finishes and agrees with the CPU, never the speed.

## Results

None from real GPUs yet. Add a row per device here from the issues people open.
