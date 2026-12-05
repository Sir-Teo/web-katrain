# Architecture

Web KaTrain is a single-page React app with a local analysis engine. The UI and
game state live on the main thread. KataGo model loading, neural network
inference, and MCTS run inside a dedicated Web Worker so the board remains
responsive during analysis.

## Runtime Overview

```mermaid
flowchart LR
  User["User input"] --> UI["React components"]
  UI --> Store["Zustand game store"]
  Store --> Client["KataGoEngineClient"]
  Client <--> Worker["KataGo Web Worker"]
  Worker --> TFJS["TensorFlow.js backend"]
  Worker --> Search["MCTS search"]
  Store --> Storage["localStorage / IndexedDB"]
  Store --> UI
```

## Main Thread

The main thread owns the user experience:

- `src/main.tsx` installs error handlers, registers the production service
  worker, schedules production update checks, and mounts React.
- `src/App.tsx` is the top-level app component.
- `src/components/Layout.tsx` coordinates the desktop/mobile layouts, modal
  surfaces, drag and drop, command palette, keyboard shortcuts, gamepad
  navigation, photo board import, and store actions.
- Feature components such as `GoBoard`, `MoveTree`, `AnalysisPanel`,
  `GameReportModal`, `LibraryPanel`, `SettingsModal`, and `PhotoBoardModal`
  render focused parts of the app.

The React components should not talk to the worker directly. They read state and
call actions from `useGameStore`.

## Game Store

`src/store/gameStore.ts` is the application core. It combines:

- The current board, player to move, captures, komi, and rules.
- A tree of `GameNode` objects, where each node owns its move, resulting
  `GameState`, SGF properties, notes, optional end state, and optional analysis.
- UI modes such as analysis, continuous analysis, teach mode, insert/edit mode,
  region of interest selection, AI play, and game analysis progress.
- Settings, including model URL, TensorFlow.js backend preference, visits,
  board theme, locale, timer settings, trainer thresholds, and AI strategy.
- Persistence hooks for settings, library state, current-game auto-save, and
  uploaded model state.

Analysis results are attached to game-tree nodes. That lets branches keep their
own cached analysis and makes SGF export able to include the analysis associated
with each position.

## Engine Boundary

`src/engine/katago/client.ts` creates a singleton `Worker` for
`src/engine/katago/worker.ts`. The client exposes three async operations:

- `init`: load a model and backend before analysis.
- `analyze`: run MCTS and return move candidates, root values, policy, and
  ownership.
- `evaluate` / `eval_batch`: run value-only inference for quick game scans.

The worker protocol is defined in `src/engine/katago/types.ts`. Messages are
plain serializable objects so they can cross the worker boundary with
`postMessage`.

Inside the worker, requests are serialized through a promise queue. Interactive
analysis can supersede older interactive work, and background work is tracked
separately by group.

## Analysis Queue

`src/utils/analysisQueue.ts` sits above the engine client on the main thread. It
adds:

- Priority ordering for interactive, AI move, self-play, and game-analysis jobs.
- Cancellation by group.
- Stale result detection.
- A bounded in-memory result cache.

The store uses this queue for continuous analysis, AI moves, quick/fast/full
game analysis, self-play, and guess checks. A guess check (`evaluateGuess`) is
the short search that grades a drill or practice guess the review never
searched: it runs above interactive analysis with `preempt`, in its own
`guess-check:<owner>` group, so live analysis cannot starve it and Stop or a
newer guess cancels it.

## Storage

Web KaTrain uses browser storage only:

- Settings are stored in `localStorage` under versioned keys.
- **All storage access should go through `src/utils/storage.ts`.**
  `readLocalStorage`, `writeLocalStorage`, `getLocalStorage` and `getIndexedDB`
  each swallow their own failure and return `null`/`false`, so no caller can be
  brought down by private mode, a blocked-cookie setting or a quota error. One
  guard at the boundary rather than one per reader — the same shape as
  `clampWinPercentLoss` on the analysis side.

  Three modules currently reach for `localStorage` directly instead:
  `utils/tournament.ts`, `utils/gauntlet.ts` and
  `components/dashboard/DesktopDashboard.tsx`. All three hand-roll the same
  `typeof` check and `try`/`catch`, so nothing is exposed today — but they are
  three copies of a guard that exists once, and a fourth reader written by
  copying them inherits the copy rather than the wrapper. Prefer the wrapper for
  anything new, and fold these in when one is next touched.
