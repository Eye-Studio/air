# Production Rocket relief admission (live diagnostics, 2026-11-18)

## Findings

1. **Blocker observed:** `reliefSource.state=queued` with `waitingFor=active-image` while `current=single-point-v3`, `requested=point-pair-v3-v4`, **pair not active**. Matches FG holder starvation (`foregroundPreparations.size>0`), not transmission-gate / QA suppress / stale-ready.
2. **Shipped diagnostics Blob** (`#downloadSceneDiagnostics`) captured via owned CDP (port **48881**); prior framePerf path had `renderer=null` because `EngineSceneDiagnostics` exposes only `bind`, not `exportActive`.
3. **Stages (one run, ~197s wall):** core-ready(~15s, warm cache boot `24/24 · 0.3s`) already **queued**/`active-image`, `core=compiling`, `reflections.base=compiling`, `atmosphereReady=false`, target `preparation=[]`. Queued coincides with core-ready (no separate label). Transition **deadline**(~196s): still **queued**/`active-image`, `core=ready`, `atmosphereReady=true`, `reflections.base` still **compiling**, target prep `[{id:trace,state:queued}]`, schema still **3**.
4. **Prod `4ad0fff26…`** match; Analytic shadow; method3 DOM null/untouched; 0 console/exceptions; owned Chrome cleaned.

Raw: `%TEMP%/rocket-production-terrain-profile-2026-11-18/results/admission-live/` (`summary.json`, `snapshot-*.json`, `raw-diagnostics-*.json`). Script: `profile-admission-live.mjs` (reuses TEMP CDP helpers).

## Prod `4ad0fff26` vs worktree `78d62fe2`

| Path | Delta vs prod |
| --- | --- |
| `getReliefSourceStatus` queued/`waitingFor=active-image` | **Same** encoding in `rhi/webgpu-pro-pipelines.js` |
| `ordinaryAdaptive: ACTIVE_SCENE==='earth' && !water` | **Same**; rocket→earth so adaptive migrate applies |
| `preferPointPair` in policy | HEAD-only; **not** wired from `app.js` |
| diagnostics `preparation:` | HEAD adds `getPipelinePreparationStatus`; **absent** on prod Blob (`preparation:null`) |
| Broader `app.js` / `webgpu*.js` | Large unrelated branch churn; not exercised on prod |

## Evidence classes

| Class | Status |
| --- | --- |
| Source / rev | PASS (`build-info.json` = `4ad0fff26…`) |
| Compile / build / Naga | not run (forbidden) |
| GPU runtime timestamps | not this gate (diagnostics CPU staging) |
| Visual | not claimed |
| Scene-diagnostics runtime | PASS Blob×2; stages exact above |
| Pair-active / transition | **OPEN** — never left `queued` by 196s |

## Unresolved runtime gates

- Pair bank never `compiling`/`prepared`/`ready` in window; `reflections.base` still FG-compiling at deadline.
- Identity of exact FG holder beyond `waitingFor=active-image` + `base=compiling` + target `trace` queued (not started).
- Branch changes not runtime-validated against production admission.
- No measured FPS / 3FPS acceptance from this capture.
