# Experimental Character Shadow Storage Reads

Hardware samples motivate a data-access experiment, not an established source
cause of P95 tails. Existing BVH already supports ANY-HIT early return; preserve
it. Same-resource10956 did not pass cost gates; no unchanged retry.

## Contract And Scope

OFF QA-only complete-source transform. Same binding7/storage bytes, no producer
repacking, resources, dispatches, fewer triangles/samples or changed slab/math/
traversal/intersection thresholds. For complete aligned bindings only, view
scalar storage as array<vec4f>. Nodes have8floats, triangles16: two vector reads
provide bounds/escape/triangle; three provide vertices with exact lane selection.
Other scalar readers use a component adapter. Misaligned triangle base retains
the original scalar traversal through the adapter. Canonical chunk/body drift
must reject; collisions/unknown indexing must not be silently rewritten.

This is NOT universally ABI-equivalent: vec4 view has16B minimum and discards
tail scalars if binding size is not divisible by16. Admission therefore rejects
4/8/12byte and incomplete bindings BEFORE shader preparation. arrayLength's
scalar count is restored only under that complete-binding invariant. Native
upload currently accepts arbitrary finite scalar slices, so native/default
activation is forbidden until corresponding admission/parity is implemented.

Browser producer: shadow-bvh.mjs uses8*N+16*T floats, triangleOffset8*N;
scene-buffer prefix is configuredMAX_TRIS*16+24*8: current8192 gives131264floats;
the no-module fallback4096 gives65728, not the configured default. Both aligned.
QA must observe actual binding size, not infer it from fallback. Native producer is similarly aligned
without that prefix, but generic readers permit unaligned base offsets. No
matching prior packed-storage candidate found; old vector-slab doc concerns
slab arithmetic rather than storage load shape. Fewer WGSL reads do NOT prove
fewer hardware loads or a performance win.

## Validation Protocol

Builder tests must cover real dry/wet Direct/Specular assembly, byte-aligned
loads, scalar/capsule/UV and arrayLength compatibility, misaligned fallback,
short/tail/collision/drift rejection.20Naga combinations before actual GPU.

AIR_CHARACTER_SHADOW_PACKED_READ=1 requires AIR_LOCAL_SHADOW_ONE_RHI=1 and no
profiling. The QA observes actual scene bind-group binding7/buffer/offset/size,
requires one identical complete character binding, saves admission, and applies
the transform ONLY to candidate local shaders after method specialization.
Same actual buffer stays bound to generic reference and packed candidate.
Keep all8states/48exactRGBA/ABBAAB84samples and medianANDP95<=1.05 gate, positive
full94800tri actor/shadow controls, no recurring allocations/uploads, zero live
owned resources/errors. No gate retuning; prior failures stay retained.
No ordinary browser/Metal/native or general malformed-packet acceptance follows.

## Actual Result: Exact Images, Cost Gate Failed

Coordinator16focused builder/pair tests PASS (10builder+6pair),20Naga combinations
PASS. Matrix uses128B admitted dummy binding for type checking, not full-mesh
execution. Actual GPU admission independently observed binding7 size17302272B,
offset0, one unchanged buffer. Full configured prefix131264floats, not fallback.

Owner13356/session92456 TERMINAL0/44.313s. All48RGBA images byte-exact with full
94800tri/two poses, positive actor/shadow witnesses unchanged,117resources
released/no GPU errors or recurring timed allocations/uploads. All medians are
unchanged except method3pose0 -1.59%; no material median win established.
Method2.5pose1 P95 3.670016->3.997696ms (+8.92857%) FAILS frozen5% gate.
OFF/no unchanged retry; fewer source loads did not establish a hardware-load
reduction or runtime improvement. Preserve this failed result, do not tune away
the last failing state or claim progress in ordinary Earth FPS.

Archive6601514B SHAe6764e793fea9d09dd58664565b701ccec2087439d6c0cb550e38ff164b09d97
at docs/evidence/character-packed-read-20261111. Includes actual shader/module/
pipeline/admission/complete-frame/timing records and20Naga sources/logs. In-run
builder source equals the matrix source; helper is snapshotted before GPU work.
Tracked verifier recomputes all images/cost/cleanup, authenticates actual binding
admission and explicitly expects performanceAccepted=false. No default/native
activation. Next investigate exact root-bound admission before storage access,
not another packed variant or identical timing run; contract preflight pending.