- The game library lives in IndexedDB database `web-katrain-library`, with a
  localStorage fallback.
- Uploaded model weights can be stored in IndexedDB database
  `web-katrain-models`.
- Practice cards (spaced repetition) live in their own IndexedDB database
  `web-katrain-practice`, one record per card, so adding them never bumps the
  library database's version. When IndexedDB is missing or failing the whole
  collection goes to localStorage key `web-katrain:practice_cards:v1`, marked
  unflushed and merged back (newest `updatedAt` wins) once the database
  answers; see `src/utils/practiceCardStorage.ts`. `src/store/practiceStore.ts`
  holds them in memory.
- Auto-save stores the active game for crash or reload recovery.
- The production service worker caches the app shell, default model, WASM
  binaries, icons, and board assets.

No server-side persistence exists.

## Data Formats

- SGF import/export is handled by `src/utils/sgf.ts`.
- File bytes are decoded by `src/utils/sgfEncoding.ts` before parsing, including
  picker, drop, PWA launch, and library ZIP entries. A BOM takes precedence;
  otherwise the first game's root `CA` selects a browser-supported encoding.
  Without `CA`, valid UTF-8 is accepted first, then SGF's Latin-1 default.
  Unsupported labels and invalid declared byte sequences produce errors.
  Library SGF downloads and ZIP exports normalize the declaration to UTF-8,
  including records originally pasted as Unicode. The game parser opens the
  first game in a collection; mixed-charset collections and automatic detection
  of undeclared East Asian encodings remain unsupported.
- KaTrain-style `KT` analysis data is encoded and decoded by
  `src/utils/katrainSgfAnalysis.ts`.
- Kaya-style `KA` analysis data is encoded and decoded by
  `src/utils/kayaSgfAnalysis.ts`.
- Online-Go links are resolved through `src/utils/ogs.ts`, and **every** OGS
  request goes through the queue in `src/utils/ogsQueue.ts` rather than being
  issued directly. The queue serialises requests and holds a shared backoff, so
  a sync walking dozens of games slows down when the server throttles instead of
  filing the throttled responses as failed downloads. It polls during a backoff
  wait so Stop takes effect while a sync is sleeping rather than after it, and
  `getOgsBackoffRemainingMs` lets the sync UI say why it has paused.
- `src/utils/ogsSync.ts` drives a multi-game sync on top of that queue.
- Practice cards export and import as JSON (`format:
  "web-katrain-practice-cards"`, `version: 1`; `src/utils/practiceCards.ts`).
  Each card carries a self-contained position (setup stones plus the moves that
  lead to it, so ko and superko history replay exactly), accepted answers,
  candidate moves, the engine line, the move played, source and schedule.
  Import validates every card by replaying it, recomputes its position key and
  merges by id. A whole-library ZIP export carries the same file at its root as
  `web-katrain-practice-cards.json`, and a ZIP import merges it back.

## What `npm run verify` covers

`npm run verify` runs typecheck, `test:typecheck`, lint, the test suite and the
build — every gate CI runs except `npm audit`, which is left out so the command
works offline.

Both typechecks are needed, and that is not obvious. `tsc -b` builds
`tsconfig.app.json` and `tsconfig.node.json`, and **neither includes `test/`** —
only `tsconfig.test.json` does. So `npm run typecheck` alone silently skips
every test file. Demonstrated rather than assumed: a deliberate type error in a
test file leaves `tsc -b` at exit 0 and takes `test:typecheck` to exit 2.

`test:viewport` is not part of `verify` because CI does not run it either;
`verify` deliberately mirrors CI rather than being stricter, so a green local
run and a green CI run mean the same thing.

Run `verify` rather than the parts. Chaining them by hand is how the mistake
gets made: `npm run typecheck | tail -2 && npm run lint` reports tail's exit
code, not the compiler's, so a real failure reads as success.

## Project Invariants

- Supported board sizes are 5, 7, 9, 11, 13, 15, 17, and 19. Star and handicap
  points are derived from size; the standard 9, 13, and 19 layouts are preserved.
- Analysis values are stored from Black's perspective: `rootWinRate` is Black
  win probability and `rootScoreLead` is Black score lead.
- Worker messages must remain serializable.
- Model URLs are normalized before fetch so deployed base paths work.
- Do not bypass the store for game-tree mutation; UI should call store actions.
