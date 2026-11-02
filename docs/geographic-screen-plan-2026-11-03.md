# Geographic Source Bounds And Primary LOD

## Changes

`engine/terrain/geographic-sector-height-bounds.mjs` owns a restored canonical
snapshot (global, one fine-over-global, or one point-over-parent only). The old
packet-only bounds deliberately retain all active point extrema in EVERY cube
cell because they do not certify GPU point projection. The new CPU geographic
provider uses exact source metadata to intersect point support, including
dateline copies. Outside support it retains parent bounds; inside it queries
the owned blocked point index, with a one-node halo and numeric reserve.
This does NOT modify the old packet/GPU hierarchy policy.

For small nonpolar cells a bounded polynomial partition (64fragments/128knots)
tightens the enclosure against actual bilinear/blended source extrema. This
avoids an invariant halo-node height range for arbitrarily tiny geographic
queries. Work-budget exhaustion retains the wide enclosure; nonbudget failures
and contradictory enclosures reject. Fragment numeric allowance is included
once, not duplicated after review.

`queryGridVariation(cell,cells)` queries ALL dyadic microquads of the actual
grid. The maximum range bounds radial height variation within each emitted
microtriangle, including center/edge fan vertices. The primary projected-error
bound can use this smaller range, while whole-chunk bounds still govern
curvature, local-f32 packing and the enclosing spatial ball. It does not reuse
one source-fragment error as a whole cube-cell bound.

`planet-screen-error.mjs` requests microvariation only for unresolved chunks,
validates identity/finite values before clamping against the whole-cell range,
and retains the original policy when the optional callback is absent.

The owned source supplies an inscribed opaque sphere from its global radial
minimum with reserve. Optional primary-view occlusion requires the ENTIRE
enclosing ball inside the sphere's apparent disk and beyond tangent distance.
Strict margins retain horizon ambiguity. Each eye is tested independently;
one visible eye retains demand. This is not shadow/reflection/ray authority.

## Actual CPU Evidence

Same authenticated ETOPO/fine/point source packet32168675 used by prior local
mesh/field gates. NOT captured packet13691c. Fixed1280x720/60deg,200km altitude,
cells16, pixelError0.75, maxLeaves512. No caps or tolerance increases.

Initial complete run: equatorial0/0 view plans489 leaves,0.749597878px maximum,
650chunk queries and101 body-occluded leaves. Preparation7373ms. Everest view
27.9881/86.925 STILL exceeds512 and returns canonical-fallback-required after
26908ms. The implementation is NOT suitable for an unbudgeted UI/frame callback.
The final checker adds the old packet-only policy on the SAME authored source
for attribution; its complete raw result is retained with the initial result.
`docs/evidence/geographic-screen-plan-2026-11-03/{initial,final}.json` contains
both views. Final old-policy fallback occurs in BOTH views; newpolicy retains
489leaves at0/0 and fails Everest. Final7.421/26.405s durations include the
baseline check as well as new planning; they are not isolated speed comparisons.

This is a partial planning improvement, NOT a universal world LOD solution,
renderer integration, fast startup, GPU evidence, frame/FPS result or deploy.
Never hide the failed Everest view or publish only the successful camera.

## Verification

```text
node --test tests/geographic-sector-height-bounds.test.mjs tests/planet-screen-error-visible.test.mjs tests/planet-screen-error.test.mjs tests/planet-screen-error-cover.test.mjs
node tools/check-geographic-screen-plan.mjs ../single-point-cohorts-main NEW-report.json
npm test
```

Focused33PASS. Full3543tests:3485PASS,58skip,0fail in41.318s. No shader/build/
Cargo/browser/GPU/native execution this step. Independent Epicurus implemented
12provider tests and reviewed provider/interpolation/microgrid/occlusion code.
Tests caught null-level arithmetic coercion; parent cube validation now precedes
child-address arithmetic. Coordinator added independent camera-to-sphere ray
checks, front/horizon/inside/joint-view cases and malformed policy tests.

Owned snapshots, wrap/blend/poles, conservative source samples on all closed
cube faces, source mutation isolation, aggregate index budget, polynomial
fallback, every child microquad and level/grid limits are tested. Numerical
allowances remain heuristic, not formal interval or GPU certificates.

## Open Gates

Everest512budget failure, preparation latency, cancellation/worker ownership,
bounded moving-view publication, actual geometry cook/seams at the selected
global LOD, GPU visibility/root/normal agreement, real Earth frame/image/cost,
native parity and production deployment all remain open. Source/fields and
three-million-float packets are prepared/copied, not read or rebuilt per frame.
Original broad goal remains active. No existing user changes were reverted.
