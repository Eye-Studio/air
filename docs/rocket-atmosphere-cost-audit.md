# Rocket pro-atmosphere cost audit (offline, 2026-11-18)

Offline only. Sources: `docs/rocket-lit-control-only.md`; T19-16/T18-50
`%TEMP%/…/results/{summary,steady-progress,transition*,snapshot*,raw-diagnostics*}.json`;
`pipelines-hashes.json` + admission `worktree.diff`. No GPU/build/deploy.

## Findings

1. **Lit-window gap is real, not a preview miscompare.** Control `pro-atmosphere`
   med **4.325376** (p95=median) vs candidate **61.27616**/p95 **68.596**; frames
   **16.318** vs **88.605** (n=120). Direct **6.226** vs **20.840**; `pro-trace`
   near-match **4.653** vs **4.915**.
2. **Dims / UI branch / timing scope match; package + pair path do not.** Both:
   `632×352`, scale2, FOV70, height≈406.389, schema3, `single-point-v3`,
   `atmosphereReady`, atmo dens/thick=1, Sun 28°/135°/36, `gpuPassPerf=1`,
   `gpuPassTruncated=false`, label `pro-atmosphere` via `pro-${passId}` +
   `timestampWrites` (`rhi/webgpu.js`). Pipelines **7e8a4539…**
   (`hasFairness=false`) vs **eab88952…** (`true`); app/prelude also differ.
3. **Atmosphere WGSL builder absent from fairness delta.** `worktree.diff` only
   touches `admitOneBackground` / reflection `fairnessBoundaries` — no
   `buildRayPassWGSL('atmosphere')` edits. Source-path equivalent, not a proven
   identical GPU module binary.
4. **Counters: gap inside timed passes.** Pass-median sums ≈ frame medians
   (≈16.1≈16.3; ≈88.0≈88.6) → not empty bookend inflation. Selective
   atmo/direct rise with stable trace argues against uniform clock throttle;
   does not separate FLOPs vs in-pass queue-wait. Harness exports med/p95 only
   (no per-sample series).
5. **Near/far aggregates stable per arm.** Control transition→steady atmo
   **4.325**; candidate snapshot→steady **61.014→61.276** (not a spike).
   Candidate alone fairness-ran pair `trace` then held `directPrepare`; both
   still `specularLighting=preparing`/`base=compiling`. Cand +1 module/pipeline
   request; clocks/adapter absent.

## Rejected / non-causal

Lit-vs-preview compare (`rocket-relief-gpu-attribution`); fairness spin
(`rocket-relief-compiler-fairness`); actor-local sun/atmo +14.1% REJECTED
(`rocket-horizon-sun-cost-2026-11-11`); fixed-clock OFF / rejected field-query
promotion (`rocket-fixed-clock-atmosphere-2026-11-14`); fairness A/B without
pair request (~12–13 ms both; no 61 ms gap).
## One minimal diagnostic (acceptance)

Export presenter n=120 rings: `gpuFrameMs`, `gpuPassMs` for
`pro-atmosphere`/`pro-trace`/`direct-tiled-light-transport`, `sum(gpuPassMs)`,
`gpuPassTruncated`, pinned `pipelinesSha256`+`hasFairness`.
**Contention/gap:** residual `|frame−sum|` med >1 ms **or** atmo p95/median >1.5
with sparse compile-tied spikes while trace flat. **Sustained timed-pass gap:**
residual med ≤1 ms, atmo flat ≥50 ms, trace within ±15% of control. The latter
does not by itself prove extra shader work; distinguish branch/workload changes
from sustained in-pass contention with controlled inputs and hardware evidence.
No atmosphere shader rewrite based solely on these timestamps.

## Checks / unresolved runtime gates

| Class | Status |
| --- | --- |
| Offline artifact + source parity read | PASS |
| Compile/Naga/GPU/visual/HDR/FPS/deploy | not run / OPEN |
| Same GPU module hash / clocks | OPEN |
| Pair activation / fairness-isolated cost | OPEN |
