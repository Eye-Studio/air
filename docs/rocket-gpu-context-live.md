# Rocket GPU timing correlation — live WebGPU capture

## Findings

1. **One valid instrumented capture PASS** on owned Chrome ports **49411/49412**, profile under run-root only. URL `framePerf=1&gpuPassPerf=1&gpuTimingCorrelation=1`. No root build/deploy; no user Chrome.
2. **Correlation ring nonempty + submit context:** capacity 120, count **120**, dropped **0**, **withContextCount=120**. Context carries `reliefCurrent=single-point-v3`, `reliefRequested=point-pair-v3-v4`, `reliefState=queued`, `atmosphereReady=true`, `reflectionBase=compiling`, 632×352.
3. **Lit GPU samples (steady n=120):** med/p95 **12.124 / 13.573** ms. Pass medians: `pro-atmosphere` **2.949**, `direct-tiled-light-transport` **3.473**, `pro-trace` **4.653**. Exact phase: core ready + lit atmo/direct/trace; pair leaf `directLighting` still queued (`waitingFor=active-image`); reflections.base compiling.
4. **Prior 88.6 ms slow candidate state NOT reproduced** on this run (single capture; **no causal claim**). Full A/B not repeated.
5. **Read-only GPU telemetry:** `gpuCapability.available=true` only. Adapter name / clocks / utilization **ABSENT** in export/`deviceSession` cache counters only.

## Setup

- Source worktree rev `0558795f…` dirty; staged JS only: `%TEMP%/rocket-packaged-gpu-corr-candidate-2026-11-18T16-58-46-438Z` (`prelude.5ad7036281.js`, `app.6db675f7e9.js`; instrumented presenter/webgpu true).
- Fixture: `%TEMP%/rocket-packaged-world-data-fixture-2026-11-18` bin sha `c1b04e59…` (pre-GPU same-origin prove PASS).
- Harness: TEMP `rocket-prelude-stage-tools` + point handler. Raw: `%TEMP%/rocket-packaged-gpu-corr-run-candidate-2026-11-18T16-59-10/results/`.

## Phase-tagged correlation checkpoints

| Phase | wall≈ | corr count / ctx | gpu med | notes |
| --- | ---: | ---: | ---: | --- |
| pre_gpu | 0.1s | — | — | `checkpoint-pre-gpu.json` |
| first_real_frame | 9.9s | 15 / 15 | ~6.8 | preview/trace; atmoReady false |
| core-or-deadline | 9.9s | 15 / 15 | ~6.8 | core ready |
| transition-deadline | 191s | 120 / 120 | 12.32 | lit passes present |
| steady_after_ready | 191s | 120 / 120 | **12.12** | primary capture |

## Checks / gates

| Class | Status |
| --- | --- |
| Source staged rebuild (no root npm) | PASS |
| Fixture / same-origin point | PASS |
| GPU correlation ring + submit context | PASS (runtime) |
| Lit sample capture | PASS |
| Slow 88.6 ms state | **not reproduced** |
| Adapter/clocks/utilization | OPEN (absent) |
| Pair activation / phase-matched A/B | OPEN (not run) |
| Visual/HDR/FPS/deploy | OPEN / not claimed |

Verdict: `correlation_live_ok_lit_no_slow_repro`. Preserve raw checkpoints + `raw-diagnostics-*.json`; owned Chrome cleaned.
