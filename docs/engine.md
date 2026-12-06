# Engine

The engine is a browser-native KataGo-style pipeline built from TypeScript,
TensorFlow.js, and a dedicated Web Worker. It is not a wrapper around the KataGo
binary and does not require a backend server. As an opt-in, the app can also
use a native KataGo on the same computer; see [Local KataGo](#local-katago).

## Key Files

| File | Role |
| --- | --- |
| `src/engine/katago/client.ts` | Main-thread worker client and request bookkeeping. |
| `src/engine/katago/worker.ts` | Model loading, backend selection, feature extraction, request queue, and worker responses. |
| `src/engine/katago/loadModelV8.ts` | Parser for KataGo `.bin` model versions 8 through 16. |
| `src/engine/katago/modelV8.ts` | TensorFlow.js model graph construction and forward passes. |
| `src/engine/katago/transformer.ts` | Attention, feed-forward and RMS-norm blocks of version 17 nets. |
| `src/engine/katago/featuresV7Fast.ts` | Fast feature tensor filling for KataGo v7-style inputs. |
| `src/engine/katago/fastBoard.ts` | Compact board representation, legal move checks, ko, captures, ladders, and board-size setup. |
| `src/engine/katago/analyzeMcts.ts` | PUCT/MCTS search, expansion, rollout evaluation, PVs, and ownership aggregation. |
| `src/engine/katago/evalV8.ts` | Post-processing of network value and score outputs. |
| `src/engine/katago/positionInputsV7.ts` | Board position to v7 input planes, including ko, ladder, and area features. |
| `src/engine/katago/backendFallback.ts` | TensorFlow.js backend preference and fallback helpers. |
| `src/engine/katago/humanSlProfile.ts` | Metadata rows for KataGo's human SL net (rank, era, time control). |
| `src/engine/katago/remoteClient.ts` | Client for a native KataGo behind the local bridge: connection, queries, cancellation, errors. |
| `src/engine/katago/remoteProtocol.ts` | Translation between the app's requests and KataGo's JSON analysis protocol, both ways. |
| `src/engine/katago/engineSource.ts` | Which engine answers: the browser worker or the local bridge. |
| `scripts/katago-bridge.mjs` | Runs `katago analysis` and relays it to the page over a local WebSocket. |

## Model Loading

The default model URL points to `models/katago-small.bin.gz`, resolved through
the app base path. `scripts/fetch-katago-small-model.mjs` downloads the tiny
test network when it is missing.

For stronger local analysis, Settings offers:

`kata1-b18c384nbt-s9996604416-d4316597426.bin.gz`

Developers can also run:

```sh
FETCH_KATRAIN_MODEL=1 npm run fetch:model
```

That copies the b18 model from `../katrain-ref/katrain/models/` when present, or
downloads it into `public/models/`.

At runtime, the worker:

1. Normalizes the requested backend.
2. Fetches the model URL or blob URL.
3. Decompresses gzip weights with `pako` when needed.
4. Parses the KataGo binary model.
5. Builds and warms the TensorFlow.js model.
6. Caches the loaded model until the model URL changes.

Supported model versions are 8 through 17. Models with unsupported meta encoder
versions or unsupported trunk block kinds fail fast with a visible engine error.

### Transformer nets (model version 17)

KataGo's newest nets (`kata1-tf2-…`, `kata1-tf3-…`) are version 17: the
nested-bottleneck trunk with attention and feed-forward blocks inside, learned
rotary positions, SwiGLU, and an RMS norm at the trunk's end. The engine reads
and runs them (`binModelParser.ts`, `transformer.ts`); load one by URL or upload
like any other net. katago-web (MIT; see `THIRD_PARTY_NOTICES.md`) was the
reference for the format.

How it was checked: on kata1-tf2-b10c384, every output (policy, pass, value,
score, ownership) matched katago-web's implementation to within 2e-5, on six
positions from a pro game on 19x19 and two on 9x9; `test/transformer.test.ts`
pins the block math against a plain-loop version of the same definitions; and
the WebGPU self-check (see Backends) compares each net with the CPU backend
before it is used, transformer nets included. Leaks were checked by tensor
count: none per evaluation, and disposing frees everything.

Why none is offered by default yet. On KataGo's rating list the transformers
are stronger per network than the b18 the app recommends -- tf2-b10c384 about
13710 Elo against b18c384nbt's 13624, tf3-b10c512 about 14170, tf3-b11c768
about 14640 -- and tf2 is a smaller download (38 MB against 96 MB). But the
browser engine searches, and on the CPU each evaluation costs more:

| Board | Net | Batch 1 | Batch 8, per position |
| --- | --- | --- | --- |
| 19x19 | tf2-b10c384 (v17) | 4.1 s | 3.9 s |
| 19x19 | b18c384nbt | 1.0 s | 0.91 s |
| 13x13 | tf2-b10c384 (v17) | 1.65 s | 1.66 s |
| 13x13 | b18c384nbt | 0.72 s | 0.41 s |
| 9x9 | tf2-b10c384 (v17) | 0.75 s | 0.74 s |
| 9x9 | b18c384nbt | 0.24 s | 0.21 s |

(TF.js WASM backend, one thread, in Node on the development container; the
same code the worker runs. Absolute times on a user's machine differ; the
ratio is the point.)

Batching, which is how the search fills the hardware, helps the b18 and
barely helps the transformer: at batch 8 the transformer costs about four
times as much per position on every board size, and most on 19x19, where
attention (whose cost grows with the square of the number of points) weighs
most. At equal thinking time on WASM the b18 searches about four times as
many positions, which is worth more than the transformer's stronger single
evaluation. On WebGPU, where matrix products are what the GPU does
best, the balance may differ; that needs measuring on real GPUs before a
transformer is offered as a tier. KataGo compiled to WebAssembly with ONNX
Runtime WebGPU (katago-web's other engine) is a separate option; it needs
JSPI, which only some browsers ship.

Uploaded models are accepted as `.bin`, `.gz`, or `.bin.gz` files and are capped
at 128 MB for browser practicality.

## Backends

The default backend preference is `webgpu`. If WebGPU is unavailable or warmup
fails, the worker can fall back to `wasm`, then `cpu`.

Threaded WASM depends on `SharedArrayBuffer`, which requires cross-origin
isolation headers:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The app still runs without those headers; it just cannot use threaded WASM.

## Local KataGo

A web page only gets so much of the computer: the recommended b18 network manages
about one evaluation a second on single-threaded WASM. If KataGo is installed on
the same computer, the app can send its analysis there instead, through
`scripts/katago-bridge.mjs`. Analysis, game review, AI moves and position
evaluation then run on the native engine with its own network, GPU and threads.
Everything else in the app stays the same, and the browser engine stays the
default.

### Starting the bridge

You need Node.js 22 or newer (the bridge has no dependencies, so `npm install`
is not needed for it), a [KataGo build](https://github.com/lightvector/KataGo/releases)
for your machine, an analysis config (KataGo ships `analysis_example.cfg`) and a
[network](https://katagotraining.org/networks/).

```sh
node scripts/katago-bridge.mjs \
  --katago /path/to/katago \
  --config /path/to/analysis_example.cfg \
  --model /path/to/kata1-b28c512nbt-s....bin.gz
```

The bridge starts `katago analysis` and prints a URL:

```text
KataGo bridge listening on 127.0.0.1:41950
...
  ws://127.0.0.1:41950/?token=Qm9...
```

In the app, open **Settings → AI/Engine → Local KataGo** (or search for "local
katago"), paste the URL, press **Test connection**, and pick **Local KataGo**.
The test reports KataGo's version and network, and the engine status then reads
"KataGo (native)" with the network KataGo reports. Leave the terminal open:
stopping the bridge (Ctrl+C) stops KataGo.

| Flag | Environment variable | Meaning |
| --- | --- | --- |
| `--katago <path>` | `KATAGO_PATH` | KataGo executable. Defaults to `katago` on the `PATH`. |
| `--config <path>` | `KATAGO_CONFIG` | Analysis engine config. |
| `--model <path>` | `KATAGO_MODEL` | Network file. |
| `--human-model <path>` | `KATAGO_HUMAN_MODEL` | Optional human SL network, for the `human` AI and human-like policy. |
| `--port <n>` | `KATAGO_BRIDGE_PORT` | Port on 127.0.0.1. Default 41950. |
| `--allow-origin <url>` | `KATAGO_BRIDGE_ALLOW_ORIGINS` | Another page origin to accept. Repeat it, or separate origins with commas. |
| `--token <text>` | `KATAGO_BRIDGE_TOKEN` | A fixed token of at least 16 characters instead of a random one, so the saved URL keeps working across restarts. |
| `-- <args>` | | Passed to KataGo as they are, e.g. `-- -override-config numAnalysisThreads=4`. |

### Security

Any page open in any tab can try to connect to 127.0.0.1, so the bridge does not
trust a connection just because it is local:

- It listens on 127.0.0.1 only, so other machines cannot reach it.
- The `Host` header must be its own address (`127.0.0.1`, `localhost` or
  `[::1]` with its port). That defeats DNS rebinding, where a site points its own
  name at 127.0.0.1.
- The page's `Origin` must be on the allowlist. By default that is
  `http://localhost:5173`, `http://127.0.0.1:5173` (the dev server) and
  `https://teozeng.dev`. Add a preview build (`http://localhost:4173`) or your
  own deployment with `--allow-origin`.
- The URL carries a random token that the bridge prints at startup and checks
  in constant time. A page without it is turned away, so treat the URL like a
  password.

A refused page is told why, and the app turns that into advice: a wrong token
(close code 4401) or an origin not on the list (4403, with the `--allow-origin`
flag to add it). The terminal names the refused origin too. The page only learns
the network's file name, never its path on disk.

### How requests map onto KataGo

`src/engine/katago/remoteProtocol.ts` translates between the app's requests and
KataGo's [analysis engine protocol](https://github.com/lightvector/KataGo/blob/master/docs/Analysis_Engine.md).
`src/engine/katago/remoteClient.ts` handles the connection.

- **Perspective.** The app keeps every number from Black's point of view: win
  rate, score lead, `lcb`, `utility` and ownership. KataGo's default config
  reports from the side to move, so the bridge starts KataGo with
  `reportAnalysisWinratesAs=BLACK` and every query also sets it in
  `overrideSettings`. `test/fixtures/katagoAnalysisRecordings.json` holds real
  KataGo 1.16.4 output for the same searches under both settings, and the tests
  check that both convert to the same payload.
- **Position.** Moves go out as GTP vertices, and handicap or set-up stones as
  `initialStones`. The app does not send the root's stones, so the client takes
  them to be the stones on points nobody ever played, then replays the game to
  check. When the replay does not reproduce the board (a set-up stone was
  captured, or the node was edited), it sends the last two moves, then the last
  move, then the bare position. Simple ko is kept whenever the last move is
  known. In those fallback cases, superko cycles longer than two moves are
  lost. If KataGo still refuses the history, the query is retried once as the
  bare position.
- **Komi.** The app's komi already includes the handicap compensation, so
  queries set `whiteHandicapBonus` to `"0"`. KataGo only takes whole or half
  points, so komi is rounded to the nearest half point.
- **Search settings.** Visits, time limit, PV length, wide root noise,
  fill-dame-before-pass, conservative pass, playout doubling advantage, root
  policy temperature, avoid/allow moves and the region of interest (sent as
  `allowMoves` for the side to move) all carry over. Settings that only concern
  the browser search do not apply: backend, batch size, maximum children, tree
  reuse and the model URL.
- **Progress and cancellation.** Live updates use `reportDuringSearchEvery`.
  Stopping, or a newer request in the same group, sends KataGo's `terminate`.
- **Evaluations.** `evaluate` and `evaluateBatch` are one-visit queries, read
  from KataGo's raw network values (`rawWinrate`, `rawLead`, ...).
- **Human-like policy.** This needs `--human-model`. Without it, queries go out
  without the human profile (KataGo would refuse them otherwise), the console
  notes it once, and the `human` AI plays the engine's move.

### When something goes wrong

The app does not quietly fall back to the browser engine: you chose the native
one, and the weaker browser network's numbers would be misleading. If the bridge
is not running, analysis stops with an engine error that says so and how to
start it. **Use browser engine**, in the same settings section, switches back. If
KataGo exits, the bridge passes on the last lines KataGo printed, closes
connections, and stops.

Two tabs can share one bridge. Each tab's queries are kept apart, and a tab can
only cancel its own.

Browsers treat 127.0.0.1 as a secure address, so Chrome, Edge and Firefox let the
published HTTPS site connect to `ws://127.0.0.1`. Safari may block that as mixed
content; there, use the dev server (`npm run dev`, `http://localhost:5173`).
Recent Chrome versions may ask whether the site may access devices on your local
network the first time. Allow it, or the connection is refused.

## Feature Extraction

The worker converts the current `BoardState` plus previous boards, recent moves,
komi, rules, and conservative-pass setting into KataGo v7-style tensors:

- Spatial input: 22 channels over the active board.
- Global input: 19 values.
- Recent history: up to the last five moves.
- Ko and previous-ko features.
- Liberty maps and ladder features.
- Area features for Chinese rules.

This work is optimized with reusable typed-array scratch buffers so repeated
analysis does not allocate heavily.

## MCTS Analysis

`MctsSearch` combines neural network policy/value outputs with PUCT-style tree
search. A normal analysis request can control:

- Visits and maximum time.
- Batch size.
- Maximum child moves.
- Top-K candidate count.
- Principal variation length.
- Region of interest.
- Root noise.
- Random symmetry sampling.
- Tree reuse.
- Ownership mode: `none`, `root`, or `tree`.

The returned payload includes root win rate, root score lead, score self-play,
score standard deviation, visits, policy, ownership, ownership standard
deviation, and candidate moves with visits, priors, point loss, win-rate loss,
score, PV, per-move PV visits, LCB, and optional move ownership.

Root values are stored from Black's perspective.

### What the search does, and where it comes from

The search follows KataGo's own behaviour rather than a generic PUCT loop. The
ported pieces, with the C++ they mirror:

- Node statistics are rebuilt from a node's children after every playout
  (`recomputeNodeStats`), so noise pruning and sibling downweighting apply at
  every node rather than only in the final report.
- Move ranking uses play selection values with LCB, not raw visit counts
  (`getPlaySelectionValues`, `getSelfUtilityLCBAndRadius`), and the principal
  variation follows the same values at every depth.
- Root symmetry pruning searches one copy of each symmetrically equivalent move
  and puts the copies back into the output with `isSymmetryOf`
  (`markDuplicateMoveLocs`).
- The root ending bonus and the four-passes pruning keep the endgame tidy
  (`getEndingWhiteScoreBonus`, `isAllowedRootMove`).
- Subtree value bias corrects a node's own evaluation using what the search has
  learned about positions with the same local pattern (`SubtreeValueBiasTable`).
- Uncertainty weighting gives a visit less weight when the network says its own
  judgement is still moving (`computeWeightFromNNOutput`). Only networks from
  model version 10 on predict this; older ones, including the bundled small
  network, weight every visit equally.

## Human-like Moves

KataGo 1.15 added a second network trained on human games, which predicts the
move a player of a given rank would make rather than the best move. Settings can
point at it (`b18c384nbt-humanv0.bin.gz`); the analysis itself always comes from
the main network, and the human network only adds a `humanPolicy` to the payload,
which the policy overlay can draw instead of the engine's own policy.

Profiles follow KataGo's `humanSLProfile` names: `rank_20k` through `rank_9d`,
`preaz_*` for pre-AlphaGo style, and `proyear_1800` through `proyear_2023`. The
official download does not send CORS headers, so Settings also accepts a local
path under `public/models/` or a file loaded from disk for the session.

The report and the move info panel use the same numbers the other way round: how
often a player of the configured rank plays the move that was actually played, so
a review can say whether a move was a normal choice at that level or an unusual
one, rather than only how many points it cost.

The same network drives the `human` AI strategy: instead of playing the engine's
move, the bot samples from the human policy at full temperature, which is what
KataGo recommends for imitating a rank rather than beating it. Passing is left to
the engine, because the game records the network learned from often omit passes.
The moves that policy likes are also given a couple of visits in every analysis,
so the report can say what the move a player of that rank would choose costs.

### Playing level

The Game Report's Playing Level card reads a level off the human network: for
each player it scores up to 30 of their moves, spread evenly through the game,
under ten rank profiles from 20k to 9d, and reports the rank under which those
moves are most likely (`src/utils/rankEstimate.ts`, `rankEstimateRun.ts`;
the worker's `katago:human_likelihood` request runs one batch of ten profiles
per position). It is a maximum-likelihood fit to a network trained on KGS
games, not a rating: no results go in. The range shown is where the summed
log-likelihood stays within 2 of the best; games kept with "This was me" are
added together, which narrows it.

How well it does, measured in Node with the same code:

- Pro games (go4go, seven sides): six peaked at 9d, the top of the grid; the
  seventh at about 6d, with a range from 3d to the top.
- OGS games (24 ranked, even, human-against-human 19x19 games of at least 120
  moves; 48 sides from 20k to 4d; 24 moves per side): rank correlation with
  the players' OGS ranks 0.79; median error 2.7 ranks; within 4 ranks for 31
  of 48 sides; off by 8 or more for 7. The range held the OGS rank for 38 of
  48 (79%), with a median width of 8 ranks. Readings averaged 0.55 ranks
  weaker than OGS; OGS and KGS ranks are not the same scale, and no
  correction is applied.
- The worst misses are mid-kyu players whose sampled moves fit every kyu
  rank about equally; the peak then drifts to the weak end ("at most 4k, best
  fit 20k or weaker"), which is why the card keeps the range's far end.
- Openings say little: the first 22 moves of a pro game read 3d and 4d.

### Finished games

Two passes end the game. Under area scoring the result is then a matter of
counting, so the search scores such a node exactly instead of asking the network
about a filled board, which is off-distribution and unreliable. Territory rules
need the dead stones agreed first — what KataGo's encore is for — so under those
the network keeps judging the position as before.

### Restricting the search

`avoidMoves` (KataGo's own name for it) removes moves from the root's options
without touching the policy the overlay draws. The command palette's "Analyze
without the top move" uses it to answer what the rest of the board is worth when
one move dominates the reading. A region of interest restricts the root the same
way, and the two compose.

## Analysis Modes

The store uses the engine in several ways:

- Interactive analysis: current-position search for the board UI.
- Continuous analysis: automatically refreshes as the current node changes.
- Quick game analysis: value-only batch evaluation for a fast whole-line scan.
- Fast game analysis: low-visit MCTS over the current line.
- Full game analysis: requested-visit MCTS over selected nodes or mistakes.
- AI move selection: runs analysis and chooses a move through the configured
  KaTrain-style strategy.
- Self-play to end: repeats AI move selection until the game is complete.

The main-thread `analysisQueue` handles cancellation, staleness, priority, and
cache reuse before requests reach the worker.

## AI Strategies

The strategy list mirrors KaTrain concepts: `default`, `rank`, `scoreloss`,
`policy`, `weighted`, `pick`, `local`, `tenuki`, `territory`, `influence`,
`jigo`, `simple`, and `settle`.

Most strategies choose among candidate moves using visits, policy, score loss,
or shape/territory heuristics. `simple` and `settle` need per-move ownership,
so they request slower analysis with move ownership enabled.

## Verifying Evaluation Accuracy

The engine is a from-scratch reimplementation, so "is it strong?" and "is it
telling the truth?" are separate questions. Two test files answer the second.

`test/engineGolden.test.ts` pins the raw network against KataGo itself. KataGo's
repository records the output of its own binary running
`g170-b6c96-s175395328-d26788732` -- the model this repo ships -- on a 5x5
position, in `cpp/tests/results/runNNOnTinyBoardTest.txt` (white to play,
Tromp-Taylor, komi 7.5, default symmetry 3). The test rebuilds that position,
runs it through the shipped parser, graph, input planes, and post-processing,
and compares win rate, score mean, score mean squared, lead, the full policy,
and the full ownership map. Everything matches to within a permille, so a
failure means one of those layers changed meaning.

`test/engineAccuracy.test.ts` checks properties that must hold regardless of
what the network says:

- **Colour-swap antisymmetry.** Swapping every stone, swapping who is to move,
  and negating komi produces a bit-identical input tensor, because the net only
  sees "me" and "them". Any asymmetry in the reported black-perspective numbers
  is a sign-convention bug. This is checked exactly, not approximately.
- **Komi direction and magnitude.** Raising komi must lower black's score lead
  and win rate, and a point of komi must be worth roughly a point of lead.
- **Ownership against score.** Under area scoring the ownership map sums to
  black's area minus white's, so the sum minus the reported score should recover
  komi. This ties the two heads together and catches a transposed board.
- **Rotation independence.** The net is only approximately equivariant, so this
  bounds the noise rather than asserting equality; a spread far beyond that
  bound means an indexing bug in the planes or the ownership readout.
- **Reproducibility.** The same position analysed twice must give the same
  territory estimate, or the ownership overlay flickers and a user cannot tell a
  real change from noise. See root symmetry handling below.
- **Frame consistency in search.** Per-move win rate and score lead must sit in
  the same black-perspective frame as the root, and `pointsLost` must be
  measured from the mover's point of view for both colours.

Both files skip themselves when `public/models/katago-small.bin.gz` is absent,
so `npm test` still works before `npm run fetch:model`.

### Root Symmetry

Leaf evaluations inside the search use randomized symmetries, which decorrelates
their errors and is what KataGo does. The root is different: it is evaluated
once and its numbers are what the user reads. Randomizing it there adds noise
without averaging anything away, so the root always uses a fixed symmetry, and
averages several of them when the backend is fast enough
(`rootSymmetrySamplesForBackend`). On the shipped 6x96 network a single view can
be off by as much as 0.25 of ownership on a point compared to another view of
the same position.
