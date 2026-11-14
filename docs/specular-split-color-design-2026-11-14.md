# Specular immutable input / mutable color bank — design only

Status: proposed contract, no implementation, GPU run or speed claim. Layout
80/160/16 and weight148 were independently recomputed with the existing shared
typed-layout builder in memory; that is CPU layout evidence only. Existing
phone build and runtime remain unchanged. This is a different dependency change
from the rejected scalar-store and tile-demand experiments.

## Target and exact scope

`native/src/gfx/pro_transport.rs::compact_leaf_source` currently keeps a mutable
176-byte leaf across a shade call, changes color, then writes the complete leaf.
The working Adreno adaptation avoids pipeline-link failure, but requires the
unmodified fields to survive the call. The proposal removes that read/modify/
write dependency: immutable leaf input and mutable color have distinct typed
arrays inside the SAME group2/binding0 buffer. Existing tile uniform remains
group2/binding1. No additional SSBO, counter pass, indirect dispatch or static
view mask. Keep the current dense five-stage/128-tile schedule for isolation.

Initial admission: Lab, worldGeometry:false, primaryWater:false, explicit
dryWaterSource:true, immutable water-free owner, one opaque continuation leaf,
compact Base64. Aperture, shadow-query, cooperative, wet and generic384 graphs
remain unsupported and canonical. Reuse the same dry-owner proof as the current
isolated compact256 probe; dry primary alone is insufficient.

## Typed layout and allocation

Retain every immutable leaf field, including presently unused dry fields; remove
ONLY mutable color. Do not combine this probe with dead-field pruning.

| Type/field | Byte offset | Size / stride |
|---|---:|---:|
| Header: isSpecular/usePassThrough/atmosphereDist/pad | 0/4/8/12 | 16 |
| Header.base (existing compact Base) | 16 | 64 |
| Header | — | stride80, align16 |
| LeafInput.ro / rd | 0/16 | vec3f each |
| LeafInput.hit (unchanged Hit96) | 32 | 96 |
| LeafInput.useShaded/useApprox/inWater/waterPath | 128/132/136/140 | f32 each |
| LeafInput.status / weight | 144/148 | f32 each |
| LeafInput trailing padding | 152 | 8 |
| LeafInput | — | stride160, align16 |
| Color | — | vec4f, stride16, xyz consumed; w=+0 |

Weight moves from original leaf offset172 to148; its value is retained. This
is a NEW typed ABI, not compatibility with original Leaf176.

Use fixed capacity N=128*128=16384 for the first design. Proposed storage type:

```wgsl
struct SpecularSplitScratch {
  headers: array<SpecularHeader, 16384>,
  inputs: array<SpecularLeafInput, 16384>,
  colors: array<vec4f, 16384>,
}
// Same binding; read_write through Solar, read-only in Compose.
@group(2) @binding(0) var<storage, read_write> scratch: SpecularSplitScratch;
```

| Bank | Start byte | Bank bytes |
|---|---:|---:|
| headers | 0 | 1,310,720 |
| inputs | 1,310,720 | 2,621,440 |
| colors | 3,932,160 | 262,144 |
| total | — | 4,194,304 (4MiB) |

All starts/strides satisfy16-byte alignment. This equals current compact256's
maximum128-square footprint (canonical384 is6MiB), NOT a further memory-size
reduction. Smaller views now require the fixed4MiB instead of the planner's
smaller active-tile footprint: e.g.65x45 compact256 currently needs748800bytes.
Explicitly validate binding size/max-buffer limits; refuse the variant and use
canonical allocation if capacity cannot be admitted. No variable-length middle
arrays or unqualified WGSL override-length assumptions.

Each tile uses index=gid.y*tile.extent.x+gid.x, including right98/bottom76 tails.
Bank starts depend on fixed N, NEVER current tile area. Bounds use index<N plus
existing extent/view guards; arrayLength on the old runtime array is replaced
by the typed capacity check. Do not load/store the entire Scratch aggregate.

## Ownership and unchanged arithmetic

| Stage | Reads | Writes |
|---|---|---|
| Prepare | current primary/light inputs | Header only, dense, original flags/Base math |
| Expand | Header.base | LeafInput once, initial color xyz=+0, w=+0 for eligible leaves |
| Local | eligibility and LeafInput | Color=vec4(original local helper result,+0) |
| Solar | eligibility, LeafInput, Color.xyz as prior | Color=vec4(original Solar result,+0) |
| Compose | Header and final Color.xyz | full output image, dense |

