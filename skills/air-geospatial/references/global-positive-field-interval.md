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

GPU zenith arm checks baseline vs candidate interval depth only. CPU zenith clear
control uses `decodeGlobalRelief.sampleHeight` / `globalReliefCoarseHeight` and the
frozen 60 km (plus extended 120 km analytic) march in
`tests/global-positive-field-interval.test.mjs`. Native `relief_sample_height_m` must
match that WGSL coarse path (`BASE_HEADER_FLOATS`/`GLOBAL_RELIEF_HDR` = 16, pixel-centre
`lon+180` normalization and pole caps). A prior QA mistake used texel offset word 8
(south-pole header) and a non-centred longitude formula (~687 m Node); an older native
helper used header offset 16 but still omitted the pixel-centre shift (~2217 m Vulkan);
both disagree with the shader (~2112 m at 27.5°N 86.3°E). Low-sun blocker/smooth-clear
remain geometry-backed at ~2112 m witness height; only the zenith arm contradicts the CPU
stepped / first-hit oracle (~2112 m clear). **Observed ETOPO hits (80fd07cb1 Vulkan, prior
fixture):** with `camera_height=0` at the biased `shadow_ro`, low-sun **69266.38 m**; zenith
**2112.12 m** (CPU clear); interval baseline/candidate still matched within 1e-3 m. **Observed
(aligned sampler, strict `camera_height=0` re-run):** low-sun **67762.22 m**; zenith **2112.1218 m**
(contradicts CPU). Those low-sun distances were **not** verified against the first-hit oracle.
**Inferred (not runtime-proven):** `uCameraHeight` (`bodyCenterRadius.w`) participates in
overview relief marching, so zero height at a ~6373 km ray origin can mis-scale the witness march.
**Current source (unverified Vulkan):** test asserts zenith miss and first-hit oracle; native
`relief_ray_view` supplies radial `camera_height` from f64 altitude at the world ray origin and
uses an orthonormal reference-axis fallback when forward ∥ geodetic up; center 1×1 rays still
follow `proCameraRay` at uv=(0,0) (`normalize(forward)` only — **inferred** right/up do not
deflect the center pixel at zero FOV offset). Post-fix Vulkan acceptance was **not** obtained
(tool rejection).

Full-scene sibling `native_global_positive_field_interval_full_scene_ab_gpu`
(`AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB=1`): fixed Earth Ball view,
published embedded overview packet on both arms, production trace plus shared ABBA
harness; only Direct prepare and Atmosphere modules alternate baseline vs candidate.
Reports stage medians/pair deltas, primary identity (trace unchanged), HDR SHA and
top/bottom row peaks; not FPS or ordinary runtime.
# Overview-v1 low-sun step-budget witness (2026-12-01)

RTX 3060 Ti / Vulkan, shared low-sun Himalaya QA ray: the default 192-step
overview-v1 march misses in both baseline and candidate. The same test binary
with `AIR_LOW_SUN_DIAG_MARCH_STEPS` reports a last miss at 1385 and first pass
at 1386; both hit at 7451.017 m. CPU zero-crossing witness is 7535 m (101 m
tolerance). Smooth-sphere and zenith controls pass at the extended budget.
This override affects only QA WGSL; it is not a proposed runtime budget.

The current interval policy can extend a local step only when it has a finite
local reach. Overview-v1 reports unbounded reach and the global rate, so that
rewrite cannot resolve this miss. An overview-specific candidate needs a
bounded angular domain, conservative height/radial bounds within it, and the
existing global fallback at seams or poles. Keep the 192-step QA gate strict
and remeasure full-scene timing before promoting any candidate.

QA-only cell bound (`AIR_LOW_SUN_DIAG_OVERVIEW_CELL=1`) now passes on Vulkan
at the unchanged 192-step budget: baseline misses, candidate hits at
7464.155 m versus the 7535 m CPU witness, and both clear controls agree.
`shaders/webgpu/overview-relief-cell.wgsl` bounds the radial rate and
the bilinear height derivatives within a 512 m angular neighborhood of one
cell. It falls back to the existing global rate near cell edges and poles.
This is one grazing-ray witness, not coverage of all cells or frame cost.

Trace-only Vulkan full-scene ABBA at 640x400 (`AIR_OVERVIEW_CELL_TRACE_AB=1`):
primary and HDR hashes matched, but paired trace time rose by 0.139 ms
(medians 0.552 to 0.692 ms, 16 samples). Direct and Atmosphere used identical
baseline shaders in both arms. Do not treat other-stage timing drift as a
benefit of the candidate or use this test as an interactive FPS measurement.

Gating the local bound to positive field <=128 m and absolute radial ray
component <=0.04 preserved the grazing hit and both clear controls. The
same 640x400 ABBA retained identical primary/HDR hashes; the paired trace
delta was -0.037 ms (medians 0.585 to 0.548 ms). Treat this as a small
single-view result, not a confirmed speedup across scenes or drivers.

Three repeats with the same binary retained identical primary/HDR hashes.
Paired trace deltas were -0.004608, -0.006144, and -0.002048 ms. For this
view, the measured cost is effectively flat; the larger initial -0.037 ms
should not be presented as a speedup.

DX12 on the same RTX 3060 Ti also passed the 192-step grazing witness
(7443.649 m, both controls clear) and the 640x400 full-scene ABBA. Within
DX12 the two primary/HDR hashes matched, and paired trace delta was -0.013 ms
(0.577 to 0.564 ms medians). The full test took 97.50 s wall time including
setup; that is neither frame latency nor an isolated shader compile timing.

A second Vulkan view (`AIR_OVERVIEW_CELL_AB_HIGH_VIEW=1`) at 120 km,
pitched -11.034 degrees toward the horizon, produced different primary and
HDR hashes. The sampled top/bottom luminance averages matched to four decimal
places, but that does not establish image equivalence. Paired trace cost
increased by 0.023 ms (0.375 to 0.396 ms medians). Leave the candidate in QA
until hit/miss and depth differences are classified. Other hardware remains
untested.

Depth classification of that 120 km Vulkan view: 397 miss-to-hit pixels,
0 hit-to-miss pixels, and 426 shared hits with a changed depth (maximum
31.5 m). The paired trace cost was +0.019 ms in this repeat. This explains
the different hashes but does not independently validate the gained hits.

A subsequent CPU field check reconstructed each gained ray from the camera
basis and pixel center, then sampled the same ETOPO packet independently of
the GPU marcher. All 397 rays bracketed a crossing within +/-200 m of the
reported hit; maximum absolute vertical field residual was 0.982 m. This
confirms a nearby crossing in this view, not first-root ordering for all rays.
An independent 50 m CPU sweep from the outer ETOPO shell to 200 m before
each reported hit found no earlier negative sample on any of the 397 rays.
Crossings narrower than the sampling interval are not excluded.

Native shader assembly emits the candidate as `qa/overview-relief-cell-trace.wgsl`
from the shared source and Naga validates it at build time. The ordinary
renderer profiles do not select it.

Windows runtime smoke: `AIR_PLANET_GLOBAL_RELIEF=1` plus
`AIR_NATIVE_OVERVIEW_CELL_TRACE=1` selects the separately generated runtime
trace only for Planet with a coarse overview-v1 packet. The default and Orbit
are unchanged. Both flag states produced 120 profiled Vulkan frames at
640x400 on RTX 3060 Ti; trace medians were 0.561 and 0.563 ms. This was a
startup smoke, not an isolated interactive benchmark or a default rollout.
