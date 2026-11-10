# Zero-source atmospheric query elimination

## Runtime Successor

The candidate-only status below describes this qualification's original scope.
Shared runtime integration and successful public/LAN delivery are now recorded
in `sunless-runtime-integration-2026-11-10.md`. Do not rerun the qualified GPU
cores unchanged or mistake this receipt's historical RuntimeOFF for a current
host limitation. Ordinary image/daytime FPS/Metal remain unqualified.

## Implementation And Invariants

`shaders/webgpu/sunless-atmosphere.mjs::useSunlessAtmosphere` is an explicit
post-assembly scalar candidate, NOT connected to ordinary runtime hosts. It
guards only the solar optical-depth query in canonical camera/point-origin
integrals when `solarIrradiance(u.sunDirIntensity.w)` is zero. It does not
assume a nighttime horizon is dark: nonzero Sun power always retains the
original query and scattering expressions. The existing host packet policy
already supplies zero power when the user disables the solar source.

The twelve ordered density/view-extinction steps, ray clipping, RGB transmission,
record layouts, bindings, sample locations and final outputs are unchanged.
The physical `opticalDepthToSun` helper itself keeps its source-independent
meaning. Scalar vec4 and runtime RGB integrals are supported; cooperative kernels
and resolved-query continuation functions are not rewritten. Apply before final
pruning, never repeatedly. Signatures and unique calls are checked fail-closed.
Finite engine inputs are assumed; this is not a NaN-recovery policy.

Independent source review initially found accepted parameter-list mutations
and a second non-identical unguarded solar call. Both are now rejected. The
reviewer's 55 source tests pass; complete dry/wet scalar RGB render modules
also pass the existing standalone Naga validator. No new GPU resources.

## Actual Numeric GPU Check

Owned D3D12 child25808 exited0 in1.433s, no GPU errors. Four cases of kernel
construction (camera/point, zero/negative source) each execute16 homogeneous
medium cases. The instrumented original makes12 solar queries for the zero
source; the candidate makes0. All12 physical float words per case match the
original bit-for-bit, including all three attenuated background channels in
the zero-source case. Eleven active-source cases per construction retain their
query counts and match the independent spectral Beer/source reference.

Archive `docs/evidence/sunless-atmosphere-20261110/gpu.zip`,33210bytes,
SHA256 `24d5f15003a939981a255eace82968ab44c14f9ef055ec53cd8e773b37ca0a81`.
`tests/sunless-atmosphere-evidence.test.mjs` reconstructs exact sources, reads
raw float buffers and checks counters, physical output equality, independent
reference and a forged-extinction negative control. Instrumented query counts
are not performance measurements.

## Real Terrain Cost

The regional harness adds explicit `AIR_SUNLESS_ATMOSPHERE=0` or `36` modes.
They require actual v3 point input and compare original/candidate on identical
frame power, not a disabled-source candidate against an enabled reference.
The ordinary/default harness mode and runtime source are unchanged.

Zero-source child23432 exited0 in130.753s. Actual selected clean revision
d3da5fd28fa633843cd76dfa3fccbba641558980,512x320 close view, real v3/fusion,
resident4m terrain cohort and relief-only cohort. All112 complete Gbuffer/HDR
buffer comparisons are exact, including final queued frames.512 raw timing
records cover both variants and profiling modes;16 of64 samples are warmup.

| Terrain | Reference ms | Candidate ms | Reduction |
| --- | ---: | ---: | ---: |
| Resident |14.778368|12.124160|17.96%|
| Relief-only |14.090240|11.599872|17.67%|

`docs/evidence/sunless-point-zero-frame-20261110/qualification.zip`:19590250B,
SHA256 `992b6bc980caee00308015124d580d7d5163c42a2ed0636bdcbd32a1f21b5d4f`.
The deduplicated archive retains all original pins, sources, full frame
readbacks and raw timestamps, rather than dropping images from this A/B proof.
`tools/pack-sunless-frame-evidence.mjs` verifies source pairs and full buffers.

Before ordinary integration, the ENABLED-source comparison must also pass:
at least5% zero-source reduction in BOTH cohorts; enabled median overhead<=2%,
enabled P90 overhead<=5%, first/last-half median drift<=5% for each grouped
variant/cohort. These gates are fixed before reading the enabled result.
Pipeline API wall times are not controlled cold startup. Whole moving-game
FPS, ordinary image, browser/native integration, Metal and public deployment
remain open. This optimization alone cannot solve daytime planet cost.

Enabled-source child8756 then exited0 in112.376s. Its separate same-run pairs
are15.138816->14.942208ms resident and14.516224->14.286848ms relief-only.
The small1.30/1.58% differences are not claimed as a daytime improvement.
P90 is15.466496->15.466496 and14.942208->14.811136ms. All112 buffer
comparisons again match. Maximum grouped first/last-half drift across BOTH
runs/variants/cohorts is3.582%; the predeclared gates all pass.

Enabled archive: `docs/evidence/sunless-point-enabled-frame-20261110/qualification.zip`,
23946071B, SHA256
`6d75d51e13b614ad4e16de565ca90c200946e2cb70ce8a3e1f9fdcb49cc9c934`.
`tests/sunless-frame-evidence.test.mjs` checks both archives,1024 raw timing
records,224 buffer equalities and gate calculations. Rehashed forged image
controls must still fail complete-frame equality. Initial test execution
rejected both forgeries correctly but its expected error regex used `differs`
instead of the actual `differ`; fixed only that assertion wording. No GPU rerun.

## Focused Checks

```text
node --test tests/sunless-atmosphere.test.mjs tests/sunless-atmosphere-evidence.test.mjs tests/sunless-atmosphere-naga.test.mjs tests/sunless-frame-evidence.test.mjs
```

No Chrome tabs were touched. No ordinary renderer source, local build or public
deployment has changed. The full project goal remains active and incomplete.
