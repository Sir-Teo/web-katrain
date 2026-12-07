# Docs

- [Architecture](architecture.md): how the UI, store, engine worker and storage
  fit together.
- [Engine](engine.md): model loading, backends, search, human-like play, Local
  KataGo, and how accuracy is checked.
- [Development](development.md): setup, every script, browser checks,
  troubleshooting.
- [Runtime decision](runtime-decision.md): TensorFlow.js against ONNX Runtime
  Web, measured; why the engine stays on TensorFlow.js for now, and what to
  measure on GPUs next.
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
| Engine | `src/engine/katago/client.ts`, `worker.ts`, `analyzeMcts.ts`, `modelV8.ts` |
| SGF, library, persistence | `src/utils/sgf.ts`, `library.ts`, `autoSave.ts` |
| PWA | `src/utils/pwa.ts`, `public/sw.js`, `vite.config.ts` |
