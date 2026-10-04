# GPU Sparse Support Planning

## Shared Implementation

`shaders/compute/liquid-sparse-support.wgsl` runs from committed particle storage,
not a CPU-reuploaded particle list. Six entries: clear, enumerate, bitonic sort,
compact CSR, serial validate, publish. The 48-byte uniform and seven bindings
are owned by `rhi/liquid-sparse-support-gpu.mjs`. `encode` performs no submission,
queue write or readback. Each dispatch has immutable mapped uniforms; caller
retires them after its submission fence, serializes shared scratch and destroys
the owner only after completion or confirmed device loss. An encode exception
requires discarding the caller's encoder. The adapter binds only the active
particle range, even if the backing allocation exceeds a storage binding limit.

Output is a fixed u32 allocation: eight header words (version1, tile count,
reference count, particle count, pitch/support f32 bits, tileCells, reserved0),
tileCapacity records of signed xyz bits plus CSR start, then referenceCapacity
particle IDs. The final tile ends at reference count. Inactive words are zero.
The resource is explicitly named `plan`, never a dense scalar `field`.
Sorting order is z/y/x/particle ID; shared boundary nodes have all contributors.
Each candidate snapshot replaces the complete publication or retains every
frozen word on failure. Serial validation records sticky failure BEFORE parallel
publication; skip-compaction injection must fail even with an empty update.

Current bounded prototype: <=8192 particles, power-of-two reference capacity
1..32768, tile capacity1..2048, tileCells2..16. Enumeration and CSR compaction are
serial GPU scans; sorting has O(log squared capacity) ordered dispatches. This
is correctness-accepted planning, not the final optimized production scheduler.

`engine/water/liquid-sparse-source.mjs` assembles the SAME authoritative integer
directed-sum helpers from liquid-surface.wgsl, rejecting duplicates/missing
functions; no second GPU rounding algorithm. CPU reference now uses independent
BigInt multiples of2^-149 for exact support sums. f64 alone loses2^-60 support
next to1.125 and incorrectly predicts one instead of eight tiles. Integer lattice
range applies to the corrected index, not the rounded division estimate; both
implementations allow a four-node estimate window and bounded correction.
The 1698.35546875 counterexample actually maps to forbidden index8388598;
nearby1698.3553466796875 maps to allowed8388597. Preserve both regressions.
Normal f32 pitch/support required on GPU; this is not universal subnormal or
cross-device floating-point conformance acceptance.

## Actual Browser Evidence (2026-10-04)

Serve repository root, reuse `/tests/liquid-sparse-gpu.html`. All18 actual
RTX3060Ti browser GPU cases pass full-word CPU comparisons, including authored
483-particle seed, odd/negative tiles, exact capacity, tiny support, populated
rollback/recovery, reference/tile overflow, local/lattice limits, and skipped
compaction. Console errors[]. Assembled normalized shader SHA256:
822019a3bef362f1ebdaaa0725251ea3b4a209e25279e7fad968ade985e712e3.
Evidence: `.air-agents/liquid-sparse-gpu-final-20261004.json`.

Real `/tests/glass-pour-gpu.html?capillary=1&sparseGpu=1` encodes this planner
directly from the actual simulation's particle handle at checkpoints and surface
failure. Readbacks and CPU comparison are DIAGNOSTIC only. At frame195 the OLD
dense surface rejects about1052142 nodes over1048576 capacity. New GPU plan
passes with943tiles/3056references/687447nodes including shared faces, identical
to CPU. At t4s470tiles/342630nodes. Five checkpoint/failure plans match exactly;
root status0 and consoleerrors[]. This run remains phasefailed because the old
dense renderer is still active. Evidence:
`.air-agents/glass-sparse-gpu-pour-final-20261004.json` and matchingPNG.
End-to-end encode+queue+readback8.4..12.8ms is
NOT GPU timestamp cost or gameplay FPS; no measured production speedup claim.

Full1287JS tests pass37.24s, npm build passes. Seven adapter tests cover ordering,
immutable uniforms, invalid endpoints, active bindings and pipeline/scope/partial
descriptor/mid-encode cleanup. Eleven CPU reference tests cover coverage, CSR,
exact sums and corrected lattice limits. Native Vulkan/Metal execution untested.

Cursor shader assignment timed out300.662s with no output/edits; no retry or
integration claimed. Coordinator implemented shader/adapter/fixtures. Codex
Halley reviewed ABI/lifetime and shader, found binding/rollback/oracle/serial
rejection/exact-sum/range defects; fixed with regressions. Final scoped correction
review found no remaining actionable finding; GPU runs belong to coordinator.

## Remaining Delivery Gates

This owner produces topology, NOT scalar/gradient nodes, a visible free surface,
mass/visible-volume conservation or GPU sparse ray traversal. The normal game
still uses the dense surface. Next implement sparse field evaluation and reader,
mass-aware drops/thin films and joint floor/glass clipping, with atomic coherent
publication, actual pour images and matched solver/field/optical timestamps.
Neither lower iso, coarser pitch, enlarged dense allocations nor visible particle
spheres satisfy the requested physical puddle. Public deployment unchanged.
