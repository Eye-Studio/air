# Remaining Terrain Refinement Demand

CPU-only source inspection and bounded preparation; no runtime activation,
shader changes, GPU run or FPS acceptance.

## Bounded Diagnostics

`prepareAdaptivePackedReliefTile` now accepts `diagnosticLimit` (default0,
integer0..64). It retains only the last started round's first failing training
triangles: parameter coordinates, local positions, observed stencil residual
and local target. Arrays are frozen; metadata allocation is bounded. Existing
early stencil termination means observed residual is NOT the full maximum.
Diagnostics do not perform new samples or change refinement. A partial sample
budget failure can leave only the already-observed subset, not a full census.

Reproduce with the exported `prepareFarTerrainProbe({viewAware:true,
diagnosticLimit:16})` in `tools/far-terrain-preparation-probe.mjs`.
The same authored10km fixture retains33,428calls. All11 last-round failures
are near u=.482..492,v=.501..509, not the outer tile boundary. Their observed
residuals are .095..144m, local targets .111..152m. Two already exceed the
actual target; the other nine fail the unchanged80% training threshold, but
early termination prevents treating them as complete target passes.

## One Graded Seed Candidate

Generic `initialParameters:{u,v}` optionally supplies strict normalized seed
knots, each exactly initialSegments+1 finite entries, strictly increasing from
0to1. Arrays are snapshotted before source callbacks. Omission preserves the
uniform seed and original result shape. `initialParameterKey` identifies the
chosen knot arrays; existing monotonic publication generations still own the
actual mesh. No cache may treat this key as source or accuracy certification.
Refinement midpoints, topology, UVs, stencils and holdouts use existing paths.

ONE fixed candidate uses both axes `[0,.25,.45,.49,.5,.51,.55,.75,1]`, the same
128 initial triangles, all original budgets and unchanged80% training target.
Run `prepareFarTerrainProbe({viewAware:true,gradedSeed:true,diagnosticLimit:16})`.
Result REJECTED: eight-round budget exhausted,49,865calls,4,229triangles /
2,136vertices. Two badtriangles moved to u=.425..43125,v=.525..52625.
Both already have .3094m observed residual above .2823/.2851m local targets.
No holdouts, tile or validation. More work and fewer unresolved triangles is
NOT acceptance or an optimization. No further seed sweep/cap increase follows.

## Verification And Next Gate

Tests preserve original v4 counts, prove diagnostic-on/off work equality,
bounded immutable output, knot ownership under source mutation, strict input
rejection, parameter coverage/winding and conforming in-tile edges on the
synthetic graded surface. Fixed fixture tests preserve BOTH failed policies.
This does not qualify arbitrary views, adjacent-tile seams or first roots.

Independent specialist review warns that seed redistribution can move failures
and wide outer cells can cost more; this happened here. Next needs an actual
convergence/topology improvement with global work accounting, not manually
tuning knots against this frame. Primary scalar fallback remains authoritative.
