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

## Residual attribution and negative control

tools/geographic-raster-residual.mjs reconstructs screen barycentrics and
perspective-correct original camera-relative positions, then evaluates their
metric length. It does not interpolate vertex distances. Unsnapped projected
vertices match the CPU ray oracle within14.25 micrometres, while differing from
actual raster by3.215mm maximum /0.882mm RMS. Snapping viewport coordinates to
the diagnostic1/256pixel grid reduces actual raster residual to0.10683mm maximum
/0.02708mm RMS, with no missing pixels. Worst residual pixel changes528->85.
This strongly supports subpixel setup as the dominant sampled contribution;
it is not proof of the driver's precise rounding/tie rule or a portable bound.
JS F64 transform/interpolation differs from GPU F32 arithmetic; clipping and
shared-edge ownership are not fully emulated. No tolerance was widened.

Fresh actual D3D12 control run completed in the770ms combined CPU-test/GPU
command, exit1 as intended: baseline2mm gate remains false, while raster shifted
one metre toward camera is detected at ALL4225pixels (distance residual minimum
0.9999847412m, maximum1.163598672m). Report explicitly records accepted=false.
The CLI now saves both controls and the failed gate before returning nonzero,
rather than losing the negative control at the first assertion.

Archive docs/evidence/geographic-raster-controls-20261113/gpu.zip:88106B,
SHA256605933dfa99d66753970b12bc69771f683d687fd1e12814cd9be752be5ef60f7.
Padded baseline hit payload SHA256ed85deb4ccd9a2ed83656b03e1f79e21471cda049584145bfac7235a97319c69;
shifted SHA25606bd430a1a012e613b073a2222ada000b23957e9727092c5f2ddc79ebf08c7a0.
Three focused CPU tests pass, including analytic planar-depth interpolation.
This is a useful explanation and detected negative control, not an accepted
portable raster/query error contract, production terrain or FPS improvement.
