# Web KaTrain

A Go study app in the browser, after [KaTrain](https://github.com/sanderland/katrain).
The [built-in KataGo engine](native/README.md) runs the upstream C++ code on
your device using WebAssembly. The app also offers a TensorFlow.js engine
and a connection to desktop KataGo. It installs as an offline PWA.

**Live app:** https://sir-teo.github.io/web-katrain/

## Features

**Analyze**

- Hints, principal variations, ownership, policy, win rate and score lead, with
  a Candidates list (rank, quality, points lost, visits) beside the board.
- "Review game": a shallow pass over every move fills the graph and the report,
  then the key moves are searched deeper and the guided review opens on them
  ([Review game](docs/engine.md#review-game)). The board offers it when a game
  is loaded from an SGF. In the Simple layout it is the one way into analysis.
  With KataGo's human network on, it favours
  [mistakes for your level](docs/engine.md#mistakes-for-your-level).
- KataGo's [9x9 opening book](docs/engine.md#9x9-opening-book): best moves and
  what the others cost, at once and offline.
- Quick, fast and full-game analysis; KaTrain-style move quality, with "Only
  move" and "Miss" labels judged at your level; game reports with printable
  diagrams ([how accuracy is computed](docs/engine.md#game-report-accuracy));
  and a swing map of what each move changed.
- "Play elsewhere?" values a move by re-evaluating after a pass; "Play on from
  here" branches the game against the engine.
- Drill your mistakes, and keep missed positions as spaced-repetition practice
  cards.
- [Play it out](docs/play-it-out.md) lets you choose your side, try a move from
  a reviewed game, answer a realistic reply and compare the lines. Save the
  position for tomorrow or follow your progress in Practice.
- A playing-level estimate from KataGo's human network, stated with its
  measured accuracy.

**Play and study**

- KaTrain AI strategies: `default`, `rank`, `scoreloss`, `policy`, `weighted`,
  `pick`, `local`, `tenuki`, `territory`, `influence`, `jigo`, `simple`,
  `settle`, `handicap` and `antimirror`, each with KaTrain's strength estimate;
  and `human`, which samples KataGo's human network at a chosen rank
  ([Human-like moves](docs/engine.md#human-like-moves)). Policy bots reply at
  once; searching bots think for their own time, set in Settings → AI
  ([AI move budget](docs/engine.md#analysis-modes-and-ai)).
- Teach mode, clocks, manual scoring, and every square board size from 2x2 to 19x19.
- Japanese, Korean, Chinese, AGA, New Zealand, Tromp-Taylor and Ancient Chinese
  rules in the engine inputs, legality (superko, suicide) and scoring.
- Move trees with variations, notes, setup stones and markup; lessons, a
  score-estimation quiz, a tournament ladder, tsumego framing and a pro game
  library.

**Load and save**

- SGF by file, paste, drag and drop or Online-Go URL, honoring charset
  declarations, plus GIB and NGF files and positions from a photo or text diagram.
- **Paste SGF / OGS** previews the final position of a pasted game, share link,
  or text diagram. For collections, it previews the first game. Large studies
  skip the preview. Press Ctrl+Enter or ⌘+Enter to open.
- Export as SGF, share link, PNG, printable kifu or text diagram.
- An IndexedDB library with folders and ZIP backup, and auto-save with crash
  recovery.

**Everywhere**

- Desktop and phone layouts, Simple and Pro presets, themes, keyboard
  shortcuts, command palette, gamepad and haptics.
- English, with draft Chinese, Japanese and Korean for the main screens
  ([Translations](docs/translations.md)).
- The production service worker precaches the app shell, both engine workers,
  the KataGo C++ module (the relaxed SIMD build where the browser has that),
  the default model, the default board's images and the one TensorFlow.js WASM
  build this deployment can run offline
  ([Deployment](docs/deployment.md#service-worker-and-offline-cache)).

## Quick start

Use Node.js 24 or newer:

```sh
npm install
npm run dev
```

`npm run verify` runs every code check CI runs (typecheck, test typecheck,
lint, tests, build). [Development](docs/development.md) lists every script.

## Models

The bundled network is a 3.8 MB test net: quick to load, not strong. "Review
game" offers to download Strong first, because its mistakes list is more
reliable ([measured](docs/engine.md#which-network-reviews)). Settings →
**Network** offers four tiers:

| Tier | Network | Download |
| --- | --- | --- |
| Quick | `g170-b6c96` (bundled) | 3.8 MB |
| Balanced | `g170e-b10c128` | 5.6 MB |
| Compact | `kata1-tf2-b10c384-s2941M-d5872M`, a transformer | 19 MB |
| Strong | `kata1-b18c384nbt-s9996604416-d4316597426` | 49 MB |

Compact reviews about as well as Strong, with a few more false alarms
([measured](docs/engine.md#which-network-reviews)). It needs less memory but is
[slower without a GPU](docs/engine.md#transformer-nets-model-version-17).
All but Quick are served from this site, checked against pinned hashes
and stored in half precision. The picker estimates each tier's speed on your
device. You can also load any KataGo `.bin` / `.bin.gz` (model versions 8–17,
including [transformer nets](docs/engine.md#transformer-nets-model-version-17))
by URL or upload, up to 128 MB.

For native speed, [Local KataGo](docs/engine.md#local-katago) connects the app
to KataGo installed on your computer through `scripts/katago-bridge.mjs`.

New profiles use **Built-in KataGo** where the browser can run it; an engine
already chosen is kept. **Settings → AI/Engine** switches engines and offers
**Reference search** for single-threaded, visit-limited analysis. The
TensorFlow.js engine prefers WebGPU, then WASM, then CPU. Built-in KataGo and
threaded WASM need cross-origin isolation; the service worker provides it on
hosts such as GitHub Pages that cannot send the headers.

## Documentation

[docs/](docs/README.md): architecture, engine, development, deployment,
translations, and the [checks shared with the sibling apps](docs/parity.md),
[web-chess](https://github.com/Sir-Teo/web-chess) and
[web-xiangqi](https://github.com/Sir-Teo/web-xiangqi).

## License

[MIT](LICENSE). Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
