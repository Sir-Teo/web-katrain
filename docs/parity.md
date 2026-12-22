# Gates and parity

What must pass before a change lands, where each check runs, and how that
compares with the sibling repos. Any check a sibling has and this repo lacks is
either adopted or explained here.

## Locally

```bash
npm run verify               # typecheck, test:typecheck, lint, test, build
npm run audit                # dependency audit; CI and so the deploy, not verify
npm run test:embedded        # the built-in C++ engine and AI moves in Chrome; build first
npm run test:viewport        # Chrome over raw CDP: 11 viewports, interaction checks
VIEWPORT_CPU_THROTTLE=6 npm run test:viewport  # slower-CPU diagnostic
```

Tests live in `src/` and `test/`; `test:typecheck` covers `test/`, which
`typecheck` does not.

## Where each check runs

| check | `verify` | `ci.yml` (pull requests, and called by the deploy) | deploy (push to `main`) | `nightly-engine.yml` (daily) |
| --- | --- | --- | --- | --- |
| typecheck / lint / unit tests | yes | via `verify` | yes | no |
| `audit` | no | yes | yes | no |
| built-in engine in Chrome (`test:embedded`) | no | yes | yes, by calling `ci.yml` | no |
| device benchmark page (`test:benchmark`) | no | yes | yes, by calling `ci.yml` | no |
| browser suite (`test:viewport`) | no | yes | yes, by calling `ci.yml` | no |
| search-driving engine suites (`ENGINE_TESTS=1`) | locally, unless `CI` is set | skipped | skipped | yes |
| built-in engine against desktop KataGo (`test:parity`) | no | no | no | yes, both modules |
| search benchmark (`npm run bench`) | no | no | no | yes, recorded as an artifact |

The deploy calls `ci.yml` and publishes only when all of it passes, so a push
to `main` goes live after the browser checks, not beside them.

A failing night opens one issue, "Nightly engine tests are failing", through
`scripts/report-nightly.mjs`. Further failing nights update it, and the next
good one closes it.

## The three apps

| | web-chess | web-katrain | web-xiangqi |
| --- | --- | --- | --- |
| `verify` steps | typecheck, lint, test, build | typecheck, test:typecheck, lint, test, build | typecheck, lint, test, openings, library, smoke, parity, build:react |
| Browser suite | `test:ui:browser` (Playwright) | `test:viewport` (raw CDP, no dependency) | `test:ui:layout` (Playwright) |
| Where the browser suite runs | `ci.yml` (PRs + main) | `ci.yml` (PRs + main) | `ci.yml` (PRs + main) |
| Node in CI / deploy | 20 / 20 | 24 / 24 | 20 / 20 |
| Deploy gates | audit, lint, test, build | all of `ci.yml` | audit, build (WASM), verify |
| Hostile-input sweep | `src/__fuzz.test.ts` | `src/__fuzz.test.ts` | `src/__fuzz.test.ts` |
| Input ceilings | search query; library PGN 512KB; backup 8MB; auto-save 2MB | search query; SGF import 5MB; auto-save 5MB; model upload 128MB; verdict scan 4000 nodes | search query; import text 200KB, UCI moves 1024, tree nodes 1024 |

The differences are deliberate: the `verify` lists follow what each app has to
check, web-katrain drives Chrome without a browser dependency, and Node versions
are pinned per repo (what matters is that CI and deploy agree within a repo,
which `test/workflowNodeVersion.test.ts` checks here).
