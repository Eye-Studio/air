# Exact Character Root Uniform View Preflight

Hypothesis: reject exact BVH-root misses through a uniform view before dependent
storage traversal. Not a capsule/proxy, no reduced triangle/sampling quality.
Packed-read failed its P95 gate and stays OFF; no unchanged retry.

## Proposed Contract, Not Implemented Rendering

Same GPUBuffer, addUNIFORM usage at allocation (cannot add later),32B root view
with two vec4 values, actual device-aligned root offset. Current browser prefix
131264floats ->525056B, native zero. Root metadata must be valid/positive and
match configured base triBase-nodes*8 and root.escape==nodes. Exact copied
canonical slab arithmetic/parallel/interval test; hits or failed admission keep
untouched traversal. Invalid topology is not validated by base/escape alone.

GPU-refit may have other output bases; require actual alignment and consume only
after its writable-storage dispatch ends. Read/write alias in the SAME writable
scope is not permitted. Native buffer growth requires rebuilding views. Group3
is NOT globally free: aperture/optical/body/continuation variants can use it.
Opaque pipeline layouts must be captured/extended explicitly, preserving0/1/2.
No blanket registration or native/browser default activation is authorized by
this preflight. Existing 16B/short/dummy buffers need canonical fallback rather
than an invalid32B binding. No new render resources/passes have been added yet.

Local wgpu24 BufferUses rules list UNIFORM|STORAGE_READ_ONLY as compatible.
This alone was not Dawn/WebGPU proof, so an isolated actual GPU test followed.

## Actual D3D12 Alias/Coherence Probe

Owner13060 terminal0/591.9913ms. RTX3060Ti via Dawn D3D12, enabled uniform offset
alignment256B. Tests offsets0 and525056; at each, two generations are written by
a STORAGE_READ_WRITE compute producer, then a SEPARATE read-only compute pass
reads the SAME physical buffer simultaneously through full storage and group3
32B uniform view. No CPU root copy. All16returned u32 words per case match the
two copies of8input words exactly, and generation change propagates to both
views. Report stores complete mapped word arrays losslessly as JSON integers;
these are raw readbacks, not only asserted hashes. Four cases,8buffers destroyed,
no device/validation errors. All owned work terminal; no clocks/security changes.

This confirms the isolated binding and GPU-write->read transition on this
backend. Values are arbitrary bit patterns including signed-zero/all-ones;
this is NOT a test of floating slab math, BVH semantics, actual refit kernel,
full-RHI group compatibility, Vulkan/Metal/mobile or performance acceptance.
No source or frame quality fix follows from this legality result.

Archive2211B SHAfbf95918c164b9485c9d9f89dbcd71fa7d5df36a61449a6dca411cf06e22019f
at docs/evidence/character-root-alias-20261111. Tracked verifier rechecks all
returned words/generations/offsets, actual adapter/alignment/errors/cleanup and
the in-run WGSL write/read declarations. No unchanged legality re-run needed.

Next: exact root slab/query probe covering hit/miss, parallel/signed-zero/edge
rays, negative intervals, mismatched base/escape, absent packets, CPU/GPU-refit
generation, THEN same-resource complete-frame image/cost gates. No relaxed gate.
