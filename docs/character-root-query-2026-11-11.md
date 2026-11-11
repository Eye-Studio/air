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

## Discriminating Base Guard Follow-Up

New guard-only run27184 terminated normally in1.229s. The duplicate synthetic
packet and its ray origins are translated32m along X; every node bound and
triangle vertex follows that translation. Root uniform still aliases the
original packet. Candidate results remain byte-exact at both supported bases.
Removing ONLY the base-equality clause from the captured candidate causes139
false misses per base,278 total. This is a real negative mutation witness,
not an unchanged rerun of the full-model proof. All five buffers destroyed,
no GPU errors. Driver source, translated packets, actual inputs, broken shader
and complete broken outputs are archived too.

Archive `docs/evidence/character-root-guard-20261111/`:38373B,
SHA256 `2acfc333cd77c42d6387f5cf3efebbc1d0e5da1f750a9d959335aa1d224751eb`.
Verifier checks translated words and input bytes independently and rejects a
non-discriminating broken-output replacement. Escape guard instrumentation,
empty bindings, production GPU-refit lifecycle and full-frame cost stay open.

## Same-RHI Follow-Up Protocol

Explicit `AIR_CHARACTER_ROOT_UNIFORM=1` requires `AIR_LOCAL_SHADOW_ONE_RHI=1`
and rejects the packed-read experiment. Only the fixed QA character allocation
gets UNIFORM usage. Actual scene binding7 and full-packet queue writes must
identify the same physical buffer, bounded aligned root offset and single base.
No production allocator or shader registration changes.

Capture actual pipeline layouts; retain groups0/1/2 and append group3 only to
the two alternate local lighting stages. Bind its same-buffer32B view after
selecting a candidate affected pipeline. All other pipelines stay unchanged.
Source transformation rejects group3 conflicts. This CPU-refit fixture is not
the GPU-refit lifecycle. Preserve all eight method/pose states, ABBAAB84 measured
frames/role/state,48 exact images, positive character/shadow witnesses and both
median/P95<=1.05 gates from the existing protocol. No threshold adjustments.
Use isolated source02eb36aaa, not an unqualified production promotion.

## Full-RHI Result: Rejected For Cost

Owner11544/session10128 terminated normally in31.465s. Captured actual binding7
is one17302272B buffer at offset0, actual CPU packet uploads identify root byte
offset525056. The QA allocation alone adds UNIFORM usage. Captured original
layouts retain groups0/1/2; candidate-only layout and setPipeline hooks append
and bind group3. No render dispatch/resource upload is added to timed frames.

All48 full RGBA images are byte-exact; actor107969/shadow135401 positive pixels;
all117 resources released without warnings or GPU errors. Medians match within
1.86%, but three P95 gates FAIL: method2pose0 +14.55%, method2pose1 +6.67%,
method2.5pose0 +14.55%. No material median improvement. The explicit variant
combines method specialization and root uniform; these results do NOT isolate
the root uniform's causal cost. The combined candidate remains OFF. Do not
rerun unchanged, relax thresholds, or claim ordinary scene FPS fixed.

Full-RHI raw archive: `docs/evidence/character-root-rhi-20261111/`,5952428B,
SHA256 `cded1720440c9cc8e178535abcdf571173d338a7b15bbd0931284ff0162a431f`.
Includes captured driver/helper/builder, compiled sources, uniforms, per-frame
timings and complete images. Next work returns to the dominant ordinary-world
atmosphere horizon bottleneck, not another unmeasured BVH text rewrite.

Independent read-only review recomputed images/cost/cleanup and confirmed the
layout/binding path. Its fixed-fixture restriction is important: buffer usage
interception keys the17302272B allocation, and root upload discovery keys packet
byte length. Identity/range checks do not generalize that to production growth.
Next profile the DELIVERED admission source's horizon (~55.837ms atmosphere,
30.671ms Direct), not the obsolete pre-admission330ms case. Attribute surviving
finite-primary/sky/secondary Sun queries before changing integration resolution.
