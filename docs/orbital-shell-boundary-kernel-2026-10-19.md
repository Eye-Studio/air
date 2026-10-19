# Orbital Shell Near-Wall Boundary Kernel

## Scope And Ownership

New shared, resource-free WGSL source:
`shaders/webgpu/orbital-shell-boundary.mjs`, export
`orbitalShellBoundaryWGSL`. This is a local short-wall primitive, NOT the
whole-orbit intersector or an activated glass-rendering replacement.
No production shader manifest, default material, game radius, physics contact,
native executable or existing transport path was changed in this milestone.

Coordinates are the existing local torus frame: X radial offset from the major
circle, Y torus axis, Z tangential. Inputs are the original ray and explicit
closed bounds, major radius, target tube radius and boundary feature
(1 inner, 2 outer). Inner normals point into the cavity; outer normals point
away from the solid glass. No ray-facing normal or inferred camera medium.

The tests use cavity radius125m and outer125.08m. Eight centimetres is a test
wall thickness, not a hard-coded kernel requirement or a claim the user specified
this exact material thickness. Preserve the125m cavity when authoring a shell.

## Method And Invariants

Rationalized torus radial difference avoids subtracting Earth-sized radii.
The query admits only short, near-unit-direction segments with0<=tMin<tMax<=0.5m,
major10000..1e8m, radius8..2048m, major>32radius, |origin components|<=4096m.
It uses real-arithmetic curvature bounds and a float slope margin to admit
monotone intervals, then bounded bisection. It returns hit, miss, or unresolved;
grazing, unsupported domains and clipping-envelope cases remain unresolved.
The geometric point stays on the original ray. The result carries a distance
error estimate; it is not a global millimetre guarantee.

An initial32epsilon budget based only on the resulting profile was WRONG when
large rational numerator terms cancel. Independent review found:
R10000, r8, origin[-804.05181884765625,0,3949], direction[1,0,0],
range[0,0.5], true root2.6947139986077673e-6m. That version returned a false
miss. Current budget includes absolute numerator terms and profile-normal
uncertainty in the slope bound; this close-root case now remains unresolved.

The32epsilon/error and slope margins are engineering bounds, NOT formally
certified operation-by-operation across all WGSL length/normalize/rounding
implementations. No exhaustive-domain proof claimed. Unknown must not be
silently converted into clear air by future transport integration.

## Independent Reference And Reproduction

`tools/orbital-shell-reference.mjs` uses binary64 dense stationary-point
bracketing and double bisection, including tangencies and second-root clipping.
It does not copy the GPU monotonic solver. Geometric expectedHit is separate
from GPU expectedStatus; a geometric grazing hit is never relabelled a miss.
47 input geometries include24 bounded hits,8 misses and15 unresolved cases.

`tools/orbital-shell-boundary-fixture.mjs` generates actual compute input for
the existing generic continuation probe. Two rows per geometry independently
check status/distance/feature/error-estimate containment and oriented normal.
Distance output is scaled0.01: unchanged generic probe tolerance corresponds to
about0.3mm. Observed errors below are much smaller; normal tolerance unchanged.
The expectation shader copies independent fixed oracle answers, not the kernel.

Reproduce with fresh output paths:

```text
node tools/orbital-shell-boundary-fixture.mjs .air-agents/shell.json
node tools/orbital-shell-boundary-fixture.mjs .air-agents/shell-cutoff.json --legacy-cutoff-negative
node tools/orbital-shell-boundary-fixture.mjs .air-agents/shell-budget.json --profile-budget-negative
```

Run `native/target/debug/glass-continuation-probe.exe <fixture.json>`, setting
`AIR_CONTINUATION_BACKEND` to vulkan or dx12. Optional
`AIR_CONTINUATION_CAPTURE` must name a fresh JSON readback path.

## Actual Evidence

Final kernel SHA256:
`de218dd2c0e13b11503111ce2981d3187c67899cf4e723e50b3f37c9f58f3977`.
Probe executable SHA256:
`44abd29a4c2d254710a4831d03a0550ec45160a16f626fe4ecefbf0c4569a0f8`.
Actual RTX3060Ti, driver617.42, EACH Vulkan and DX12:
94rows PASS, maximum measured distance error0.000023911707m,
maximum normal-component error1.192092896e-7. Pipelines actually compiled and
dispatched. Not an assembly-only check or complete optical scene.

Final raw inputs/logs/readbacks under primary `.air-agents/`:
`orbital-shell-boundary-20261019-r3.json`,
`orbital-shell-boundary-{vulkan,dx12}-20261019-r3{.log,-readback.json}`.
Both backends independently reject BOTH negative controls at unchanged answers:
old5cm launch cutoff loses an inner glass root; profile-only rounding budget
misclassifies the cancellation root as MISS instead of unresolved.

62 focused Node tests pass. Isolated clean source checkpoint full suite:
1182passed/0failed/2existing skips,1184total; web build passes. Independent
Confucius review found/fixed the cancellation defect, then found no further
concrete defect while explicitly rejecting a formal-certification claim.

## Remaining Integration

This primitive is not yet in production scene assembly; no image/FPS improvement
or deployment claimed. Need global nearest inner/outer boundary selection,
first-hit witness/provenance, opposite-pane crossing, opaque hoop/actor/water
comparison on every segment, dielectric IOR/Fresnel/TIR/Beer and bounded branch
handling. Keep geometric, air, glass and optical path lengths distinct.
The old1.035/1.12 heuristics and inside energy multipliers remain active.
Shader/camera/native/world default contracts and the full original goal stay open.

