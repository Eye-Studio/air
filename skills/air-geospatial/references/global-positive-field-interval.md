# Global positive-field interval (experimental, OFF)

## Verdict

**Reuse GO** for unfused dry `single-point-v3` distance-only modules: the
production `globalSupportStep` positive-exterior certificate (`f > 0.05`,
`globalRelief[6]`, overlap/retry/tolerance unchanged) is identical on the
canonical `intersectGlobalReliefDistance` loop. Fusion gating exists because the
fused trace-sample rewrite is the shipped production path, not because unfused v3
distance arithmetic differs (`tests/single-point-relief-source.test.mjs`).

## Implementation

- Shared rewrite: `shaders/webgpu/global-support-step.mjs`
  `applyPositiveExteriorSupportStep`.
- Experimental host: `shaders/webgpu/global-positive-field-interval.mjs`
  (`unfused-v3` certificate via `singlePointReliefSource` marker).
- Manifest opt-in: `globalPositiveFieldInterval` in
  `shaders/webgpu/ray-pass-manifest.js`; default **false**; mutually exclusive
  with `globalSupportStep` and `pointSampleFusion`. Production RHI unchanged.

## Invariants

Same as global support step release
(`docs/global-support-runtime-release-2026-11-11.md`): no pipeline ABI/binding
change; preserve certified overlap, conservative retry, tolerance, shell exit,
iteration budget; never widen negative starts.

## Evidence

- `tests/global-positive-field-interval.test.mjs` — manifest gates, byte-stable
  default, Direct/atmosphere trace roots, shared-transform equivalence.
- `tests/global-support-step.test.mjs` — fused production path unchanged.
- `tests/global-relief-relaxation.test.mjs` — scalar loop certificates
  (grazing, all-positive miss) replayed with support patch in interval test.

## Limits

Not enabled in `rhi/webgpu-pro-pipelines.js`; no GPU timing or ordinary FPS
acceptance. Native overview path unaffected.

## Opt-in Vulkan float32 A/B (QA only)

`native_global_positive_field_interval_ab_gpu`
(`AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_GPU=1`, `AIR_GPU_BACKEND=vulkan|dx12`)
reuses the embedded ETOPO packet (overview v1, frame-boundary publish like
`native_earth_overview_relief_readback_gpu`) and `orbit_relief_gpu_tests` 1×1
primary readback on shared unfused `overview-v1` assembled trace pair:
`shaders/generated/qa/global-positive-field-interval-{baseline,candidate}.wgsl`.
Same rays: north pole, high-equator clear interval, near-DEM equator, outward
grazing miss. Primary gate is baseline vs candidate depth epsilon **1e-3 m**
(`POSITIVE_FIELD_AB_DEPTH_EPS`) on the shared embedded ETOPO packet; each hit must
match recorded ETOPO height within **20 m** (`DISTANCE_TOLERANCE_M`); at least
one ETOPO witness is required (`relief_witnesses >= 1`). CPU-only thin-root/blocker oracles stay in
`tests/global-positive-field-interval.test.mjs`. A deterministic **low-sun relief visibility**
witness in that file reuses embedded overview-v1 ETOPO: smooth-sphere solar ray unobstructed,
exact relief blocked, interval candidate root matches baseline within **1e-3 m**, plus a zenith
clear control; `direct-solar-visibility.wgsl` admits the shared interval transform only under
opt-in. `shadeSolarVisibility` still calls `directionalShadow`, which does **not** march overview
ETOPO for gravity-body receivers on Direct transport; GPU witnesses therefore exercise the shared
`intersectGlobalReliefDistance` root from the QA trace pair (same function embedded in the
`global-positive-field-interval-direct-solar-visibility-{baseline,candidate}.wgsl` modules), not
the solar-visibility scalar. Not ordinary runtime or FPS.

```text
cargo test --offline --release --manifest-path native/Cargo.toml --features native-jolt --lib gfx::orbit_relief_gpu_tests::native_global_positive_field_interval_ab_gpu -- --ignored --exact --nocapture
```

Low-sun Himalaya GPU (frozen foothills→ridge rays, relief on/off + zenith parity arm):

```text
set AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_LOW_SUN_GPU=1
set AIR_GPU_BACKEND=vulkan
cargo test --offline --release --manifest-path native/Cargo.toml --features native-jolt --lib gfx::orbit_relief_gpu_tests::native_global_positive_field_interval_low_sun_gpu -- --ignored --exact --nocapture
```

GPU zenith arm checks baseline vs candidate interval depth only; CPU `solarRayOccluded` zenith control stays authoritative for clear-sky semantics on this fixture.

Full-scene sibling `native_global_positive_field_interval_full_scene_ab_gpu`
(`AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB=1`): fixed Earth Ball view,
published embedded overview packet on both arms, production trace plus shared ABBA
harness; only Direct prepare and Atmosphere modules alternate baseline vs candidate.
Reports stage medians/pair deltas, primary identity (trace unchanged), HDR SHA and
top/bottom row peaks; not FPS or ordinary runtime.