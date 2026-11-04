# Complete Raw-Region LOD Cover

Candidate codex/relief-lod-pyramid-20261104 only. No renderer/default/GPU/native
integration or FPS acceptance. Extends owned source assets and spherical support;
not another unchanged GPU ray-root traversal experiment. Full goal remains active.

## Frustum And Region Contracts

engine/terrain/relief-lod-projection.mjs now shares camera/bounds validation and
exports classifyReliefPatch. Owned spherical patch directional support tests
near/left/right/top/bottom perspective halfspaces, including extra physical-error
balls. Only a strictly negative padded maximum excludes a whole patch. Unknown
ownership/frame/projection/numerics cannot cull. No far-plane, horizon, occlusion,
reflection/Solar visibility or residency-eviction authorization follows.

engine/terrain/relief-lod-cover.mjs accepts only owned decoded ALOD assets of
one raw generation and source shape, unique level indices, canonical L0 present.
Geography is explicit trusted caller data; defaults to sphere, other declared
geodetic models reject. Geo/CRS/transform identity is NOT encoded/authenticated
by ALODv1. Immutable region metadata/private snapshots prevent caller mutation.

Every candidate is ONE UNIFORM level across the whole raw geographic region.
No mixed-LOD edges inside a region and no centre-only admission. Constructor
builds immutable CPU certificate summaries:2x2 child maximum error and minimum/
maximum original+coarse heights, ceil-sized rows/columns including odd clipped
edges. This summary tree is NOT terrain geometry or a GPU ray-traversal tree.

Planner tests a whole group. Outside groups are skipped; a whole-group screen-
displacement bound within budget certifies all descendants. Otherwise descend;
an unsafe potentially visible leaf rejects that level. Every tree-node test,
including culled/accepted/internal nodes, counts toward maxChecks4096. A limit
or uncertain classification returns canonical, never an accepted prefix. Counts
exclude one constant whole-region preliminary frustum test. Returned selected
pixelErrorBound is maximum over ACCEPTED proof groups; cell count is explicitly
an upper bound on potentially visible cells. No live GPU residency is inferred.
All outputs runtimeAdmitted:false. No per-frame caller has been installed.

## Actual Gates

```text
node --test tests/relief-lod-asset.test.mjs tests/relief-lod-asset-edge.test.mjs tests/relief-lod-pyramid.test.mjs tests/relief-lod-projection.test.mjs tests/relief-lod-projection-edge.test.mjs tests/relief-lod-patch.test.mjs tests/relief-lod-cover.test.mjs tests/relief-lod-cover-edge.test.mjs tests/relief-lod-frustum.test.mjs
node tools/relief-lod-cover-fixture.mjs --out=<new absolute JSON file>
```

Coordinator106CPUtests PASS1074.6ms/0skip/TODO. Averroes independently owned
seven dense frustum tests and seven cover-edge tests. All14cover tests passed
independently; no findings. Exhaustive synthetic leaf oracle checks odd/rectangular/
one-cell-wide grids, late/off-centre peaks, visible corners with offscreen centre,
safe subtrees plus culled peaks, exact partial-budget boundaries and near-plane
envelopes. Mixed same-byte/different-shape assets and unsupported sphere models
reject. Existing23projection tests pass after shared validation refactor.

Actual pinned602square Alps field/sourceSHAe541..8419,11owned serialized levels,
same18nadir views as prior point-only report. Authoritative audited report:
docs/evidence/relief-lod-cover-hierarchy-audited-alps-20261104.json.
Initial linear draft report relief-lod-cover-alps-20261104.json retained as a
failure observation, NOT a matched performance benchmark or retained runtime
implementation. It exhausted4096cell checks for15views,18..34ms observed near/
mid plans. Hierarchy does1..180bound checks, observed0.013..3.312ms on this host.
Timing is CPU preparation wall-clock, order/JIT uncontrolled, NOT engine FPS.
Avoid per-frame integration without demand caching/worker scheduling and a
real frame-cost gate. No new GPU/native/browser execution was needed or claimed.

At2000km whole-region result is L2 for ALL3locations, versus point-only L7/L8/L6.
At20000km L10. Other12views keep canonical. These stricter decisions are intended:
in-frame terrain away from the centre also needs detail. Away-facing2Mm control
culls the raw region with0node checks; maxChecks1 control keeps canonical.
For first2Mm selection, a separate exhaustive scan of ALL22801L2cells(no tree
shortcuts) found0unsafe/0outside, maximum pixel bound0.7472038718872682, within
selected group bound. This audit took193.2ms and is not runtime work. All asset
generations/hashes, actual half-sample geographic lattice and open limits retained.

## Remaining Integration Gates

This covers one RAW region, not the whole planet's actual parent/fine/point
blend or source/frame mapping. It neither filters normals/BRDF nor bounds the
full WGSL-f32/root/nearest-object/occlusion discontinuities. Uniform whole-region
LOD can retain more detail than a stitched adaptive renderer; no permission
to remove visible terrain. Need geographic blend/seam/morph/normal handling,
separate reflection/Solar demand and owned RHI publication/resource fallback.
Actor/Jolt remains canonical. Then actual image/HDR/motion/startup/GPU-frame
cost/browser/native acceptance before public promotion. Existing normalized
sampler Vulkan gate is already passed; do not rerun it as FPS evidence.
