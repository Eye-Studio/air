# Geometric Liquid Volume Calibration

2026-10-03 offline single-component calibration. It is NOT a per-frame solver,
GPU sparse implementation, glass/floor-constrained reconstruction, local mass
transfer model or ordinary game feature. Physical particle motion is unchanged.

## Authoritative Geometry Layer

The unchanged directed trilinear volume enclosure now lives in
`engine/water/surface-volume.mjs`; the old native tool reexports that exact
function. Calibration imports shared geometry, not native/tool code. Existing
analytic oracle regressions and a function-identity check preserve the move.

`calibrateLiquidSurfaceVolume` takes an exact dense32floatheader+vec4field,
positive target volume and explicit absolute mass tolerance. It returns a
candidate f32 iso and a conservative occupied-volume interval. Caller arrays
and physical simulation data are never mutated. No midpoint volume estimate
is used for acceptance or bracket decisions.

The admissible lower threshold is the next f32 above the largest boundary
node scalar. Every boundary face is then strictly outside by trilinear
convexity. The upper threshold is the largest scalar, yielding zero volume.
If the closed field cannot contain the requested mass, calibration rejects;
it never lowers the threshold through the boundary to manufacture volume.

Volume is non-increasing in iso. Update a bracket only if the certified
interval is entirely above/below the TARGET; testing only against tolerance
window endpoints prematurely rejected otherwise solvable GPU cases. Accept
only when the ENTIRE interval lies inside target+-tolerance. Target endpoints
round inward using TwoSum error direction and adjacent f64 values; ordinary
addition widened a demonstrated acceptance window by4.44e-16m3.

## Work Limits And Certification

`accepted` certifies the caller's mass window. `converged` and `limitedReason`
describe the stricter internal volume oracle request (one quarter of the
caller tolerance). They are deliberately different claims. A work-limited
VALID enclosure can still fit entirely inside the caller window and certify
that window. It must NEVER be called an oracle-converged result or accepted
point estimate. If its interval does not fit, calibration refuses uncertainty.
An explicit coarse-window regression demonstrates this distinction. Independent
review withdrew its initial objection after checking the mathematical contract.

Iteration count1..64, each oracle work/depth/frontier bound, f32 bracket
resolution, exact field capacity and closed-domain checks remain enforced.
Refusal reasons include no-closed-surface, closed-domain-capacity,
volume-uncertainty, threshold-resolution and iterations. No hidden widening
of the requested mass tolerance or deletion of particles.

## Actual GPU-Field Result

Inputs are the3375 actual Vulkan nodes from the1mm15cubed geometric fixtures,
not a freshly generated CPU surface. The requested mass window is+-2percent:

| Case | Target m3 | Iso m | Certified occupied fraction |
| --- | ---: | ---: | --- |
| One particle | 5.12e-7 | -0.00004110276495339349 | 99.2934..101.6378percent |
| Two coincident particles | 1.024e-6 | -0.0013262592256069183 | 99.4013..101.5476percent |

The uncalibrated duplicate previously represented only47.95..50.04percent of
its mass. Calibration now certifies the doubled volume on that SAME GPU field.
The internal oracle remains frontier-limited, not converged. This offline run
takes substantial CPU time; it is not suitable for every game frame or proof
of water performance/shape quality.

## Reproducible Input Gate

```text
node native/tools/calibrate-liquid-geometric-volume.mjs .air-agents/liquid-geometric.json .air-agents/liquid-geometric-results.json .02
```

The CLI requires unique named successful GPU publications and complete query/
particle counters. Each query must exactly match the canonical split-f32 dense
lattice; unrounded min/step/node values, holes/nulls and oversized batches
reject before publication/copy. Non-volume numerical fixtures are skipped.
It reconstructs the scalar field metadata without altering GPU node values.

Full921JS tests and production build pass. Latest focused calibration/CLI
tests cover the unchanged native reexport, exact analytic tent volume, failure
budgets, no mutation, certified work-limited bounds and inward endpoints.
Codex Locke verified20002 endpoint cases exactly with BigInt and closed the
demonstrated rounding finding. Cursor implemented the bounded CLI/tests in
101.425s with no scope violations; main added f32 canonicality and duplicate
fixture-name guards. Both workers are terminal, no paid retry.

Next: independent local/component mass assignment and solid-clipped volume.
Shifting an already clipped field's threshold would incorrectly expand water
through floor/glass: solid exclusion must not move with liquid calibration.
Then sparse GPU calibration/reconstruction and ray medium integration, with
evolving images, volume/contact and matched frame-time evidence. No scene
visual or FPS acceptance is claimed by this milestone.
