# Packaged Rocket fairness scheduler A/B (2026-11-18)

## Findings

1. **Matched packaged A/B ran** (no source HTML/CDN import-map). Candidate = dirty
   worktree fairness `rhi/webgpu-pro-pipelines.js`; control = same snapshot with
   **only** that file reversed to `HEAD` (admission-worker delta inverse).
2. **Pair fairness admission not exercised.** Both arms stayed
   `regional-v1` / `requested=null` / `unrequested` for ~188s (schema1). No
   `point-pair-v3-v4` prepare/start/activation; nothing for `admitOneBackground`.
3. **First real frame + reflection base completed on both.** Candidate first frame
   **6498ms** (gpuMed 2.82, n=15); control **6963ms** (2.49, n=33).
   `reflections.base=ready`, atmosphereReady, core ready; 0 console/exceptions.
4. **Steady after-ready GPU** (n=120): candidate **12.65 / 12.78ms** med/P95;
   control **13.14 / 13.24ms**. Not a fairness-delta certificate (no pair work).

## Setup / hashes

Stage `%TEMP%/rocket-packaged-fairness-ab-2026-11-18T15-15-51-354Z` via
`rocket-prelude-stage-tools`; harness pattern `rocket-prelude-validate-2026-11-18T13-03`.
Source HEAD `4b798e397…` + staged fairness pipelines. Serial owned Chrome:
candidate **49241/49242**, control **49243/49244**. URL
`/ground/?scene=rocket&framePerf=1&gpuPassPerf=1`. RO junctions to `gl/dist`.

| Item | Candidate | Control |
| --- | --- | --- |
| pipelines.js | `eab88952…` fairness | `7e8a4539…` HEAD reverse |
| app bundle | `391d5533…` | `219a77c0…` |
| character | `3221518e…` | same |
| DEM tiles-60s / relief-10min | `d226a282…` / `7106dddf…` | **match** |

## Reflection prep (perf.now leaf prep ms)

| Leaf | Cand | Ctrl |
| --- | ---: | ---: |
| trace / directPrepare / atmosphere | 2472 / 4188 / 5069 | 2737 / 4755 / 5124 |
| directLighting / specularLighting / specularSolar | 21956 / 24884 / 13334 | 22545 / 26458 / 13340 |
| specularCompose done @ | 82821 | 85827 |

Raw: `%TEMP%/rocket-packaged-fairness-run-{candidate,control}-2026-11-18T15-16/results/`
(+ stage `compare-summary.json`). Owned Chrome cleaned both arms.

## Evidence / unresolved gates

| Class | Status |
| --- | --- |
| Source/package staging + DEM endpoint match | PASS |
| Compile/Naga/root build | not run (forbidden) |
| GPU first-frame + steady samples | PASS; not fairness-isolated |
| Visual / HDR | not claimed |
| Relief pair admission/activation | **OPEN** — never requested either arm |

Why this packaged dirty snapshot never requests `point-pair-v3-v4` (prod had
single-point→pair `queued`) remains OPEN and blocks fairness discrimination.
No FPS/deploy/MetalFX/native acceptance.
