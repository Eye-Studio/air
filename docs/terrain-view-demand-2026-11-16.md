# Combined Terrain View Demand

OFF CPU preparation policy, not a shipped FPS change. Existing uniform,
projected and frustum policies remain unchanged.

## Implementation

`engine/world/terrain-view-error.mjs::createTerrainViewError` composes the
existing guarded frustum classifier with the existing projected error metric.
Only triangles wholly beyond one common plane plus the maximum-error guard
receive the coarse maximum. Visible, straddling and guard-band triangles use
the unchanged projected metric. This avoids demanding 5cm behind the camera.
Immutable versioned viewKey includes all projection inputs; publication accepts
it only through explicit policy `view`, never as secondary/physics geometry.
No runtime setting/default, source packet, shader, cap or probe stencil changed.

## One Fixed CPU Comparison

`node tools/far-terrain-preparation-probe.mjs --view-aware` uses the same
authenticated v4 packet, authored 10km rectangle and original budgets as
`docs/terrain-view-publication-2026-11-16.md`. The original projected-only
failure remains pinned in tests, not replaced by the new result.

Combined policy: 33,428 source samples, last completed topology 2,840 triangles /
1,437 vertices. Original: 96,582 samples, 21,589 triangles / 10,913 vertices.
These are deterministic work counts, NOT execution-time or same-quality mesh
measurements. Combined policy still FAILS the unchanged eight-round gate:
11 bad triangles remain. Holdouts did not start; tile=null, validation=null.
No GPU/browser test, continuous/first-root/coverage certificate or FPS claim.
Do not raise rounds or retry parameters to disguise the failed gate.

## Architecture Review

Codex specialist reviewed existing source, no edits/probes. IO scheduling in
`engine/terrain/tile-residency.js` and regional focus scheduling in
`engine/terrain/lattice-residency.js` already exist. Equal-lattice welding in
`engine/terrain/patch-collection.js` does not support mixed-LOD seams. Adaptive
red/green propagation is currently in-tile only. A future multi-cell frontier
must share edge refinement and ONE aggregate calls/holdouts/triangle/vertex
ledger; multiplying existing caps per tile is not an optimization.

Next investigate the unresolved refinement demand/topology, not bigger caps,
duplicate IO schedulers or unchanged full-RHI trials. Canonical scalar fallback
remains mandatory until actual view coverage, precision and full-frame cost pass.
