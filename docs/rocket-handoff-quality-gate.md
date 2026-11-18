# Late specular handoff — quality gate

Independent validator. No product edits/commit/deploy. Opt-in
`lateSpecularHandoff` in `rhi/webgpu-pro-pipelines.js` (default false).

## Findings

1. **Fairness / cancel / supersession (source + CPU):** Per-pass
   `reliefCompilerFairnessPassBoundary()` still precedes every reflection leaf.
   Handoff admits only with live `point-pair-v3-v4` consumers + active
   `single-point-v3` + no active `specular*` busy; destination compile is
   `foregroundOwned: true`. Cancel/Abort clears pending and immediately compiles
   specular on **active**; too-late / no-pair never divert. Behavioral proofs:
   enabled / cancel / too-late / deterministic + baseline in
   `tests/aerial-field-host.test.mjs`.
2. **Source-regex pin:** Old
   `await boundary; result.push(compilePass(passId…))` +
   `fairnessBoundaries:true` count===1 was stale (55/56). Replaced only after
   CPU behavior PASS with pins for boundary→handoff gate, destination
   `foregroundOwned` path, cancel fallback, default path, count===3.
3. **GPU (isolated TEMP stage):** Rebuilt corr stage from this worktree; enabled
   handoff **only** by TEMP app default patch (`lateSpecularHandoff=!0x0`).
   Ports **49531/49532**, fixture
   `%TEMP%/rocket-packaged-world-data-fixture-2026-11-18`, run
   `%TEMP%/rocket-packaged-gpu-corr-run-handoff-2026-11-18T18-31-52`.
   Verdict `core_ready_no_pair_activation`. Pair requested; never published
   (`waitingFor=active-image`). Prep order witness: `specularPrepare` → pair
   `trace` → `specularExpand` → `directPrepare` (FG-owned destination specular
   + fairness admits); `specularLighting` still preparing at end. Active lit
   passes present (`direct-tiled-light-transport` med 2.949ms,
   `pro-atmosphere` 2.556ms, corr n=120/120). **No perf-gain claim.**

## Checks

| Class | Status |
| --- | --- |
| Source fairness + cancel/fallback | PASS (reviewed) |
| CPU `aerial-field-host` + `compiler-admission` | **56/56 PASS** |
| GPU TEMP corr + point fixture (handoff isolated) | PASS run; pair publish OPEN |
| Visual / HDR / FPS / deploy | OPEN / not claimed |

## Unresolved runtime gates

Product host still does not wire `lateSpecularHandoff` (TEMP-only enablement).
Live pair publish with redirected reflections; browser/native 3FPS; measured
paired performance.
