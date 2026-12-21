# Architecture

A single-page React app with a local engine. UI and game state live on the main
thread; model loading, inference and search run in a dedicated Web Worker so the
board stays responsive.

```mermaid
flowchart LR
  UI["React components"] --> Store["Zustand game store"]
  Store --> Queue["AnalysisQueue"]
  Queue --> Client["Engine client"]
  Client <--> Native["Built-in KataGo worker: C++ in WebAssembly"]
  Client <--> Worker["TensorFlow.js worker: model, features, MCTS"]
  Client <-.-> Bridge["Local KataGo bridge (opt-in)"]
  Store <--> Storage["localStorage / IndexedDB"]
  Store --> UI
```

## Main thread

- `src/main.tsx` installs error handlers, registers the service worker in
  production, starts loading the stored locale's catalog, and mounts React.
- `src/components/Layout.tsx` coordinates the desktop and phone layouts,
  dialogs, drag and drop, shortcuts and gamepad input. The command palette's
  entries are built in `layout/commandPaletteCommands.ts`.
- Components read state and call actions from `useGameStore`; they never talk
  to the worker directly.

## Game store

`src/store/gameStore.ts` holds the board, the move tree, UI modes (analysis,
teach, edit, AI play, game analysis) and settings, and owns every mutation of
the tree. Pure tree helpers live in `gameTree.ts`; settings defaults and their
storage in `settingsPersistence.ts`, which validates whatever it reads.

Each `GameNode` owns its move, resulting `GameState`, SGF properties, notes and
analysis. Analysis is attached to nodes, so branches keep their own and SGF
export can carry it.

Analysis values are always from Black's perspective: `rootWinRate` is Black's
win probability and `rootScoreLead` Black's lead.

## Engine boundary

`src/engine/katago/client.ts` owns the worker and exposes `init`, `analyze`
(MCTS), `analyzeGroup` (several searches side by side, their network calls
batched together) and `evaluate` / `evaluateBatch` (value-only). Messages, defined in
`types.ts`, are plain serializable objects. The worker serializes requests;
newer interactive work supersedes older, and background work is tracked by
group.

That worker is the TensorFlow.js engine. The chosen engine (`engineSource.ts`)
may instead be Built-in KataGo, the default where the browser can run it, or
Local KataGo. Both speak KataGo's JSON protocol through `remoteClient.ts` and
serve the same interface: the first to a worker running the C++ engine
(`embeddedEngine.ts`, which also sizes it for the board), the second over a
WebSocket. See [Built-in KataGo](../native/README.md) and [Engine](engine.md).

`src/utils/analysisQueue.ts` sits above the client: priority (guess check, AI
move, live analysis, then game analysis; the AI's move preempts live analysis,
which resumes on the new position), cancellation by group, stale-result
detection, and a bounded result cache.

## Storage

Browser storage only, always through `src/utils/storage.ts`, whose helpers
swallow private-mode, blocked-storage and quota failures. Every key is
`web-katrain:<name>:v<n>` (enforced by `test/storageKeys.test.ts`).

| Data | Where |
| --- | --- |
| Settings, UI state | localStorage |
| Current game (auto-save) | localStorage, one copy per tab (`src/utils/autoSave.ts`); the tab's id in sessionStorage |
| Library | IndexedDB `web-katrain-library`, written record by record; localStorage fallback when IndexedDB fails |
| Recent games (opened or played, newest 20) | IndexedDB `web-katrain-recent`, `src/utils/recentGames.ts`; memory only without IndexedDB; the tab's current one in sessionStorage |
| Uploaded model | IndexedDB `web-katrain-models` |
| Practice cards | IndexedDB `web-katrain-practice`; localStorage fallback, merged back when the database answers |
| App shell, model, WASM, assets | Cache Storage, via `public/sw.js` |

Several tabs (the installed app beside a browser tab) share all of this.
`src/utils/crossTab.ts` holds the two tools that keep them from writing over
each other: a Web Lock serializes every library read-modify-write across tabs,
and a BroadcastChannel tells the other tabs to read the library again after a
save. Both are optional; without them a tab still orders its own writes.

Each tab keeps its own recovery copy of the current game, so one tab never
writes over or clears another's. A reload finds its tab's copy; a new tab is
offered the newest copy left by a tab that has closed, and takes it over. A tab
holds a Web Lock named after itself while open, which is how the others tell
its copy from a leftover.

At launch, with no recovery copy to offer and nothing opened by a link or
file, the Recent game the tab last showed comes back (after a reload), or the
newest one (in a new tab). A game is recorded in Recent when it is opened or
its first move played, then as it changes; analysis alone writes nothing.

## Data formats

- SGF: `src/utils/sgf.ts`. File bytes are decoded by `sgfEncoding.ts` first: a
  BOM wins, then the root's `CA`, then UTF-8, then SGF's Latin-1 default.
  Downloads are always UTF-8. A file holding several games opens at the
  first, and its games go to the Library as a folder named after the file. A
  file cut off before its end opens as far as it reads, with a warning.
- GIB and NGF: `gameRecordImport.ts`, converted to SGF.
- Analysis in SGF: KaTrain `KT` (`katrainSgfAnalysis.ts`) and Kaya `KA`
  (`kayaSgfAnalysis.ts`).
- Online-Go: every request goes through the shared queue and backoff in
  `ogsQueue.ts`; `ogsSync.ts` syncs a player's games on top of it.
- Practice cards: JSON (`format: "web-katrain-practice-cards"`), each card a
  self-contained position replayed and validated on import; a library ZIP
  carries the same file.

## Invariants

- The editor supports square boards from 2 through 19. Star and handicap points start at size 5. Built-in and Local KataGo support a separate rectangular study line in Settings.
- Worker messages stay serializable.
- Model URLs are normalized before fetch so deployed base paths work.
- Tree mutations go through store actions.
