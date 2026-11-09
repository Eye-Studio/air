# Shared Static Mesh Queries

## Implementation

This is the next prerequisite for moving opaque forest geometry BEFORE
lighting. Primary depth alone cannot put off-screen meshes in reflections or
cast their true ray shadows. No ray mask, prelit substitute or game default
changed. Published/local runtime remains85d6e0cae; this is root candidate work.

`engine/render/static-mesh-query-packet.mjs` reuses the existing character BVH
builder/refit, not a second partition algorithm. Local-frame mesh snapshots
share its32B preorder escape nodes and64B triangles. Original triangle number
is retained; triangle pad stores material ID. Separate48B/triangle normalized
vertex normals support barycentric interpolation; existing triangle UVs reused.
One upload-time validator verifies exact topology, escapes, unique leaves,
parent/child/triangle bounds, IDs, normals, finite values and resource budgets.
Typed input arrays are copied before asynchronous preparation; no engine->RHI
dependency or global-F32 coordinate conversion.

`shaders/webgpu/shared-triangle.mjs` extracts the ONE canonical triangle
predicate from the character factory. Existing factory/source/WGSL unchanged,
no duplicated intersection algorithm. `static-mesh-query.mjs` is a small
standalone four-storage-buffer compute stage, no lighting/atmosphere/textures.
It traverses the actual BVH, returns nearest or any hit with metric t,
barycentrics, triangle/material IDs, authored normal, UV, geometric facing and
work counters. Equal-distance hits select the lower original triangle ID.

`rhi/static-mesh-query-pass.mjs` owns immutable geometry, normals and independent
32B batch uniform slots. Ray/result buffers are BORROWED. Work per dispatch is
bounded, maxRays*maxNodeVisits<=8388608; maxBatches explicitly configures tiled
graphs,1..4096/default256. This is a work admission bound, NOT a GPU-ms guarantee.
Parent render graph still must schedule a frame budget. One pending encoder;
submit/discard before reuse/disposal, actual queue fence before destruction,
failed fence does not authorize resource release. Capacity errors occur before
uploads or dispatch. No per-ray CPU buffer scans/readbacks in this owner.

## Packet And Query Limits

One local region:1..64meshes,131072triangles and393216vertices maximum. Do NOT
put an entire city/planet in one BVH: streaming/cell/instance selection is a
separate required world/render-graph responsibility. Coordinates stay local
within1e8m, normalized directions and metric open tMin/tMax interval. Shared
predicate retains its documented1mm near cut and1e-7 determinant threshold;
this does NOT establish submillimetre/watertight intersection quality.

32B ray: origin.xyz/tMin, unit direction.xyz/tMax.64B result: hit(t,baryU,
baryV,triangle), normal.xyz/material, UV/facing/status, four u32 work words.
Status0MISS,1HIT,2INVALID,3EXHAUSTED. Last work word1 witnesses complete writes.
NEVER turn INVALID/EXHAUSTED into visibility, a hit, or an artificial miss.
No traversal continuation/resume path yet; a future consumer must fallback or
reschedule explicitly. Any-hit is not guaranteed to be the closest triangle.
Material ID/UV/normal are returned; material TEXTURE/BRDF evaluation is separate.
Opaque static geometry only, no alpha/transmission/dynamic refit in this owner.

## Actual Evidence

`node tools/static-mesh-query-gpu.mjs <absolute-dawn-index> <new-output>` executes
real D3D12 pipelines over indexed plane fixtures AND current authored static
forest.mesh +ground (108432triangles/216863nodes). The separate dense instanced
grass pass is NOT added to this BVH. Independent scalar brute-force triangle
oracle checks every nearest result without any BVH boxes/escape links.

Simple153rays include six invalid inputs, open-limit/parallel/axis rays and an
off-screen object. Forest64rays yield58hits/6misses. Closest and any-hit complete
without exhaustion; max851nodes/17triangle tests per nearest forest ray, max
829nodes/11triangles for any-hit. Max forest metric error0.00001687524m.
Barycentric points, authored normals, UV/material IDs and facing agree.
Budget1 controls return explicit exhausted statuses, never fabricated misses;
tail canaries intact and every ray output written. Validation/cleanup errors0.
These are correctness/work COUNTS, not measured dispatch speed or game FPS.

Complete raw geometry/normals/rays/shader/source/results retained in
docs/evidence/static-mesh-query-20261110/gpu.zip, SHA256
b08efcba65987e1d6ad84baca0ff9489332bd564798c086889d3ae8bb73124fd.
Tests authenticate every byte, replay independent brute-force checks and native
Naga validation of exact executed WGSL. One initial reserved WGSL identifier
was rejected before dispatch and corrected, not accepted as a successful run.
The later standalone triangle accessor replaces a temporary factory export;
emitted shader bytes remain exact. Historical optical hashes stay unchanged.
Later batch-capacity API extension preserves executed one-batch behavior and
shader bytes, with separate CPU capacity/lifetime checks.

## Remaining Integration

Final checks: root6213tests/6175PASS/38skip/0fail; focused15PASS. Shared
standalone WGSL validates in native Naga; default assembly PASS and isolated
browser bundle15.1kB PASS (not production npm build). Offline Cargo check13.37s,
59existing warnings. No same-tree generation overlap with full Node snapshots.
All GPU/test/Cargo/worker handles terminal. Initial raw-source optical failures
were resolved by leaving the original character factory file EXACTLY unchanged,
not by repinning or weakening historical artifacts/tests.

New path is NOT in production Direct/Specular/GI, no visual/FPS/native-host
acceptance. Next: generate local queries from real continuation rays using
F64-origin-relative transforms, merge with canonical closest hits, evaluate
actual mesh texture/material IDs, and apply visibility per light/bounce.
Then admit unlit primary raster BEFORE Direct, keeping actor SSR/depth/motion
and exactly one atmospheric integration. Do not embed the whole BVH/shading
stack in every monolithic shader; retain the independent intersection stage.
All original platform/water/geography/optics/game gates remain OPEN.

Root transport audit before the grass redirect: `rhi/webgpu-glass-transport.js`
owns one tile-major grouped compute pass and private scratch; external mesh
query/merge needs an explicit synchronous stage boundary that closes/rebinds
the pass, preserving default grouping/indirect admission. Derive record offsets
from the actual manifest, not guessed bytes: dry Specular uses compact `.leaf`,
water-enabled uses parent/leaves. Post-Expand nearest merge before Lighting
must reconstruct all used opaque-leaf fields and reset water expansion state
if a nearer mesh supersedes canonical water. Keep canonical t as query maximum,
skip inactive records explicitly and never treat INVALID/EXHAUSTED as a miss.
Actual texture/material evaluation and primary/secondary attenuation ordering
remain mandatory. These are source findings, not an implemented adapter.
