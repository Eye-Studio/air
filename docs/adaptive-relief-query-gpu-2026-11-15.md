# Adaptive Composed Terrain: GPU Query Gate

The new `adaptive` QA mode of `tools/static-mesh-query-gpu.mjs` reuses the
existing static-query pass and independent brute-force oracle. It prepares
the actual packed-v4 adaptive tile, then uploads the SAME initial F32 geometry
and normals used by the shared rebased render/query adapter. This is not
another base-only DEM fixture. No renderer or shader math was changed.

`tools/helpers/adaptive-relief-query-fixture.mjs` pins the existing source
archives, derives the geographic domain from the actor frame, and requires
successful5cm sampled/holdout preparation before building geometry.64authored
downward rays start20m above selected triangle centroids; outside, upward,
truncated and invalid controls are separate. All rays are stored as actualF32.

## Actual D3D12 Execution

Owned child13356 completed exit0 in1724.1639ms, no deadline/kill failure.
Adapter RTX3060Ti/D3D12 driver32.0.16.2114, device errors empty. The explicit
ray-aligned QA triangle predicate is used; no claim of universal watertightness.

| Mode | Hit | Miss | Invalid | Exhausted | Max nodes / triangles |
| --- | ---: | ---: | ---: | ---: | --- |
| Nearest |64|3|1|0|69 /5|
| Any-hit |64|3|1|0|54 /3|
| One-node budget |0|1|1|66|1 /0|

Nearest metric distance differs from the independent brute-force F32-input
oracle by at most .00000460302467075735m. Actual material, normals, UVs,
barycentric geometry and facing controls pass; all3tail records are untouched.
Exhausted is explicit, never a clear-world certificate. A local mesh miss says
nothing about off-tile terrain or authored replacement patches.

Pipeline+upload wall60.3675ms and whole-process1724ms are NOT GPU query time,
frame time, cold-cache startup or FPS. No timestamp cost experiment ran.
Scalar-field GPU equivalence, raster image, native GPU, physics, publication
ownership and whole-frame performance remain OPEN. The original atmosphere
horizon bottleneck is not claimed fixed by this standalone query.

## Evidence And Reproduction

Archive `evidence/adaptive-relief-query-20261115.zip`,1197180bytes,
SHA256 `6a7cf9c3440a1eac0e4052b54f8690253f0928f6e3931c858c3e46b0ae604974`.
Contains actual sources/shader, prepared arrays, BVH packet, input rays, raw
results, errors, file pins and terminal owner. Original field bytes are reused
through the independently pinned parent archives, not duplicated here.

`tests/adaptive-relief-query-evidence.test.mjs` rebuilds the exact prepared
geometry, replays every query against brute force, validates normals/UVs/raw
statuses/tails and checks the executed module with native Naga. False-clear,
tail overwrite and forged result-count controls reject.47focused tests pass,
including existing static query/mesh/tile/LOD/surface/public documentation gates.
No new browser navigation, native window, root-dist rebuild or deployment.

Next: qualify scalar/triangle coverage and raster placement on this actual
adaptive geometry, then generation-owned asynchronous publication and inclusive
frame cost. Do not activate it based on this numeric component gate alone.
