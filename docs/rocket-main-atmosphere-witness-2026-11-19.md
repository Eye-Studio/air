# Rocket Main Atmosphere Witness (2026-11-19)

Independent CURRENT-main regression witness for Rocket `pro-atmosphere`,
separate from any failed shader candidate. Tools-only; no runtime source patch,
no commit/merge, no browser tab/server/security/profiler/deploy.

## Verdict

**Prepare + input-contract smoke are runnable on main.** Real-workload GPU pass
is **fail-closed**: required pinned pad atmosphere textures/uniforms are
**absent** at `docs/evidence/rocket-main-atmosphere-pad-inputs-20261119/`
(override with absolute `AIR_ROCKET_MAIN_ATMOSPHERE_INPUTS`). Synthetic G-buffer
defaults are **refused** (not relabelled). Full Rocket RHI frame timing remains
**blocked** (`tools/rocket-rhi-frame-gpu.mjs` missing on main; donor inspected
read-only under packed-light-shadow `gl/tools`). Historical canonical-ground
**348.454912 ms** is not a current capture. Retired synthetic isolated median
**0.196608 ms** is **not equivalent** to 348 ms and is not remeasured here.
Browser **3FPS** remains **OPEN**.

## Artifacts / CLI

| File | Role |
| --- | --- |
| `tools/rocket-main-atmosphere-inputs.mjs` | Fail-closed pin loader/contract |
| `tools/rocket-main-atmosphere-witness.mjs` | Prepare / inputs / smoke / opt-in GPU |

```text
node tools/rocket-main-atmosphere-inputs.mjs smoke
node tools/rocket-main-atmosphere-inputs.mjs check
node tools/rocket-main-atmosphere-witness.mjs smoke
node tools/rocket-main-atmosphere-witness.mjs prepare .air-agents/rocket-main-atmosphere-witness-prepare
node tools/rocket-main-atmosphere-witness.mjs inputs

# After coordinator approval AND real pins present only:
AIR_ROCKET_MAIN_ATMOSPHERE_WITNESS_GPU=1 node tools/rocket-main-atmosphere-witness.mjs gpu <dawn.mjs> <abs-out> [pinDir]
```

## Pin contract (real pad workload)

Required under pin root: `manifest.json` (`kind=rocket-main-atmosphere-pad-inputs`,
`schema=1`, `synthetic:false`, `workload=real-pad-atmosphere`, Sun0/ground
512×320, bindings `[0,1,2,3,5,9]`), `uniform.bin` (496 B), `hit.bin`
(rgba32float), `normal.bin`/`material.bin`/`emission.bin`/`base.bin`
(rgba16float). SHA pins in manifest must match. Mismatch/absence → fail closed.

## Recorded CURRENT settings (authored pin)

- Scene intent: Rocket pad / Earth (`rocketMission`), Sun0/ground elevation 0°.
- Resolution pin: 512×320; FOV 70; atmosphere ON; auto-exposure off.
- Assembly flags from main `env/browser/app.js` Rocket path: `worldGeometry`,
  `orbitalGeometry`, `lineLighting`, `globalRelief`, dry `primaryWater=false`,
  `cooperativeAtmosphere=false`, `atmosphereQueryBudget=0`.
- Site: `ROCKET_SITE` + 1.7 m clearance pose metadata (authored, not tab state).
- Assembled production `atmosphere.wgsl` SHA256 re-checked on each prepare/smoke.

## Evidence levels

| Level | Status |
| --- | --- |
| Source / contract | **PASS** — assemble + pin schema smoke; missing-pin fail-closed verified |
| Compile / GPU pass | **BLOCKED fail-closed** — real pins absent; no synthetic fallback; no long GPU run |
| Full Rocket RHI / ABBAAB | **BLOCKED** — missing `tools/rocket-rhi-frame-gpu.mjs` on main |
| Visual / HDR parity | Not claimed |
| Measured full-frame / browser FPS / 3FPS | Not claimed; OPEN |

## Donor inspection (read-only)

Donor `rocket-rhi-frame-gpu.mjs` owns full Rocket pad fixture/readiness and
`RocketCapture/steady/pro-atmosphere` markers. Not copied into main. Retained
evidence has no authenticated Sun0/ground 512×320 atmosphere input dump set
matching this contract; foreign smaller `hit.bin` archives must not be reused.

## Limits / unresolved gates

1. Coordinator must supply pinned real pad dumps before GPU mode can run.
2. Even with pins, GPU times isolated `atmosphereMain` only (dummy scene storage
   beyond FrameUBO) — not full pad residency / Direct / Specular graph.
3. Do not compare pass medians to historical 348 ms or retire synthetic 0.196608
   as equivalence.
4. Full-frame ABBAAB needs promoted main tooling + separate budget.
5. No browser/runtime/FPS acceptance from this witness.
