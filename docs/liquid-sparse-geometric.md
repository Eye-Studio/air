# Sparse Geometric Liquid Candidate

## Implementation And Contract

`engine/water/liquid-sparse-geometric-source.mjs` extracts the existing
compensated `geoAccumulate`/`geoFinish` core from
`shaders/compute/liquid-geometric-field.wgsl`. It rejects duplicate/changed
extraction boundaries instead of maintaining a second numerical algorithm.
`shaders/compute/liquid-sparse-geometric.wgsl` runs clear, prepare,
reconstruct, serial validate, then whole-publication publish/rollback.
`rhi/liquid-sparse-geometric-gpu.mjs` encodes those stages without queue
submission, CPU particle readback or mutable uniform queue writes.

Caller passes the planner's `parameters` as `planParameters`: capacities,
pitch, influence and tile cells must agree before encoding. CSR reference
offsets depend on the fixed tile capacity, not only the populated tile count.
Initialization scopes validation and allocation OOM, settles all pipeline
requests and destroys partial buffers on failure. Caller serializes scratch
use and fences uniform retirement/destruction; discard an encoder after error.

The layout uses eight storage bindings and one 48-byte uniform. All metrics
are local meters. Node positions are `f32(pitch * globalIntegerIndex)`, never
separately rounded brick origins plus offsets. Shared-face copies retain the
same contributors/order and must match bitwise. Candidate pose/clock is copied
from committed vessel storage into the same publication as geometry.

Packed u32 publication version3 has 32 header words, a fixed
`tileCapacity * 4` tile region, then `nodeCapacity * 4` node words.
Header0..12: version, tiles, nodes, particles, pitch bits, influence bits,
tile cells, node capacity, radius bits, zero iso bits, tile capacity,
reference capacity, expected reference visits. Header16..27 stores vessel
position/quaternion/compensated clock. Remaining header words are zero.
Tile records are signed xyz bits plus node offset, NOT planner CSR offsets.
Nodes are vec4f `(phi,0,0,0)`; inactive metadata/nodes are zero.
Status is `[stickyFlags,completedNodes,tiles,visitedReferences]`.
Any upstream/metadata/data/capacity/work error retains the entire prior field,
including its topology and pose. Empty success publishes an empty version3.

## Reproducible Evidence, 2026-10-04

`node --test tests/liquid-sparse-geometric-gpu.test.mjs` passes9 cases for
ABI/assembly/order, active bindings, mismatch rejection, allocation OOM and
failure cleanup. Mock results do not prove GPU correctness.
Full `npm test` passes1296 tests in36.807s. `npm run build` passes, local dirty
app.70e93d9d56.js; the LAN certificate was restored after build.

Open `/tests/liquid-sparse-geometric-gpu.html` on the existing loopback4176
diagnostic server. Actual NVIDIA Ampere browser execution passes13 cases:
empty/isolated/pair, non-dyadic negative/shared faces, translated/local-limit,
authored483-particle glass seed, insufficient nodes/visits, invalid vessel,
failed upstream/nonfinite particles and skipped reconstruction. Every active
node is checked against the independent f64 weighted-displacement reference;
shared copies are bit-identical. Largest absolute error is1.862645149e-9m.
Populated rollback and recovery pass, browser errors are empty.
Normalized assembled field SHA256:
`43a9142a90c298e19b998b58220bf3fa12d7f2cd225569d6d728f72b465dc1b1`.
Evidence: `.air-agents/sparse-geometric-gpu-20261004.{json,png}`.

Open `/tests/glass-pour-gpu.html?capillary=1&sparseField=1` for the real
production fluid diagnostic:3 substeps,4 density iterations,483 particles,
dt0.025. At frame197 old dense reconstruction rejects1059474 required nodes
against1048576 capacity. Direct committed-particle/vessel GPU inputs generate
942 sparse tiles/2980 references/686718 finite geometric nodes, status
`[0,686718,942,2172420]`,684 positive nodes. Topology exactly matches CPU.
At t4s,441 particles are on the floor and raw field has722 positive nodes.
Combined encode/queue/full readback takes24.8..29.2ms for these checkpoints;
this is NOT a GPU timestamp, comparison to the old planner-only timing, or FPS.
Console errors are empty; old dense scene rejection remains deliberately visible.
Evidence: `.air-agents/sparse-geometric-pour-20261004.{json,png}`.

## Open Delivery Gates

This is raw Zhu/Bridson-style weighted-center geometry, NOT a true SDF or
mass-conserving surface. Coincident/overlapping particles can retain the same
field despite extra mass; agreement with its CPU oracle cannot close volume.
The existing renderer still consumes the dense format. Sparse ray traversal,
mass-aware drops/thin films, joint floor/glass clipped visible-volume bounds,
puddles, normal/optical acceptance and actual gameplay performance remain open.
Native execution is unverified. Do not deploy this candidate as finished water.

The earlier Cursor volume worker `sparse-liquid-volume-20261004-v1-76b7ef5a`
is terminal timed_out300.73s, exit1, three allowed changes/no violations.
Its sparse volume oracle and shared adaptive integrator were subsequently
reviewed, corrected and integrated. See `docs/liquid-sparse-volume.md` for
strict admission, global bounds and the actual failing occupied-volume witness.
Worker completion itself was not acceptance; no paid retry was started.
