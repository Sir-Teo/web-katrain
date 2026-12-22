# Docs

- [Architecture](architecture.md): how the UI, store, engine worker and storage
  fit together.
- [Built-in KataGo](../native/README.md): the C++ engine in WebAssembly, the
  default: settings, speed, build, and its comparison with desktop KataGo.
- [Engine](engine.md): the TensorFlow.js engine, Local KataGo, human-like play,
  reviews, and how accuracy is checked.
- [Comparing with KataGo](katago-parity.md): the TensorFlow.js engine measured
  against native KataGo.
- [Play it out](play-it-out.md): the review exercise, what it counts and stores.
- [Player test](player-test.md): how to watch someone review a game, with a
  result sheet.
- [Development](development.md): setup, every script, browser checks,
  troubleshooting.
- [Runtime decision](runtime-decision.md): TensorFlow.js against ONNX Runtime
  Web, measured; why the TypeScript engine stays on TensorFlow.js, and what to
  measure on GPUs next.
- [Device benchmark](device-benchmark.md): the page that takes those GPU
  measurements on anyone's machine.
- [Deployment](deployment.md): static hosting, base paths, headers, model tiers,
  the service worker.
- [Translations](translations.md): the message layer, what is translated, and
  review status.
- [Gates and parity](parity.md): where each check runs, compared with the
  sibling apps [web-chess](https://github.com/Sir-Teo/web-chess) and
  [web-xiangqi](https://github.com/Sir-Teo/web-xiangqi).

## Source map

| Area | Main files |
| --- | --- |
| App shell | `src/main.tsx`, `src/App.tsx`, `src/components/Layout.tsx` |
| State | `src/store/gameStore.ts`, `gameTree.ts`, `settingsPersistence.ts`, `src/types.ts` |
| Built-in engine | `src/engine/katago/embeddedEngine.ts`, `embeddedWorker.ts`, `native/build.py` |
| TensorFlow.js engine | `src/engine/katago/client.ts`, `worker.ts`, `analyzeMcts.ts`, `modelV8.ts` |
| SGF, library, persistence | `src/utils/sgf.ts`, `library.ts`, `autoSave.ts` |
| PWA | `src/utils/pwa.ts`, `public/sw.js`, `vite.config.ts` |
