# Geographic raster/query camera check (not accepted)

The QA-only tools/geographic-raster-gpu.mjs uploads the prepared real base DEM
tile through the existing createRigidPrimaryPass. It compares the actual
rgba32float metric hit distance with bruteStaticMesh over the same packet.
No new renderer shader or production registration was added.

Camera helper uses EngineCharacterMath.mat4ViewProjRayMatch, a 65x65 viewport,
80 authored FOV, eye 256m above the tile anchor and far plane 1024m. Model
translation is minus the query-frame eye; shader camera is zero and normals
are already rotated. Two CPU tests check all pixel projections, rotated axes,
bounded input and handedness. Independent read-only worker review confirmed
the projection convention, cw winding and Euclidean-distance comparison.

Actual D3D12 Dawn attempt on 2026-11-13 exited 1 in 598ms. All 4225 CPU rays
intersect the tile, but the baseline raster distance differs by up to
0.003214033802692029m, exceeding the authored 0.002m acceptance threshold.
Do not widen this threshold without attribution. Raster subpixel precision
and interpolation are hypotheses, not an established explanation. The shifted
surface negative control was not reached. Raw padded hit data remains at
.air-agents/geographic-raster-20261113/shift-0-hit.bin (local diagnostic only).

Next: attribute raster/triangle distance residual spatially, test normal and
depth conventions, then qualify the shifted negative control and GPU BVH
comparison. This run is not raster/query agreement, canonical scalar-v4
equivalence, actual scene integration, an image check or a performance result.
Production files, local HTTPS server and published site are unchanged.
