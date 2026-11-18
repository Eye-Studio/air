# Rocket lit control-only (no fairness) — final

## Findings

1. **Control GPU completed** on fresh root `%TEMP%/rocket-packaged-world-data-run-control-2026-11-18T19-16`, ports **49301/49302** (owned cleaned; ports free). No rebuild; candidate not re-run.
2. **Phase match vs candidate 88.6ms sample attained:** `reliefCurrent=single-point-v3`, pair requested/queued; `reflections.base=compiling`, `atmosphereReady=true`, core ready; pass set includes `pro-atmosphere` + `direct-tiled-light-transport` + `pro-trace` (+ output/post).
3. **Measured GPU (steady n=120):** control med/p95 **16.318464 / 16.7969** ms vs candidate T18-50 **88.604672 / 96.138**. Pass medians: atmo **4.325 / 61.276**, direct **6.226 / 20.840**, trace **4.653 / 4.915**.
4. **No-fairness pair path:** control pair `trace` stays `queued` (`waitingFor=active-image`); candidate had fairness-admitted ready `trace` + queued `directPrepare`. Not a same-admission A/B.
5. **Compiler leaves (transition diag):** FG through `directCompose` ready; `specularExpand` ready; **`specularLighting=preparing`**; pair relief prep empty of started leaves. Adapter name / GPU clocks: **not present** in export (`gpuCapability.available=true` only; `deviceSession` cache, no clock fields).

## Setup

Reuse stage `…/rocket-packaged-fairness-ab-2026-11-18T15-15-51-354Z/control` (pipelines `7e8a4539…`, `hasFairness=false`), fixture `…/rocket-packaged-world-data-fixture-2026-11-18` (bin sha `c1b04e59…`), harness `rocket-prelude-stage-tools`. URL `/ground/?scene=rocket&framePerf=1&gpuPassPerf=1`.

## Incremental phase GPU

| Phase | wall≈ | gpu med | atmo | direct | notes |
| --- | ---: | ---: | ---: | ---: | --- |
| first_real_frame | 10.4s | 7.01 | — | — | preview passes only |
| transition mid | ~53s | 5.37 | — | — | still preview |
| transition end / steady | ~191s | **16.32** | **4.33** | **6.23** | lit; boot text 118.1s |

## Checks / gates

| Class | Status |
| --- | --- |
| Source/fixture same-origin point | PASS |
| Compile/Naga/rebuild | not run |
| GPU lit control sample | PASS (runtime) |
| Phase-matched vs cand 88.6 | PASS membership/reflection; cost gap large |
| Visual/HDR/FPS/deploy | OPEN / not claimed |
| Adapter/clocks fields | absent in diag |
| Pair activation | OPEN (queued both arms; control never started pair leaf) |

Verdict: `core_ready_no_pair_activation`. Raw: run-root `results/{summary,steady-progress,timeline,raw-diagnostics-transition-deadline}.json`. Candidate baseline: `docs/rocket-relief-gpu-attribution.md` + T18-50 candidate root.
