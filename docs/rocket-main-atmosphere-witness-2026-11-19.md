# Rocket Main Atmosphere Witness (2026-11-19)

Independent CURRENT-main regression witness for Rocket `pro-atmosphere`,
separate from any failed shader candidate. Tools-only; no runtime source patch,
no commit/merge, no browser tab/server/security/profiler/deploy.

## Verdict

**Prepare + input-contract smoke remain runnable on main.** Isolated pad
texture-pin GPU is still **fail-closed** (pins absent; synthetic refused).
**Resident main Sun0 ground slowdown is now measured** (budget-off capture):
`pro-atmosphere` median **376.472 ms** of frame **387.121 ms**. Browser **3FPS**
and live-tab budget admission remain **OPEN** (not re-run here).

## Artifacts / CLI

| File | Role |
| --- | --- |
| `tools/rocket-main-atmosphere-inputs.mjs` | Fail-closed pin loader/contract |
| `tools/rocket-main-atmosphere-witness.mjs` | Prepare / inputs / smoke / opt-in GPU |
| `tools/rocket-main-rhi-timing.mjs` | Donor harness + abs main sourceRoot prepare |
| `.air-agents/main-rhi-sun-sweep-resident-20261119/probe/` | Resident main sun-sweep + provenance |

```text
node tools/rocket-main-atmosphere-inputs.mjs smoke
node tools/rocket-main-atmosphere-witness.mjs prepare .air-agents/rocket-main-atmosphere-witness-prepare
node tools/rocket-main-rhi-timing.mjs prepare
node tools/rocket-main-rhi-timing.mjs command
```

## Provenance (resident main capture)

| Field | Value |
| --- | --- |
| Probe | `rocket-main-fps-audit/.air-agents/main-rhi-sun-sweep-resident-20261119` |
| `sourceRoot` | `.../gl/.air-agents/rocket-main-fps-audit` |
| Owner | pid 7832, exit 0, 362591 ms, `deadlineExpired:false` |
| Adapter | NVIDIA RTX 3060 Ti / D3D12 32.0.16.2114 |
| Relief | `point-pair-v3-v4` ready; terrain+imagery resident |
| Timing | `gpuTiming.available=true`; warm 4 / measure 16 / 512×320 |
| Budget in capture | **absent / 0** (`input-settings.json` has no `atmosphereQueryBudget`; harness only sets 1e-4 under `AIR_ROCKET_ATMOSPHERE_BUDGET`) |
| Authored lights | `enableSun=1`, `headlamp:false`, `lightTransitions:false`, `authoredUiLightingSubset:true`, `lightIntensity:0` |
| Key SHAs | `ray-effects-atmos-entry.js` `66efc430…`, `ray-pro-effects-atmos.js` `b693e573…`, `ray-atmosphere.js` `9e3ec10c…`, `ray-atmosphere-query-budget.js` `adb61d11…`, `ray-intersections.js` `0cf11a6a…`, `webgpu-pro-pipelines.js` `9afc2eef…` |

## Condition → call path

Sun elevation **0**, pad pose, `cameraHeight≈343 m`. Measured
`sun·normalize(camPos−bodyCenter) ≈ −2.8e-5` (grazing), so the shipped budget
gate `|sun·radial|<0.1` **would** select bounded integration if budget>0.

Production path (browser + native dry-relief export builders present on main):

`atmosphereMain` → `applyProEffectsAtmos` → `integrateAtmosphereToResolvedSurface`
→ `integrateAtmosphereSegment` → per-sample `opticalDepthToSun` →
`intersectGravityBody` (global relief + footprint masks + local / replacements).
Pass assembly: `ray-pass-manifest` `atmosphere` / `atmosphereMain`.
Budget transform (when `atmosphereQueryBudget∈(0,1e-4]`, worldGeometry, no
water/clouds/coop): `rhi/webgpu-pro-pipelines.js` + `ray-atmosphere-query-budget.js`.
Browser Earth+global relief defaults 1e-4 (URL `=0` / water / precisionQA opt out).

Donor `docs/atmosphere-cost-attribution-2026-11-13.md`: outer shell already
exists; **global inner-sphere shortcut rejected**; samples do not share one Sun
visibility; do not rediscover quadrature CSE.

## Per-pass medians (ms) — last 16 frames

| State | Frame | pro-atmosphere | direct-tiled | specular-tiled | pro-trace |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sun0 ground | 387.121 | **376.472** | 0.459 | 0.786 | 0.655 |
| Sun0 horizon | 259.785 | 190.480 | 52.593 | 0.655 | 5.571 |
| Sun0 sky | 49.709 | 0.000 | 47.251 | 0.590 | 0.918 |
| Sun10 ground | 44.827 | 34.996 | 7.176 | 0.721 | 0.655 |

Simultaneous local lights are **not** the Sun0-ground bottleneck (direct≪1 ms).
Sun0 sky cost is Direct, not atmosphere. Terrain replacements stay on the OD
query path; they do not justify an inner-sphere miss.

## Rejected / do-not-retry for this symptom

- Point-statistics **memo** full-RHI: images exact, Sun0 ground slower
  (`point-statistics-memo-rhi-result-2026-11-15.md`).
- Parent-local / terrain-first / quadrature-reuse / actor-local Sun: prior cost
  rejects.
- **Global inner sphere**: rejected in donor cost attribution (packet minima ≠
  patch closure).

Historical budget-on reference (same pose family, not this bytes): Sun0 ground
frame/atmo **2.884 / 0.197 ms** (`qualified-atmosphere-source-sync-2026-11-15.md`).

## ONE next correction (falsifiable)

**Sole delta:** re-dispatch the **same** resident main Rocket RHI sun-sweep with
`atmosphereQueryBudget=1e-4` (`EngineAtmosphereQueryBudget.build` already on
main). No new field/memo, no global-first trial yet, **no inner sphere**.

| Expectation | Gate |
| --- | --- |
| Mechanism | Grazing `|sun·radial|<0.1` selects bounded segment; most OD terrain queries skipped when potential fits 1e-4 ledger (unoccluded keep, not zero). |
| Quality | Byte-exact or prior budget HDR contract vs budget-off twin; no darkening from false occlusion; replacements/masks unchanged. |
| Speed | Sun0 **ground** `pro-atmosphere` median **≤ 1.0 ms** and frame **≤ 5 ms**; Sun0 sky frame **not worse than +5%** vs this capture (atmo already ~0). |
| Fail → next | If main still ≥100 ms atmo with builder applied, inspect pass flags (`worldGeometry`/`primaryWater`/clouds/coop) before any new OD helper. |

## Limits / unresolved gates

1. This edit did **not** launch GPU; numbers are from the retained resident probe.
2. Live browser Rocket 1e-4 admission vs this budget-off fixture not re-verified in-tab.
3. Sun0 **horizon** remains expensive even historically with budget (~56–95 ms) — out of scope for this single ground correction.
4. Assembly/Naga ≠ GPU/visual/FPS. Browser **3FPS** OPEN.
