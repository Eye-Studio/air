# Liquid subcell resolution and guarded range pruning

## Disappearing drops: a reproducible cause

`engine/water/subcell-liquid-witness.mjs` compares the current weighted-center
field, f32 global lattice and jointly floor-clipped trilinear occupancy against
an independent analytic spherical cap. It is diagnostic, not the new surface.
Cap volume is pi H^2 (3r-H)/3 for H=r+centerY-floorY, bounded by zero/full
sphere at the appropriate planes. It never multiplies separate mask fractions.

For the authored glass metrics (pitch0.008m, influence0.016m,
particle volume0.008^3m3), radius is0.0049628038m. A full isolated drop at
the center of a cell has NO positive lattice node: its trilinear occupied
volume is zero while the analytic volume is about5.12e-7m3. This is geometric
sampling loss, not evidence that the solver deleted particle mass.
The cell-center positive-node threshold is pitch<2r/sqrt(3), about0.00573055m.
Merely passing this threshold does not prove accurate volume: the below-limit
fixture still encloses only about41% of the floor-clipped analytic cap.
Resolution and mass-aware/subcell geometry must be handled together.

Eight focused regressions cover analytic identities, exact authored metrics,
phase translations, surviving vs disappearing drops and invalid inputs.
The witness bounds integer iteration before creating axes; tiny pitch cannot
hang while incrementing an unrepresentable integer. Canonical pitch, indices
and phases are validated. Directed integrator convergence remains separately
reported; do not use an exhausted refinement budget as a certified tolerance.
Cursor350a4572 completed243.399s, two allowed files, no violations; coordinator
fixed bounded iteration, canonical-input validation and exact query expectation,
and added the authored pitch/influence case. No solver/field radius or iso bump.

## Faster traversal without changing the surface

`shaders/webgpu/ray-liquid-sparse.js` optionally uses `sparseRayTileRange` only
with a healthy producer certificate. Its sorted z/y/x directory permits two
binary searches to exclude tile slabs outside the conservatively expanded ray
z interval. Inclusive comparisons retain boundary contacts. Scalar values,
roots, optical paths and accepted buffers are unchanged.

Before arithmetic, bit-based normal-or-zero checks reject subnormal operands.
The fast path bounds all origins/directions and times by1e6 and returns to a
full scan for any nonzero direction component below1e-20. This prevents both
overflow and skipped-axis slab uncertainty from being hidden as a clean miss.
Insufficient/underflowing endpoint padding also falls back to full scan.
Standalone readers still validate the complete directory, not only ray candidates.
`sparseRangePruning:false` retains the exact full-scan glass baseline.

## Matched actual GPU evidence, 2026-10-04

Run `tests/glass-sparse-runtime-gpu.html?optics=1&compare=1` through the existing
loopback static server/browser tab. Each of six pour checkpoints freezes the
same committed field and camera, alternates baseline/pruned draw order, drops
two warm-up pairs, and records seven timestamp samples per path. Every output
byte must match. The final reviewed-guard run reaches4.975s/errors[],970tiles:
baseline median14.417920ms, pruned6.815744ms at96x96, zero differing bytes.
At4s/474tiles:11.468800ms vs8.060928ms. Actual view shader SHA256:
`53c47cf8f11b06d9ef30625dec425116888ba6fa9f3be9f575c2b56ea066e17c`.
Evidence `.air-agents/sparse-range-optics-reviewed-20261004.{json,png}`.

These are optical-pass GPU timestamps, NOT gameplay FPS, native/Metal proof or
mass conservation. The inspected image still fails convincing persistent-puddle
acceptance. Remaining work: subcell/mass-aware surface reconstruction, broader
spatial acceleration, native integration and a clean playable public release.
