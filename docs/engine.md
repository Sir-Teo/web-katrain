# Engine

**Built-in KataGo** runs the pinned C++ engine inside a browser worker.
[Build, configuration and verification](../native/README.md) describes the
CPU backend, JSON analysis, GTP move generation, console and comparison
suite. New profiles on isolated browsers with WebAssembly threads select it
by default. Saved engine choices take precedence.

The app also ships a TypeScript implementation using TensorFlow.js and
can connect to [Local KataGo](#local-katago). The TensorFlow.js implementation
is documented below. Its search behavior and model support differ from the
built-in C++ engine. See [the earlier comparison](katago-parity.md).

## Key files

| File | Role |
| --- | --- |
| `client.ts` | Main-thread worker client and request bookkeeping. |
| `worker.ts` | Model loading, backend selection, request queue, responses. |
| `binModelParser.ts`, `loadModelV8.ts` | Parse binary and text KataGo models, versions 8–17. |
| `modelV8.ts`, `transformer.ts` | The TensorFlow.js graph; attention, feed-forward and RMS-norm blocks of version 17. |
| `featuresV7Fast.ts`, `positionInputsV7.ts` | Board to v7 input planes: history, ko, liberties, ladders, area features. |
| `fastBoard.ts` | Compact board: legality, ko, captures, ladders, board size. |
| `analyzeMcts.ts` | The search: PUCT, play selection, PVs, ownership. |
| `evaluator.ts` | Network evaluation for the search: input planes, batches, read-back, root symmetries. |
| `nnCache.ts` | Network outputs kept by their inputs, across the worker's searches. |
| `searchGroup.ts` | Search groups: several searches whose network calls go out as one batch. |
| `evalV8.ts` | Post-processing of value and score outputs. |
| `backendModules.ts` | Loads each TensorFlow.js backend when it is first selected. |
| `backendFallback.ts`, `backendSelfCheck.ts` | Backend order, and the WebGPU-against-WASM check. |
| `gunzip.ts` | Unpacks `.gz` networks: `DecompressionStream`, or pako loaded on demand. |
| `humanSlProfile.ts` | Profiles for KataGo's human network. |
| `engineSource.ts` | Which engine answers. |
| `remoteClient.ts`, `remoteProtocol.ts` | KataGo's JSON protocol, for Built-in and Local KataGo. |
| `embeddedEngine.ts`, `embeddedWorker.ts`, `embeddedConfig.ts`, `embeddedGtp.ts` | Built-in KataGo: its workers, sized for the board and [shut down by KataGo](../native/README.md#memory-and-shutdown); its configuration; AI moves over GTP. |
| `gpuBridge.ts`, `gpuBridgeWorker.ts` | Built-in KataGo's network on WebGPU, [experimental](../native/README.md#the-network-on-the-gpu). |
| `scripts/katago-bridge.mjs` | Runs `katago analysis` and relays it over a local WebSocket. |

Files are under `src/engine/katago/` unless a path is given.

## Model loading

The default is the bundled test network `models/katago-small.bin.gz`. Settings
offers Balanced, Compact and Strong tiers served from the site (see
[Deployment](deployment.md#model-tiers)), a URL, or an upload (`.bin` or `.txt`, optionally compressed with gzip, up to 128 MiB).

The worker fetches the model, gunzips it as it arrives when needed (with the
browser's `DecompressionStream`, or pako loaded on demand where that is missing
or refuses the file), parses it, builds and warms the graph, and keeps it until
the URL changes. Unsupported versions or block kinds fail with a visible engine error.

### Transformer nets (model version 17)

KataGo's newest nets (`kata1-tf2-…`, `kata1-tf3-…`) use attention and
feed-forward blocks inside a nested-bottleneck trunk, learned rotary positions,
SwiGLU and a final RMS norm. They load like any other net. katago-web (MIT; see
`THIRD_PARTY_NOTICES.md`) was the reference for the format.

Checked against katago-web on kata1-tf2-b10c384: every output within 2e-5 on
eight positions (19x19 and 9x9). `test/transformer.test.ts` pins the block
math against a plain-loop version; the WebGPU self-check covers them too.

`kata1-tf2-b10c384` is the Compact tier. Its published rating is about that of
Strong's b18 (13710 Elo against 13624), in a 19 MB download instead of 49. The
larger ones (tf3-b10c512 14170, tf3-b11c768 14640) load by URL or upload. What
Compact costs depends on the engine:

| Engine, 19x19, 4 shared cores | Compact | Strong |
| --- | --- | --- |
| Built-in KataGo, four positions side by side | 15 visits/s | 19 visits/s |
| Built-in KataGo, memory used | about 500 MB | about 810 MB |
| TensorFlow.js on WASM, one thread, batch 1 | 4.1 s | 1.0 s |
| TensorFlow.js on WASM, one thread, batch 8, per position | 3.9 s | 0.91 s |

So it is offered beside Strong, not in its place: on TensorFlow.js without a GPU
the b18 searches about four times as many positions in the same time. WebGPU may
change the balance; the [device benchmark](device-benchmark.md) measures it when
Compact is ticked. No real GPU has been measured yet.

The served file is in half precision. Against the original on 56 positions
(19x19, 13x13 and 9x9, one visit each), the winrate moved by at most 0.1
percentage points and the score by 0.015, and the policy's first choice never
changed.

## Backends

WebGPU first, then WASM, then CPU. The worker chunk carries tfjs-core and the
engine; each backend is a chunk of its own, imported the first time it is
selected (`backendModules.ts`), so a session downloads only the backends it
tries.

Before a network runs on WebGPU it is checked against the same network on WASM,
at the board size about to be used (19x19 until one is known) and at batch 1
and the search's largest batch: TF.js picks WebGPU shaders by tensor shape, so
a small board proves nothing about a large one. A new board size or batch is
checked when it first comes up. The CPU is the reference only where WASM cannot
start, and then on a board of at most 9x9. The human SL net is warmed up and
checked the same way (at batch 1 and 10); if it fails, the whole engine moves to
WASM. A GPU that computes a network wrongly falls back to WASM. Verdicts, passes
and failures alike, are kept in the Cache API per app build, GPU, network and
shape, so a known-bad GPU falls back without building the network on it again.
Threaded WASM needs cross-origin isolation (see
[Deployment](deployment.md#headers)); without it WASM runs single-threaded.

ONNX Runtime Web was measured against TensorFlow.js on WASM and is no faster
once both write Mish the same way; see [Runtime decision](runtime-decision.md).
`onnxExport.ts` writes any parsed residual network as ONNX for such
comparisons; the app does not use it.

## Local KataGo

A thread in the browser manages about one b18 evaluation a second at 19x19 with
TensorFlow.js and about three with Built-in KataGo. With KataGo installed on the
same computer, analysis, review, AI moves and evaluation can run there instead,
with its own network, GPU and threads. It is used only when chosen.

### Starting the bridge

Needs Node.js 22+ (no `npm install`), a
[KataGo build](https://github.com/lightvector/KataGo/releases), an analysis
config (`analysis_example.cfg` ships with KataGo) and a
[network](https://katagotraining.org/networks/).

```sh
node scripts/katago-bridge.mjs \
  --katago /path/to/katago \
  --config /path/to/analysis_example.cfg \
  --model /path/to/kata1-b28c512nbt-s....bin.gz
```

It prints a URL such as `ws://127.0.0.1:41950/?token=Qm9...`. Paste it into
**Settings → AI/Engine → Local KataGo**, press **Test connection**, and pick
**Local KataGo**. Stopping the bridge stops KataGo.

| Flag | Environment variable | Meaning |
| --- | --- | --- |
| `--katago <path>` | `KATAGO_PATH` | KataGo executable; default `katago` on the `PATH`. |
| `--config <path>` | `KATAGO_CONFIG` | Analysis engine config. |
| `--model <path>` | `KATAGO_MODEL` | Network file. |
| `--human-model <path>` | `KATAGO_HUMAN_MODEL` | Optional human network, for the `human` AI and human-like policy. |
| `--port <n>` | `KATAGO_BRIDGE_PORT` | Port on 127.0.0.1; default 41950. |
| `--allow-origin <url>` | `KATAGO_BRIDGE_ALLOW_ORIGINS` | Another page origin to accept; repeat or comma-separate. |
| `--token <text>` | `KATAGO_BRIDGE_TOKEN` | A fixed token (16+ characters) so a saved URL survives restarts. |
| `-- <args>` | | Passed to KataGo, e.g. `-- -override-config numAnalysisThreads=4`. |

### Security

Any open page can try 127.0.0.1, so the bridge:

- listens on 127.0.0.1 only;
- requires a `Host` of its own address, which defeats DNS rebinding;
- accepts only allowlisted `Origin`s: the dev server (`localhost:5173`,
  `127.0.0.1:5173`), `https://sir-teo.github.io` and `https://teozeng.dev` by default, more with
  `--allow-origin`;
- requires the random token in the URL, compared in constant time. Treat the
  URL as a password.

A refused page is told why (close code 4401 for the token, 4403 for the
origin), and the app turns that into advice. The page learns the network's file
name, never its path.

### How requests map onto KataGo

`remoteProtocol.ts` translates to and from KataGo's
[analysis protocol](https://github.com/lightvector/KataGo/blob/master/docs/Analysis_Engine.md).

- **Perspective.** Every number is kept from Black's side; queries set
  `reportAnalysisWinratesAs=BLACK`. Real KataGo 1.16.4 output under both
  settings (`test/fixtures/katagoAnalysisRecordings.json`) must convert to the
  same payload.
- **Position.** Moves go as GTP vertices, setup stones as `initialStones`. When
  replaying the game does not reproduce the board, the client sends shorter
  histories, down to the bare position. A warning accompanies the analysis
  because earlier ko restrictions may be lost.
- **Komi.** Already includes handicap compensation, so `whiteHandicapBonus` is
  `"0"`; rounded to the nearest half point.
- **Search settings.** Visits, time, PV length, noise, pass handling, avoid and
  allow moves and the region of interest carry over; browser-only settings
  (backend, batch size, tree reuse) do not.
- **Progress and cancellation.** `reportDuringSearchEvery`; a stop or a newer
  request sends `terminate`.
- **Evaluations** are one-visit queries read from the raw network values.
- **Human policy** needs `--human-model`; without it the `human` AI plays the
  engine's move.

### When something goes wrong

The app does not fall back to the browser engine silently: the weaker
network's numbers would mislead. An unreachable bridge is an engine error that
says how to start it; **Use browser engine** switches back. Two tabs can share a
bridge, each cancelling only its own queries. Chrome, Edge and Firefox allow the
HTTPS site to reach `ws://127.0.0.1` (Chrome may ask for local-network access);
Safari may not, so use the dev server there.

## Search

The worker turns the position, history, komi and rules into v7 inputs (22
spatial channels, 19 global values, five moves of history) using reusable
scratch buffers, then runs `MctsSearch`. Requests control visits and time,
batch size, child limits, PV length, region of interest, noise, symmetry
sampling, tree reuse and ownership (`none`, `root`, `tree`). The result carries
root values, policy, ownership with its spread, and per-candidate visits,
priors, losses, PVs and LCB. The search batch grows with the tree.

Analysis ignores the moves before the root, as KataGo's analysis engine does
(`ignorePreRootHistory`); AI moves read them, as its `genmove` does. Tree reuse
re-roots the search one move down and recomputes the human moves for the new
root, so they keep their guaranteed visits.

It follows KataGo's own search, with the C++ each piece mirrors:

- node statistics rebuilt from children after every playout
  (`recomputeNodeStats`);
- ranking by play selection values with LCB, at every PV depth
  (`getPlaySelectionValues`);
- root symmetry pruning (`markDuplicateMoveLocs`);
- ending bonus and four-pass pruning (`getEndingWhiteScoreBonus`,
  `isAllowedRootMove`);
- subtree value bias (`SubtreeValueBiasTable`);
- uncertainty weighting (`computeWeightFromNNOutput`), for networks from model
  version 9;
- a finished game weighed again on every visit (`addLeafValue`), so a line of
  passes to the end informs the search as much as it costs.

Two ending passes trigger counting under area scoring. Under AGA button
rules the first pass takes the button. Territory search continues into cleanup
phases, with limitations described in the comparison. `avoidMoves` and a region of interest restrict the
root without changing the policy shown; "Analyze without the top move" uses the
first.

The leaves use random symmetries; the root, whose numbers the reader sees, uses
a fixed one or averages several. The backend sets the most (8 on WebGPU, 4 on
WASM, 1 on CPU; `rootSymmetrySamplesForBackend`), and the worker passes a
100 ms budget (`ROOT_EVAL_BUDGET_MS`): the search waits for the root
evaluation, on every re-root too, so it averages only as many as the measured
batch latency says fit. On single-threaded WASM at 19x19 the bundled net gets
one or two instead of four, and a re-root went from 136 ms to 56 ms. Before
anything is measured one symmetry is timed and more are added while they fit.

The worker's searches share a cache of network outputs (`nnCacheFor`, 64 MB,
least recently used out first, emptied when the network changes). The key is a
hash of the input planes themselves plus the symmetry, so it covers everything
the inputs encode: stones, history, ko, komi, rules, side to move. Leaves with a
random symmetry take whichever one the cache holds, as in KataGo. With the
bundled net on 9x9, fresh 200-visit searches of eight consecutive positions
found 9-19% of their evaluations cached over two runs (26-40% with pre-root
history in the inputs, since the default `ignorePreRootHistory` makes the same
position at another depth a different input); searching the same positions
again found 87-90%.

## Human-like Moves

KataGo's human network predicts what a player of a given rank would play.
Settings can point at it (`b18c384nbt-humanv0.bin.gz`, a local path or a file;
its host sends no CORS headers). It adds a `humanPolicy` to analysis, which the
policy overlay can draw, and the review uses it to say whether a move was normal
at the configured rank. Profiles are KataGo's: `rank_20k` to `rank_9d`,
`preaz_*`, `proyear_1800` to `proyear_2023`.

The `human` AI samples that policy at full temperature, as KataGo recommends for
imitating a rank; passing is left to the engine.

With a human policy the search also adds the five moves it rates highest to the
root's candidates and, with `humanSlRootExploreProb`, leaves the root by it on
that share of playouts. Both belong to one position: re-rooting the tree on the
move played drops them, unless the caller passes the new position's human policy
(`reRootToChild({ ..., humanPolicy })`), which applies the same move count and
probabilities to it.

### Playing level

The Game Report's Playing Level card scores up to 30 of each player's moves
under ten rank profiles (20k to 9d) and reports the most likely rank, with the
range within 2 of the best summed log-likelihood (`src/utils/rankEstimate.ts`;
the worker's `katago:human_likelihood` runs ten profiles per position). It is a
fit to a network trained on KGS games, not a rating. Games marked "This was me"
are combined.

Measured with the same code: on 48 sides of ranked OGS games (20k to 4d), rank
correlation 0.79, median error 2.7 ranks, within four ranks for 31; the range
held the OGS rank 79% of the time. Six of seven pro sides read 9d, the top of
the grid. Openings alone read poorly.

### Mistakes for your level

With the human network on, the guided review asks it about the game's costliest
mistakes (at most 16): how often a player at your level makes the move, and how
often one eight ranks stronger does (`src/utils/levelMistakes.ts`,
`src/store/slices/shared/reviewLevel.ts`). A mistake's importance is multiplied
by the ratio of the two, each plus 2%, held between a half and two, so a loss
that improving would cure comes before a similar one that stronger players make
too, and the move that lost the game stays at the top. The summary shows before
the answer arrives and reorders when it does; questions already begun keep their
order. The browser engine asks by itself, since it already uses the network.
With another engine the card offers it, because it loads the network in the
browser as well.

KataGo's notes suggest four ranks. Over 40 mistakes of 3 points or more, from 20
ranked amateur games, the weight passed 1.25 for 15% at four ranks, 38% at eight
and 55% at twelve: the network tells close ranks apart too little to matter.
Whether the reordered moments teach better has not been tested on players.
Scoring 16 mistakes took 18 s on WASM with 4 shared cores, the network's loading
included.

## 9x9 opening book

On a 9x9 board with analysis on, the Candidates list opens with KataGo's own
opening book ([katagobooks.org](https://katagobooks.org)): the best moves, what
the others cost, and the win rate. It answers at once, needs no network after
the first use, and rests on months of search with a network trained for 9x9.
The engine, its report and the AI do not use it.

`public/books/` holds the 80,000 most searched positions of each of the two
books dated 2026-02-26, about 1.3 MB each: territory scoring at komi 6 and area
scoring at komi 7, out of 5.3 and 5.6 million. The least searched of them has
30 million visits. A game within half a point of the book's komi gets the
moves; the win rate shows only at that komi. Rules with a button or a group tax
have no book. Positions where a ko could forbid a move are left out, and none
is shown right after a pass.

`scripts/build-opening-book.py` makes the files from the published archives
(1.4 GB each, about a minute); `src/utils/openingBook.ts` describes the format.

## Analysis modes and AI

The store uses the engine for interactive and continuous analysis, quick
(value-only), fast and full game analysis, guess checks for drills, AI moves,
and self-play to the end. AI strategies follow KaTrain: `default`, `rank`,
`scoreloss`, `policy`, `weighted`, `pick`, `local`, `tenuki`, `territory`,
`influence`, `jigo`, `simple`, `settle`, `handicap`, `antimirror` and `human`.
`simple` and `settle` request per-move ownership.

AI moves have their own budget, separate from analysis
(`src/utils/aiMoveBudget.ts`):

- The policy strategies (`rank`, `policy`, `weighted`, `pick`, `local`,
  `tenuki`, `influence`, `territory`) read only the root policy, so they ask for
  one evaluation, the root's, and both engines answer that without searching.
  Their KaTrain calibrations were measured from the policy, so the shorter
  budget leaves the stated strengths as they were.
- Every other strategy searches for **Settings → AI → Think time**, up to the
  Visits limit. Automatic is 1.5 s on WASM and the CPU, and 3 s on WebGPU and
  Local KataGo. The fixed strengths shown for `default`, `handicap`,
  `antimirror`, `simple` and `settle` are KaTrain's for a full search with a
  strong network; on the bundled test network and a short think time they play
  far weaker, and Settings says so.

Measured on the production build in headless Chromium (threaded WASM, bundled
network, 9x9, a 4-core machine shared with other work): the 18 kyu `rank` bot
replied in 8.1-8.3 s per move with the analysis budget, and in 0.16-0.28 s
with one evaluation (1.3 s for the first move, which loads the network). A
`default` bot on Automatic replied in 1.7-1.9 s, from 8.3-8.5 s.

### Review game

"Review game" analyzes the line in two passes (`src/utils/progressiveReview.ts`):

1. **First pass.** Every position gets a shallow search: 8 visits within 1.2 s
   on WASM and the CPU, 25 within 400 ms on WebGPU and Local KataGo (never more
   than Fast visits). On WASM and the CPU eight positions are searched side by
   side as a search group (below). That fills the graph, the move-quality
   bands, the report and the choice of key moments. The report marks its
   figures as preliminary. The Strong network on a processor gets 3 visits
   within 4 s instead ([Which network reviews](#which-network-reviews)).
2. **Key moves.** The 12 costliest moves are searched again at the analysis
   visits, the position before and after each. The built-in C++ engine on the
   processor searches each to 250 visits (3 s at most), four side by side on
   one thread each. The browser engine takes up to 1.2 s a position on WASM,
   fast engines 2.5 s. Strong on a processor searches them to 20 visits,
   within 4 s. Their figures update in place. The guided review
   opens on the result.

The same game gets the same review. Reviews search without root noise, and the
random board symmetries (Randomize Symmetry) are off by default. Before that,
three reviews of one 74-move game on the built-in engine graded Black 80%, 77%
and 79%, and did not always pick the same key moments: ended by the clock on
four threads, a key move got 234 visits in one run and 824 in another. With
fixed visits on one thread each, repeated runs matched in every score. On a
GPU, on Local KataGo, in Batch review, or when a slow device reaches the time
limit, small differences remain.

Stopping keeps what is done. When some key moves are left with only the first
pass, the review card says so and offers "Search them deeper".

When a game of 20 moves or more is loaded from an SGF, the board offers
"Review game" with a "Not now" beside it. It starts nothing by itself, since a
review takes a minute or more of the engine. In the Simple layout, "Review
game" is the one way into analysis (`analysisShortcuts` in
`src/utils/layoutPreset.ts`). The top bar's Analyze switch, the live-analysis
card's "Turn on", Quick graph, Fast review, Re-analyze and the report under
More belong to Pro, the default, and stay in the command palette. The empty
graph's button reads "Review game" in Simple and "Analyze game" in Pro.

The first pass searches rather than reading the network's value alone, because
it has to rank the moves. On the bundled network and a 231-move pro game, the
points lost by each move correlated with a 100-visit search's like this:

| First-pass search | Correlation | Top-5 costliest found in top 12 |
| --- | --- | --- |
| Value only | 0.26 | 2 |
| 1 visit | 0.37 | 1 |
| 4 visits | 0.56 | 3 |
| 8 visits | 0.61 | 4 |
| 16 visits | 0.70 | 5 |

Searches of consecutive positions reuse the tree. The worker keeps the
previous search's tree when a request names its position as the parent, and
re-roots it at the move played. Game analysis and play-to-end playouts ask for
this.

The first pass on WASM batches across positions. An 8-visit search sends one
leaf at a time: below 16 visits a bigger batch of one search's leaves is
chosen blind and costs it strength (`VISITS_PER_BATCH_LEAF` in
`adaptiveBatch.ts`). WASM evaluates a lone position far below its throughput:
on the bundled network at 19x19 (headless Chromium, two threads, 4 shared
cores) one position took 20-27 ms against 16-18 ms each in a batch of 8 on a
quiet machine, and 74-106 ms against 37-42 ms under load.

So on WASM and the CPU the first pass searches eight positions side by side
(`analyzeGroup` in the client, `katago:analyze_group` in the worker,
`searchGroup.ts`). Each search is the one it would be alone: its own visits,
one leaf at a time, its own tree. Only the network call is shared: a search's
call waits until every search still running is waiting too, and then they go
out as one batch. The line is cut into eight stretches, one per search, and
each step searches the next position of every stretch
(`searchGroupSteps` in `progressiveReview.ts`), so every search re-roots its
tree one move down, as one search walking the whole line does. The searches
share their positions' time (eight times 1.2 s; the measurements below were
taken at 300 ms). Each root averages as many
symmetries as fit the 100 ms root budget per root in the group's batch, never
fewer than it would alone (`groupRootViews`). WebGPU batches leaves within a single search. Local KataGo receives
compatible turns together through `analyzeTurns`. The client restores the
original turn order and handles different branches separately.

What game analysis finds is also kept across sessions, in its own IndexedDB
database, `web-katrain-analysis` (`src/utils/analysisPersistence.ts`). Each
position gets one record: root values, candidate moves with their lines,
actual and requested visits, available diagnostics, and root ownership at
one byte a point. The key includes the position, rules, komi, engine, model
and search settings. Local KataGo entries expire with the bridge session.
Custom browser models are scoped to a page session. Reviewing the same game again, from the library, a file or a link,
starts from those records and searches only what they lack. The database keeps
the newest 25,000 positions, about a hundred games, and "Clear analysis"
empties it. It keeps no search trees and no raw network outputs; the worker's
own cache holds those for the session.

Measured on the production build in headless Chromium (threaded WASM, bundled
network, the 231-move game, a 4-core machine shared with other work at load
9-10), back to back:

- Before, the guided review's fast analysis took 241 s before it showed the
  summary.
- "Review game" finished the first pass, with the graph and report usable, at
  166 s. It showed the summary at 201 s, with the same three key moments.

Search groups, measured the same way with the builds before and after them
run in turn, each pair at about the same load. Alone, each search stops at
300 ms, so under load the pass falls short of its 8 visits; a group's searches
share their 2.4 s and lose fewer:

| Load | First pass alone | First pass in groups |
| --- | --- | --- |
| 7-9 | 53 s; 81 s | 52 s; 49 s |
| 10-12 | 87 s (7.1 visits) | 80 s (7.6 visits) |
| 11-16 | 119 s (5.5 visits); 123 s (5.3) | 88 s (7.0 visits); 57 s (8.0) |

The pass alone given all the time its 8 visits need took 138 s and 307 s at
load 11-17 (through the store on the development build). Against it, over the
same game, the grouped pass graded 58-69% (Black) and 67-74% (White) in four
runs, the full 8-visit pass 66-67% and 68-71% in two, and each found two or
three of the 100-visit search's five costliest moves among its 12 key moves.
That is the spread between runs of one build, not a kinder grade.

The first pass does not cut its visits to fit a time budget, because a
shallower search misses refutations and grades kinder. A build that held the
pass to 250 ms a position (2-3 visits at that load) finished it at 77 s, but it
graded the same game at 94% and 98% accuracy. The 8-visit pass gave 73% and
70%, and the 25-visit fast review 63% and 64%. Even after its key moves,
"Review game" grades a little kinder than Fast review, which searches every
move deeper.

A full analysis run redraws the app once a second rather than with every
result. At 120 ms intervals the main thread was the bottleneck: one run took
266 s, against 148 s once a second.

### Which network reviews

A review is only as good as its network, so "Review game" asks before it starts
with Quick or Balanced: download Strong (49 MB) or go on with the current one
(`src/store/reviewNetworkStore.ts`, `src/utils/reviewNetwork.ts`). The answer
"go on" is remembered. It does not ask where Strong is not served, or on a
device that may not hold it: loading peaks near 750 MB, so a touch-only device
must report 8 GB and any other must not report less than 4. The summary names
the network its figures came from.

Measured on 20 ranked OGS games, 13 kyu to 3 dan, 4,390 moves, each reviewed
as the app does it. A random sample of the moves each review marked as losing
3 points or more, and of the ones it did not, was then searched again with
Strong at 50 visits:

| | Quick, 8 visits then 100 | Strong, 3 visits then 20 |
| --- | --- | --- |
| Moves marked as losing 3 points or more | 1,001 | 1,228 |
| Of 100 sampled, really lost 1.5 or more | 83% | 97% |
| Of 100 sampled, really lost 3 or more | 70% | 93% |
| Of 100 sampled, lost less than half a point | 12% | 2% |
| Share of the real 3-point losses it marked | about 60% | about 86% |
| The three key moments, really lost 3 or more | 97% | 98% |

So the three moments are sound on either network, and the difference is in the
rest of the list and in what is missed. Two limits: the judge is the Strong
network itself with more visits, which favors Strong, and amateur games are
the easy case. On two professional games, where mistakes are small, 43 of the
68 moves Quick marked lost less than half a point, against 6 of 22 for Strong.

Strong also gives lower accuracy scores: 27% on average over these games
against Quick's 49%. That is not the shallow search exaggerating. The moves it
marked lost 10.4 points in the deeper search and 9.2 in the review. It sees
losses Quick does not. Scores from different networks therefore cannot be
compared, and neither network's score followed the players' ranks closely in
this sample (correlation 0.21 for Quick, 0.13 for Strong).

Compact counts as a full review, like Strong. On 20 ranked OGS games, 4,546
moves, both networks made the first pass (3 visits a position). A random 80 of
the moves each marked and 60 of those it did not were searched again by two
judges: Strong at 40 visits, and the larger transformer tf3-b10c512 at 12, so
that neither network was only judged by its own kind:

| | Compact | Strong |
| --- | --- | --- |
| Moves marked as losing 3 points or more | 1,518 | 1,491 |
| Marked, really lost 1.5 or more (judge b18 / tf3) | 95% / 96% | 100% / 99% |
| Marked, really lost 3 or more | 90% / 89% | 95% / 96% |
| Share of the real 3-point losses it marked | about 90% / 93% | about 90% / 88% |

Compact finds as many of the mistakes and raises a few more false alarms. The
samples are small: each share of real losses is uncertain by about 10 points
either way, and the gap in false alarms could be chance, though 120 moves from
professional games leaned the same way. The two networks marked mostly the same
moves: 1,381 were on both lists. The second pass over the key moves was not part
of this comparison, and the figures cannot be set beside the table above, which
used other settings.

The built-in engine gives a query for several positions one thread each and
searches them side by side (`searchTurnsSideBySide` in `embeddedEngine.ts`). At 3 visits
a position has too little to share between threads: 24 positions took 12.1 s
one after another on four threads, and 4.0 s four at a time. In headless
Chromium on 4 shared cores, a 198-move game went from 142 s to 92 s, network
load included. A 244-move game took 130 s.

## Game report accuracy

The report's accuracy is KaTrain's (`accuracyFromWeightedPointLoss` in
`src/utils/gameReport.ts`):

    accuracy = 100 × 0.75^L
    L        = Σ(loss × adj) / Σ adj, over the player's moves
    adj      = clamp(max(complexity, loss / 4), 0.05, 1)

`loss` is the points a move lost, measured as in KaTrain from the score before
and after it (`computeNodeScoreLoss` in `src/utils/nodeAnalysis.ts`), with one
exception: the engine's own first choice loses nothing. The two positions are
searched apart, so the score can still fall across the engine's top move, by
several points after a shallow first pass, and that fall belongs to the search
or an earlier move. A gain across it is kept. Before the position after a move
has been analysed, the parent search's estimate for that move stands in.
`complexity` is the
prior-weighted mean loss of the engine's candidates, capped at 1. A move in a
position with nothing to get wrong barely counts, and a loss of 4 points or
more always counts in full. Each point of weighted loss costs a quarter of what
is left: 1 point is 75, 2 points 56, 4 points 32.

Two labels sit beside the bands (`src/utils/moveLabels.ts`). Both are judged
at the student level, from the same ladder the bands use, whose Mistake floor
is 3 points at 1 dan and about 9.6 at 20 kyu:

- **Only move**: the move is in the Best band, and every other move the search
  tried (at least two) lost the Mistake floor or more.
- **Miss**: the opponent's previous move lost at least the Mistake floor, and
  this reply gave back half of that or more, and at least the Inaccuracy floor.
  The chance to punish went by. A Miss takes precedence over Only move.

The report counts both per player and marks them in its mistake list. The
guided review counts them in its summary and names a moment's label once it is
answered.

## Accuracy checks

- `test/engineGolden.test.ts` runs the shipped network on the 5x5 position whose
  output KataGo records in `cpp/tests/results/runNNOnTinyBoardTest.txt`, and
  matches win rate, score, the full policy and ownership within a permille.
- `test/engineAccuracy.test.ts` checks what must hold for any network: exact
  colour-swap antisymmetry, komi direction and size, ownership summing to score
  under area rules, bounded rotation noise, reproducible root ownership, and one
  perspective for every per-move number.

Both skip when `public/models/katago-small.bin.gz` is absent.
