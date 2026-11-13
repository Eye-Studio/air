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

## GPU BVH seam regression found

The expanded test dispatches all4225camera rays through the existing static BVH
with1024node-visit budget and three untouched result-tail canaries. First attempt
decoded the float status incorrectly as u32; corrected before interpreting data.
The corrected canonical run has4181hits and44misses, not exhaustion. Misses lie
mostly on centre row/column and the tile diagonal. Do not use these misses as
planet-clear certificates. The earlier68ray cohort did not exercise these seams.

A QA-only ray-aligned edge predicate, tools/helpers/ray-aligned-triangle-candidate.mjs,
changes only triangleSource, not BVH/slabs/budgets/mesh/rays. It follows the
dominant-axis shear approach of Woop/Benthin/Wald, JCGT2013:
https://jcgt.org/published/0002/01/05/ . Unlike the complete paper algorithm it
has no F64 fallback or proven conservative traversal, so is NOT claimed universally
watertight. No barycentric epsilon, weight clamping or production replacement.

Actual candidate run:4225hits, max63nodevisits, max0.0000699205107m difference
from CPU brute oracle, all tail canaries intact. Existing hits remain within
0.2mm of prior results; all44prior misses become hits. This isolates a useful
predicate contribution but is not a general slab/conservatism proof. Raster/GPU
query max difference0.003204345703125m; baseline2mm gate STILL false and overall
accepted=false. Shifted negative control remains detected. Candidate command
terminal exit1/846ms, no live owned job left.

Raw canonical/candidate queries, candidate WGSL and actual report are tracked in
docs/evidence/geographic-raster-bvh-20261113; evidence test authenticates payloads,
checks all statuses, witnesses, tail canaries and explicit failed raster gate.
Before production consideration: edge/vertex rays from both sides, grazing,
degenerate and outside-footprint negatives, native validation and measured cost.

## Bounded edge controls executed

Standalone query tool now accepts explicit QA `edges ray-aligned` arguments;
default remains canonical. Three cyclic axis orientations each have33rays:
22two-sided edge/vertex/diagonal hits, one grazing interior hit, eight just-outside
misses (0.1mm outside footprint), one parallel miss and one truncated-segment miss.
An additional collinear degenerate triangle has two authored misses. CPU brute
classification and authored distances are checked before GPU dispatch.

Actual D3D12 run terminal exit0/666ms. Each orientation produces23hits/10misses
in nearest and any-hit modes; maximum nearest CPU difference0.00000010106527m.
One-node mode produces31explicit exhausted/2root misses, never fabricated clear.
Degenerate geometry produces2misses in all modes with one visited node and one
tested triangle. All normal/UV/material/barycentric/facing checks and tail
canaries pass, device errors empty. These are101rays in three query modes, not
an exhaustive numerical certificate or game timing. Compile/upload wall times
are not query GPU timestamps or cold-driver startup measurements.

Archive docs/evidence/triangle-edge-controls-20261113/gpu.zip:60940B,
SHA2568d63ed4b9cfb0cb689e2f147fdb9d5e663b86b2883737a88d63824582208c54d.
The evidence test checks archive and every file pin, current candidate WGSL,
actual statuses/witnesses/tail and all12mode/cohort records. Initial harness
failures (typed-array flatMap, then generic positive-hit assertion on the
deliberate all-miss degenerate cohort) were fixed without changing shader math.
Still open: near-parallel extremes/needle geometry, conservative slabs, native
GPU parity, full-frame cost and production surface/streaming integration.
