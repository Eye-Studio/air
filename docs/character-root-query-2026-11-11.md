# Exact Character Root Query Qualification

## Frozen Protocol

The explicit OFF builder `shaders/webgpu/character-root-uniform.mjs` adds a
32-byte read-only uniform view of the SAME character packet's root node.
It copies the canonical first-node slab arithmetic. Only a proven root miss
returns early; a hit or failed metadata admission executes the untouched query.
This is not a capsule/proxy shadow or topology validator.

Before GPU execution, 18 focused builder/any-hit/fixture tests passed.
`tools/character-root-query-gpu.mjs` freezes sources, packets, rays, inputs,
diagnostics and complete raw outputs before reporting acceptance.

One bounded 120-second Dawn D3D12 child tests root offsets 0 and 525056 bytes
(configured browser prefix 131264 floats). A single physical buffer has both
STORAGE and UNIFORM usage. Sequential queue writes publish each packet before
both reference and candidate dispatches. No application tabs are touched.

Datasets: synthetic triangle corner rays, an escape-field mismatch control,
and actual imported 94800-triangle FBX poses at 0 and 0.4 seconds. Each dataset
also queries a duplicate packet at a different root base (fallback required)
and absent nodes (miss required). Both any-hit and nearest queries are read.
Complete output bytes must match; positive hits and misses, finite outputs,
duplicate-query agreement and pose-dependent changes are mandatory.

This qualifies query equivalence only. Actual GPU-refit production, RHI layout
integration, group3 feature conflicts, full images, compilation/cost, browser
FPS, native and Metal/Vulkan remain separate gates. No default activation.

## Result

Owner13956 terminated normally in 3.113 seconds, well inside its deadline.
RTX3060Ti/Dawn D3D12: all eight states and 7608 vec4 output records are byte
exact. Synthetic rays witness 139 hits/239 misses; each full-model pose witnesses
73 hits/183 misses. Pose outputs differ. No validation/device errors; all five
owned buffers destroyed. This elapsed time includes setup/import/compilation
and is NOT a GPU-duration or performance comparison.

Lossless raw archive: `docs/evidence/character-root-query-20261111/`, 16148923B,
SHA256 `3806106a6c7d4e9b27812fb227beffd9f6895736433e618c451e371ded364175`.
Independent verifier reconstructs candidate WGSL, checks actual input layouts,
all raw output bytes, positive controls and cleanup/owner status. Corrupted
output, input metadata, source, cleanup and terminal status must reject.

Escape-mismatch packet files intentionally preserve the original packet; the
driver records the separate queue mutation of root escape to 1. This control
falls through; it is not an independently instrumented branch-execution count.
Likewise source-base mismatch controls prove observed equivalence, not guard
coverage for every possible invalid packet.

Independent Codex review confirmed all raw pairs/source rebuilds and identified
non-discriminating guard controls: duplicate packets contain identical bounds,
so removing the base guard could still pass these outputs. Escape mismatch can
also preserve outputs without proving the guard was executed. Absent means
zero-node metadata, not a short/dummy GPU binding. These limitations are NOT
waived. Before integration, add different-bounds base controls and test producer
fallback/empty-binding admission separately. No unchanged GPU rerun is needed.
