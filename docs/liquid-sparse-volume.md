# Sparse Liquid Occupied Volume

## Implementation And Invariants

`engine/water/sparse-surface-volume.mjs` exposes
`encloseSparseLiquidVisibleVolume(publication, {status, ...options})` for the
version3 GPU field described in `docs/liquid-sparse-geometric.md`.
Admission and lattice helpers are shared in `engine/water/sparse-publication.mjs`
with the CPU ray reference described in `docs/liquid-sparse-rays.md`.
It rejects failed/incomplete publications, impossible visit counters, invalid
pose/clock/metrics, noncanonical scalar records, nonzero inactive storage and
inconsistent shared nodes. Neighbor comparisons cover faces, edges and corners;
the ownership map is bounded by tile count, not a million node-string keys.

Coordinates match WGSL: f32(pitch * f32(tile * tileCells + local)). Converting
the integer index before multiplication matters at the f32 integer limit.
Collapsed lattice coordinates reject. Every tile owns its cells exactly once;
duplicated shared nodes never duplicate occupied volume.

`engine/water/surface-volume.mjs` provides one shared directed adaptive
integrator, `encloseDirectedLiquidVolumeCells`, used by dense and sparse
wrappers. All sparse cells enter one global frontier/refinement budget.
Scalar occupancy, floor half-spaces and curved glass exclusion are classified
jointly, never by multiplying unrelated volume fractions. Ambiguous records
snapshot producer arrays. Canonical corners must agree with ordered bounds.
The generic dense integrator does not inherit the sparse local4096m restriction.

`engine/water/glass-pose-domain.mjs` derives the immutable material mask from
the field's committed f32 pose, not current controls. The diagnostic
`tests/glass-pour-gpu.html?capillary=1&sparseField=1&sparseVolume=1` enables
offline readback/integration. This CPU oracle is not part of gameplay frames.

## Evidence, 2026-10-04

Full `npm test`:1312 passed,0 failed,40.401s; `npm run build` passed,
app.70e4a1f52e.js. Focused dense/sparse/glass suites:41 passed.
Independent Codex review found and then verified fixes for malformed cells,
mutable producer arrays, GPU integer conversion, impossible empty counters and
an accidental dense coordinate restriction. Existing bounded dense comparisons
retain their results. Cursor's earlier timed-out partial candidate was reviewed,
its four incorrect fixtures corrected and then integrated; no paid retry.

Actual NVIDIA Ampere production pour,483 particles,dt0.025,3substeps and
4density iterations, recorded in
`.air-agents/sparse-occupied-volume-pour-20261004.{json,png}`.
Target volume:0.0002472959930059915m3. Joint-clipped occupied bounds:

| Simulation seconds | Lower/upper fraction of particle volume |
| --- | --- |
| 0.025 | 91.14% / 93.13% |
| 0.75 | 75.71% / 77.07% |
| 2.75 | 72.65% / 77.52% |
| 4.0 | 21.43% / 35.95% |
| 4.975 | 10.98% / 20.66% |

All five enclosures exhausted the million-refinement budget: converged=false.
Their requested uncertainty is NOT accepted. Nevertheless conservative upper
bounds below98% already reject the requested mass window. Last sparse field:
1018tiles,742122finite nodes,status[0,742122,1018,2146176]. Old dense field
rejects1049191required nodes against1048576capacity. Console errors empty.
Offline CPU integration costs5.47..8.20s/checkpoint, not FPS or GPU time.

This browser evidence precedes the final admission-only CPU review fixes.
Final-source runtime rerun was interrupted by the diagnostic server exiting;
the resulting in-app error-page URL then blocked browser-tool navigation.
No repeated failing navigation or duplicate tab was used to claim acceptance.
Final CPU tests/build pass; final exact-source browser rerun remains open.

## Remaining Delivery

This proves raw weighted-center reconstruction severely under-represents
spilled liquid, not that the particle solver destroyed mass. Thin films and
isolated drops need mass-aware geometry/resolution, not an arbitrary tint or
blindly enlarged global iso. The rendered game still reads the dense format.
Sparse ray consumption, visible puddles, optical normals, native GPU execution
and matched gameplay timings remain open. Native's offline pose helper remains
duplicated until its separate uncommitted tooling can be integrated safely.
This milestone is not a finished-water release and does not deploy the website.
