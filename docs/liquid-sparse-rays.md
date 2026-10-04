# Sparse Liquid Ray Reference

`engine/water/sparse-liquid-ray-reference.mjs` provides the offline CPU
`intersectSparseLiquidRay(publication, {status, origin, direction, tMin, tMax,
isoLevel, maxEvaluations})`. It does not replace the active dense renderer.
`engine/water/sparse-publication.mjs` is the single version3 admission/lattice
contract shared with the occupied-volume oracle. Read liquid-sparse-volume.md
and liquid-sparse-geometric.md for field ownership and limitations.

The reference enumerates overlapping tile/cell AABBs, orders cell entry times
and solves trilinear cubics in each clipped cell's normalized unit interval.
Caller direction is preserved: t is a parameter, not implicitly meters.
Derivative critical points split monotone brackets; bisection finds crossings.
The field is not an SDF: sphere tracing and fixed-step sampling are prohibited.
Outward normals use minus the actual scalar gradient.

Only exactly zero direction components are parallel. Coefficients normalize
by a power of two; arbitrary scalar amplitude cannot invalidate the normal.
Strictly same-sign corner values prove absence by convex interpolation.
Nonzero near-zero critical/endpoint residuals remain explicitly unresolved,
not a tolerance-based hit. A degenerate gradient is also unresolved.
Exact dyadic BigInt evaluation of the original ray and published corner values
checks apparent zero contacts; rounded coefficient cancellation cannot certify
a tiny lifted tangent. Collapsed cell times require exact entering AND exiting
face contact before treating them as a point; otherwise they are unresolved.
An exactly clipped zero-time contact additionally permits a proven exiting
face with exact containment. A rounded tMax endpoint is not that proof.
This exact check is CPU-only and not an implementation for GPU shading.
Results separate valid hit/miss from exhausted and numerically unresolved;
neither invalid case may be used as transparent air by a renderer.

maxEvaluations bounds traversal/root work, not admission or cell sorting.
Those have fixed publication-capacity limits; this CPU algorithm is unsuitable
for per-pixel rendering. GPU sparse traversal/lookup now has a separate numerical
witness; see `liquid-sparse-gpu-rays.md`. Scene wiring remains open.
Exact binary tangencies are not a proof of general grazing robustness.

## Evidence

Cursor job sparse-liquid-ray-reference-20261004-v1-3dc45196 completed214.798s,
two allowed files/no violations. Coordinator extracted the duplicated decoder
and fixed candidate global-time cancellation, fixed absolute root/derivative
cutoffs, tiny-direction slab rejection and arbitrary gradient threshold.
Independent Codex review reproduced those candidate defects; their analytic
regressions now cover million-unit travel, tiny rays and low-amplitude normals.
Sixteen CPU ray tests pass. Final full suite1328passed/0failed39.527s; build passes
app.8d4448f725.js. These are CPU/build results only, not Naga compilation,
GPU execution, visible liquid, native execution or gameplay performance.
Independent corrected-source review closes the bounded CPU scope with30/30
ray/volume tests and independently reproduced cancellation/collapsed-span
negative controls. GPU/renderer and general grazing refinement remain open.
