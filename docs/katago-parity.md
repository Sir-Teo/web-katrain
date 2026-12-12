# Comparing web-katrain with KataGo

This report covers the **TypeScript engine**. See [Built-in KataGo](../native/README.md)
for the newer C++ backend and its independent desktop comparison.

The browser engine agreed with native KataGo on the top move for all 232 positions of Gu Li versus Lee Sedol and assigned the same point-loss band to every move **under controlled, cache-disabled settings**. The browser and native engines can give different answers in ordinary use. With the native neural cache enabled and fresh browser searches, 20 moves changed bands.

This comparison uses [web-katrain b4a558e](https://github.com/Sir-Teo/web-katrain/tree/b4a558e013ba3fd43aec75dc2e59209750fbf871) as the baseline and [KataGo 0dc9b4d](https://github.com/lightvector/KataGo/tree/0dc9b4d84cb0f48deac406c6cd97acc532fb0185) as the reference. The reference reports v1.18.2 and includes changes after the v1.18.2 release. The app probes for newer analysis features because a version string alone cannot distinguish these builds.

## Results

| Test | Top moves agreed | Mean absolute lead difference | Worst lead difference | Different point-loss bands |
| --- | ---: | ---: | ---: | ---: |
| 8 visits, original browser, both caches off | 225 / 232 | 0.669 points | — | 43 / 231 |
| 8 visits, updated browser, both caches off | 232 / 232 | 0.000011 points | 0.000127 points | 0 / 231 |
| 8 visits, original browser, native cache on | 215 / 232 | — | — | 46 / 231 |
| 8 visits, updated browser, native cache on | 219 / 232 | 0.188 points | 3.708 points | 20 / 231 |
| 32 visits, updated browser, both caches off | 28 / 28 | 0.000032 points | 0.000657 points | Separate positions |

At move 217 of [Gu Li versus Lee Sedol](../src/data/sgf/__go4go_20051019_Gu-Li_Lee-Sedol.sgf), both engines already preferred H2. The original browser put Black ahead by 2.31 points. The updated browser and native engine give White a 0.39-point lead with both caches disabled. This changes the interpretation of the game even though the suggested move stayed the same.

The 8-visit test covers the starting position and all 231 moves under Japanese rules with 6.5 komi. It uses the game's actual move, the point-loss calculation in [nodeAnalysis.ts](../src/utils/nodeAnalysis.ts) and thresholds of 12, 6, 3, 1.5, 0.5 and 0. The engines identified the same 33 losses of at least three points with both caches disabled. With only the native cache on, four moves crossed that threshold, although the totals remained the same.

The 32-visit sample covers seven rules on one 9×9 sequence, plus turns 15, 80 and ten moves before the end of each of the seven bundled games. Some samples overlap. The biggest absolute policy difference was below 0.000003 per point. These tests measure agreement with one particular native configuration. They cannot establish equal playing strength or speed.

## What changed

### 1. Evaluations and game rules

- The browser reconstructs the Black-minus-White placement balance for territory scoring, including captured stones and setup positions. It passes the adjustment to live and grouped searches, quick evaluations, practice and human-model calls. A search updates the balance as it plays out a variation. Handicap compensation stays separate.
- The displayed root evaluation uses play-selection weights before the confidence adjustment. The graph search now credits a newly attached edge when the same board was already evaluated via another sequence. This accounted for two late-game discrepancies at 32 visits.
- Area scoring with superko suppresses the no-result output. Quick evaluations split no-result probability evenly when reporting win rate. Pass policy, history features, tax and terminal scoring follow the applicable rules. Territory playouts can progress through two cleanup phases.
- Chinese OGS/KGS, ancient territory, AGA button and Ing/GOE join the original presets. The first AGA button pass awards half a point and resets repetition history. Two subsequent consecutive passes end play. The scoring panel accounts for the button separately. An unknown SGF rule produces a warning naming the fallback.
- Relevant upstream code includes [board history](https://github.com/lightvector/KataGo/blob/0dc9b4d84cb0f48deac406c6cd97acc532fb0185/cpp/game/boardhistory.cpp), [network evaluation](https://github.com/lightvector/KataGo/blob/0dc9b4d84cb0f48deac406c6cd97acc532fb0185/cpp/neuralnet/nneval.cpp), [search traversal](https://github.com/lightvector/KataGo/blob/0dc9b4d84cb0f48deac406c6cd97acc532fb0185/cpp/search/search.cpp) and [analysis reporting](https://github.com/lightvector/KataGo/blob/0dc9b4d84cb0f48deac406c6cd97acc532fb0185/cpp/search/searchresults.cpp).

### 2. Reviews and saved analysis

- Review, library and puzzle checks use measured root visits when available. The requested budget remains visible. A timeout below the review threshold can be retried. A shallower result cannot replace a deeper one simply because it requested more visits.
- The saved evaluation key includes search settings, model identity and the position with its territory balance. Old records no longer match. The bundled network gets a stable identifier. Custom browser weights are scoped to the page session. Local KataGo uses an opaque bridge process ID so a restart cannot silently reuse another native model's review. The bridge URL and token stay out of the stored key.
- Saved reviews retain available diagnostics, warnings, ownership source and a compact root ownership grid. They omit full policy and move-by-move grids. Run fresh analysis when those are needed.

### 3. Native analysis and inspection

- Start [Local KataGo](engine.md#local-katago) using the updated bridge. The default origins include the project's GitHub Pages origin. Loopback, host, origin and token checks still apply. Clearing the native neural cache can affect searches in other tabs using the same process.
- The shallow review can send multiple turns of one line with per-turn priorities. Out-of-order replies return to the right positions. Branches, mismatched settings and incompatible histories use separate requests. The bridge tracks outstanding turns and scopes commands to each connection.
- Region and exclusion filters combine into a single legal form. Explicit setup boards preserve captured handicap stones during replay. Shortened histories and engine warnings accompany the analysis.
- In the command palette, choose **Focus analysis on the next recorded move** from the preceding position. Half the search is directed to that move in the active variation. The focused display leaves ordinary review grades intact. On local engines this requires focus support. The client also supports changing focus and cancelling individual turns programmatically.
- In Pro mode, expand **Engine details** in the notes panel for measured and requested visits, ownership source and available root, raw and human fields. Browser root ownership comes from the neural network. Native ownership and browser tree ownership average the search tree. Candidate payloads retain symmetry links, no-result estimates and available ownership uncertainty.
- See the upstream [JSON analysis protocol](https://github.com/lightvector/KataGo/blob/0dc9b4d84cb0f48deac406c6cd97acc532fb0185/docs/Analysis_Engine.md) for the meaning of each returned field.

### 4. Search and opponents

Open **Settings → AI/Engine → Advanced KataGo search**. Leave fields blank for defaults. The controls use KataGo parameter names where available.

| Control | Effect |
| --- | --- |
| `rootNumSymmetriesToSample`, `rootFpuReductionMax` | Set the root symmetry budget and first-play urgency reduction. The browser can still limit sampling by time. |
| Human profiles | Choose 20 kyu through 9 dan, pre-AlphaGo profiles, different ranks for Black and White or a professional year from 1800 through 2023. The human model must be available. |
| `humanSLRootExploreProbWeightful`, `humanSLRootExploreProbWeightless` | Choose the probability of exploring by human policy. Weightless exploration keeps that visit out of the parent's evaluation. |
| `humanSLChosenMoveProp` | Set the human bot's final policy blend in the app. |
| `aiGameTimeSeconds` | Set a soft per-side allowance along the current variation. The app reserves time for future moves and can spend less on obvious choices. Policy-only bots still ask for one evaluation. |
| Local controls | Tune exploration, repeated-pattern utility, player and opponent human exploration and experimental opponent visit limits. Anti-mirror play can also ask the native search to handle mirroring. |

### 5. Boards and model formats

The square editor supports 2×2 through 19×19. Standard handicap placement starts at 5×5. Under Built-in KataGo or Local KataGo, **Rectangular board** opens a separate study line without replacing the editor's game. Both dimensions must be between 2 and 19. You can import root setup, step to a turn, analyze it, play a suggestion and export the line. It rejects later setup edits and player overrides.

Browser uploads accept binary or decimal text weights, with optional gzip, for supported model versions 8–17 with version 7 inputs. The 128 MiB upload limit remains. The general file picker checks a text file's header before treating it as weights. Use an appropriate native build for older networks, larger files or supported ONNX workflows.

## Reproduce the checks

From the project root with Node 24, install dependencies and fetch the bundled network. The standard tests sample the game and include both late-game graph cases. The extended run checks the complete game, the 28-position sample and additional rules, passes, tiny boards and setup fixtures.

```sh
npm ci
npm run fetch:model
CI=1 KATAGO_FULL_GAME=1 npx vitest run test/katagoSearchParity.test.ts
```

To record the observed outputs, set `KATAGO_PARITY_REPORT` to a new JSONL path. The test appends one row per measured position. For the live transport check, point these variables to a compiled native binary and its config. Omit `KATAGO_FOCUS` on builds without the new command.

```sh
KATAGO_BINARY=/path/to/katago \
KATAGO_CONFIG=/path/to/KataGo/cpp/configs/analysis_example.cfg \
KATAGO_FOCUS=1 CI=1 npx vitest run test/katagoNativeIntegration.test.mjs
```

The numeric references use Eigen on CPU and TensorFlow.js WASM, the same g170-b6c96-s175395328-d26788732 weights, Black perspective, fresh trees, single-threaded search, a batch of one, symmetry zero, one root view, zero wide noise, conservative passing and ignored pre-root network history. The native analysis config uses these overrides.

```text
numAnalysisThreads=1,numSearchThreadsPerAnalysisThread=1,nnRandomize=false,nnForcedSymmetry=0,nnCacheSizePowerOfTwo=-1,nnMutexPoolSizePowerOfTwo=10,nnMaxBatchSize=1,rootNumSymmetriesToSample=1,ignorePreRootHistory=true
```

The cache-on comparison sets `nnCacheSizePowerOfTwo=14` and feeds the game in order. Browser child limits were 361 for the full game and 64 for the wider sample. The test allows less than 0.0005 points of lead difference at eight visits and 0.001 at 32 visits. It checks the top move exactly and also compares root win rate, raw win rate and raw lead.

## Remaining boundaries

- Production searches can reuse trees and network outputs, vary symmetries and stop on time. Cache behavior, parallel native search, subtree bias across re-rooting and time management still differ. The browser retains its visit, time, candidate and variation limits.
- The browser does not implement every phase-specific ko recapture and repetition rule for disputed territory. The editor still uses manual adjudication. Use native KataGo for disputed endgames and specialized rule configurations.
- Rectangular study uses a single line. Full variation trees for rectangular boards, larger custom boards, older browser inputs, browser ONNX inference, arbitrary config editing, a full GTP match controller and native GPU management remain outside this implementation.
- The playing-level estimator uses the browser model. Deeper human exploration depends on Local KataGo. Device-specific WebGPU behavior, strength across networks and human-bot calibration need separate measurements.
- KataGo's training, self-play contribution, opening-book generation, data mining and match infrastructure remain upstream.