Preserve EACH stage's actual predicates verbatim, including Compose's outer
isSpecular>0.5 versus continuation's early-return comparisons. Do not normalize
thresholds or NaN behavior. Inactive bank contents may remain stale, but no new
read may precede the canonical admission guard. Poison and alternating frame/
view controls must verify that invariant. No full-buffer clear is proposed.

Local still loads a full160-byte LeafInput and passes the same Hit96 and ray
inputs into shading. It never needs that leaf after the shade call. Solar still
loads LeafInput plus prior Color.xyz. Adapt the typed helper signature to take
prior explicitly; replace ONLY the old leaf.color input with that parameter.
Keep sky restoration, unshaded, emissive, status, water-mode branches and their
arithmetic/order unchanged. Initial scope calls waterMode=false, but source
rewriting is not permission to simplify the helper's other branches.

Compose's compact-dry attenuation is already identity, so it needs no Hit/leaf
load: mix Header.base.baseColor and Color.xyz using the ORIGINAL multiply/mix
order. Preserve pass-through and atmosphere-distance paths as well. Wet Compose
needs hit/path data and is outside this variant, not silently generalized.

The shared typed builder should generate the new records, helper signatures and
all five modules together. Do not rebuild Leaf176 around the new inputs merely
to call the old helper; that would retain the aggregate dependency. No native
post-hoc scalar-store spelling change is the proposed architecture.

## Host integration and identity requirements

Proposed separate capability/layout identity: split-color-v1 plus fixed N and
dry owner; name is illustrative, not an implemented API. Canonical builder output
must remain byte-identical when absent. Exporter/native select the same shared
typed capability; no permanent platform-only mathematical fork.

Manifest must describe fixed scratch binding bytes, all three typed arrays,
member offsets/strides, capacity, bank starts and stage read/write ownership.
The equivalent256bytes/pixel is a BUDGET, not an AoS record stride. Current
`native/build.rs` scratch-array stride check and host `ProTransportPass.stride`
assumptions need an explicit typed-layout branch, not disabled validation or a
false recordType/stride claim. Naga must verify the actual complete binding type
and its size. Tile planner coverage can remain unchanged; allocation must use
fixed binding bytes, independently of active viewport footprint.

Graph/source/pipeline cache keys include layout kind, capacity, dry capability
and source identity. Target owner/revision must distinguish banked and AoS256
despite equal total bytes. One buffer per target owner, existing tile order,
dynamic view parameters and retirement fence. A view/scene-owner change must
revalidate immutable dry/nonworld admission before writes; water upload remains
rejected before mutation. Unknown layout, stale target, unsupported ABI/limits
or unavailable pipeline selects canonical before using candidate resources.

## Why this might still fail

The driver may reject the new same-binding subarray store too. Typed disjoint
members do not guarantee useful alias analysis in SPIR-V/Adreno. Leaf160/Hit96
still pass by value, large shading closures and BVH queries remain, and register
pressure/spills/compiler cost may dominate regardless of the removed post-call
leaf lifetime. Fixed banks change access locality/robust bounds checks. More
contiguous color stores can help or hurt; source byte counts are not GPU traffic
or timing evidence. No prediction of speedup follows from this design.

Compared with earlier probes:
- scalar-color stores retained the old AoS aggregate contract and failed Adreno
  linking; this proposal changes the data dependency and ABI, not x/y/z spelling;
- compact Base192->64 removed dead dry fields and reduced384->256 records; this
  keeps the same4MiB maximum and targets aggregate lifetime instead;
- tile-demand preserved records but added counters/indirect/barriers; it gave no
  presentation gain. This proposal adds no demand pass or launch topology change.

## Gates before any promotion

Design review first. Then an isolated OFF typed variant: CPU layout/budget and
write-ownership tests, all-stage identity/capacity/owner negatives, poisoned
inactive banks, partial tight tails, resize/stereo/alternating-frame lifecycle.
Naga/build success is separate from actual Metal and Adreno pipeline linking.
Metal must compare full intermediate and final images with positive reflected
sky, full actor/shadow/motion, OFF/ON and view-change controls. Preserve the prior
no-Sun exact-image failure; no new epsilon to obtain acceptance.

Only after correctness: same-phone balanced canonical/candidate captures, startup
and steady CPU/GPU/presentation costs including allocation/upload behavior. Keep
full model/quality/equations; reject if whole-frame cost does not improve. All
these runtime gates are OPEN for this design. No candidate has been built.
