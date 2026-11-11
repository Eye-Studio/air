# Finite Point Angles: Component Qualification

## Scope And Implementation

OFF candidate, not production or a completed Rocket FPS fix. Mobile355e83811
ancestry is preserved. No browser tabs, certificates or GPU settings changed.

`shaders/webgpu/point-zero-angle-source.mjs` strictly matches the captured
point-pair v3/v4 parent1 source and exactly one `pointHeightCoordinate` body.
It changes only its two angle calls and inserts `pointHeightAngleFinite`:
for x>=1 and abs(y)<=x*2^-12, return y/x; otherwise retain atan2(y,x).
Name collisions, repeated transformations, comment/range/body drift reject.
No runtime registration, bindings, scene data, iteration caps or defaults change.

This explicitly changes the arithmetic graph. It does NOT extend the accuracy
guarantee of raw atan2 to zero/subnormal y. For real z=y/x in the guarded range,
abs(z-atan(z))<=abs(z)^3/3<=4.851e-12 radians, before rounded operations.
For the applicable normal x range, scaling by2^-12 is exact exponent scaling.
References: [WGSL floating-point accuracy](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).

`engine/world/point-finite-angle-envelope.mjs` bounds the actual quotient branch
with existing rounded division/FTZ reserves. Mixed predicates union clipped
quotient bounds with sign-separated normal atan2 tails; x=1 straddles reject.
`boundPointRayCoordinates({stablePointAngles:true})` exposes the new graph;
`buildComposedReliefEnvelope` propagates the option explicitly to point paths.
Parent ERP and the original atan2 interval primitive remain unchanged.
Default false replays historical models exactly; old source captures keep their
immutable historical SHA, not a claim that the new code ran in those captures.

## Actual Evidence

CPU operation-model replay uses all273 original clipped Sun rays, original
maxQueries128/minSpan.25/maxDepth32, no missing or overlapping leaf segments.
With opaqueActorElision/affineVertical/heightPolynomial/supportCrossings and
stablePointAngles, all273 classify clear in12237 queries, versus prior
273UNKNOWN/18803. These are complete covers in the NEW CPU operation model,
not GPU-certified continuous traversal or validation of unchanged canonical WGSL.
Tests enforce exact outcomes and counts, not just total input count.

Actual Dawn D3D12 / NVIDIA RTX3060Ti job27604 terminal0,1489.584ms owner wall:
- 12305 full-field samples, eight components each, original and candidate.
- All98440 component words unchanged; original also matches the independently
  retained original composed-field GPU capture byte-for-byte.
- 8055 samples bounded in all eight new model components;4250 conservatively
  unknown (opaque elision disabled to keep parent/camera component bounds).
- 43 isolated angle controls,23 quotient cases: signed zero, subnormal y,
  x=.5/1/2/6371000, signed thresholds and just-inside/outside thresholds.
- No GPU validation/device errors;10 owned buffers released.
- No frame timing, full rendered image or startup measurement in this job.

First job13488 terminated1 after successful dispatch/readback because its
checker requested camera components from an opaque-elided model.7buffers
released/no GPU errors. Checker corrected by disabling opaque elision for
all-component comparison, NOT by dropping component assertions. Failed owner,
logs, report and driver snapshot are retained separately in the same archive.

Archive `docs/evidence/point-zero-angle-20261112`,694798B,
SHA256 c65fe9130fd7a2ba682760a07f7fe3561ed2efc1852fe30111d45d19d3e30512.
`tools/point-zero-angle-evidence.mjs` rebuilds inputs, exact WGSL and bounds,
checks original independent raw outputs and reruns component/angle assertions.
Negative tests reject allzero buffers, changed field/source/input, widened
claimed bounds and missing cleanup. `sources.json` captures six direct changed
driver/model sources; unchanged dependencies remain repository/upstream sources.
This is sampled numeric evidence, NOT a universal compiler or device proof.
28 focused tests pass, including default historical replay and corruption cases.

## Reproduce And Next Gate

```text
node --test tests/point-finite-angle-envelope.test.mjs tests/point-zero-angle-source.test.mjs tests/point-zero-angle-traversal.test.mjs tests/point-zero-angle-evidence.test.mjs
node tools/point-zero-angle-gpu.mjs <dawn-index.js> <actual-sample-capture> <new-output-directory>
```

Next: implement bounded GPU hierarchy/traversal preserving positive coverage
and conservative fallback, validate completed queries (not the old1024-step
iterationLimit miss), then measure full-RHI atmosphere and ordinary Rocket.
Do not activate/deploy this helper alone or claim a frame-speed improvement.
No new production deployment; ordinary browser FPS, NVIDIA startup, space stars,
visual quality and broad native/mobile/XR parity remain open.
