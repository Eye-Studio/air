# Sparse GPU Liquid Reader

## Implementation

`shaders/webgpu/ray-liquid-sparse.js` exports
`createRayLiquidSparseWGSL`. Concatenate the existing dense liquid factory for
shared hit types/cubic helpers and declare `liquidField: array<vec4f>` storage.
Version3 integer header/directory channels are bitcast, not numerically converted.
The immutable field/pose layout is documented in `liquid-sparse-geometric.md`.

`sparseLiquidFieldIntersect(ro,rd,tMin,tMax,maxWork)` scans tile AABBs and traverses
only overlapping cells with DDA. Trilinear scalar roots use segment-local cubics;
this is not SDF sphere tracing. Direction-aware internal-face ownership avoids
zero-duration preceding cells. The nearest hit cuts off later cells within one
tile, but remaining tiles still need exclusion because directory order is not
ray order. Work charges cover tile admission and visited cells; exhaustion is
explicit and cannot become transparent air or a certified nearest hit.

`sparseLiquidSample(p)` uses binary directory lookup after bounded full-directory
validation. Empty/unoccupied space returns `(-support,1)`, malformed lookup
returns validity0. Neighbor fallback requires the actual rounded tile plane,
not merely the integer cell index; otherwise gaps falsely resolve to prior tiles.
The published global f32 lattice is authoritative for bounds/interpolation.

## Evidence (2026-10-04)

Cursor job sparse-liquid-gpu-reader-20261004-v1-ae4c9b99 timed out300.692s with
two allowed candidate files/no violations/no final report. No paid retry.
Coordinator integrated and corrected traversal, samples and fixture scanner.
Independent Codex Galileo review reproduced nearer-hit loss, unnecessary work
exhaustion, face-start rejection, tiny-pitch outside failure and directory
admission gaps. Those shader fixtures now pass actual GPU execution.

`tests/liquid-sparse-ray-gpu.html` runs16cases/29rays on NVIDIA Ampere, errors[].
Reader shader SHA256:
`4b45ce40792272587fe88fdb2e59eb75116c1ef0188e62fcc580e751f4be55c7`.
Compilation, pipeline creation and numeric dispatch all execute, not just assembly.
Controls include malformed header, unvisited directory inversion and exhausted
budget. Every output must be finite; samples assert actual outside-air values.
Evidence: `.air-agents/sparse-ray-gpu-20261004.{json,png}`.

`tests/sparse-ray-reconstructed-fixture.mjs` runs the production GPU topology
and geometric adapters from two particles, then binds the SAME published GPU
buffer to the reader. Field/status readback establishes CPU oracle admission,
not a CPU replacement buffer. Eight tiles/5832nodes, five rays; maximum t error
6.37e-10 and normal error1.10e-7. Synthetic cubic fixture max t error5.97e-8.

The real-field witness exposed an overly strict CPU crossing bisection. Once
an original-ray exact sign-changing bracket is proven, exact dyadic midpoint
signs retain it even when the real root is not representable. Critical/tangent
uncertainty remains strict. A clipped zero-time cell requires exact exiting
face/containment; tMax containment cannot certify a collapsed interval empty.
The latter counterexample and nonrepresentable1/3 root have Node regressions.
Twenty-two focused tests and full1334tests pass; production build succeeds.

## Open Delivery Gates

This reader is NOT wired into the glass scene. Its frozen version3 pose/header
must not be interpreted as dense field metadata. Directory validation currently
runs per standalone sample; a validated immutable-publication certificate and
amortized host/GPU ownership are required before production optical taps.
There is no general malformed-node/tail/seam admission certificate in the reader.
Current producer publication guards and the CPU decoder remain authoritative.

Dense shared cubic residual, critical-point and scalar-amplitude limits remain;
negative outer-face/collapsed time contacts can be explicit uncertainty. Neither
validity0 nor exhaustion may be shaded as air. Sparse mass-aware films/drops,
visible persistent puddles, actual pour volume, native execution, optical images
and gameplay/frame-time acceptance remain open. This checkpoint is not a public
release; main/public retain their prior revisions.
