# Complete Cover Triangle Ray Scene

## Implementation

After6c925b5a's raster-depth gate failed, this uses true nearest triangles for
the full267chunk cover, not raster depth or a local hit as a global field cap.

engine/terrain/planet-mesh-ray-scene.mjs cooks each chunk through the existing
shared BLAS builder, concatenates packets unchanged and keeps private f64
anchors/root bounds. Per-mesh131072triangle limits are unchanged. The total
packet must fit the requested byte budget AND f32-exact index range(<2^24words).
Current scene144230triangles/18452896geometry bytes uses many small BLASes.

frame(camera,bodyCenter) subtracts the body center in f64 before packing chunk
offsets. Descriptors are eight floats/chunk: offset.xyz,nodeCount,globalTriBase,
three reserved zeros. TLAS nodes retain lo.xyz/escape/hi.xyz/chunkIndex. Bounds
are rounded one f32 step outward before building/refitting the shared tree.
Proxy triangles are ONLY an AABB/tree construction device; never traced as
surface geometry. Frame work reads chunk roots/anchors, not source vertices.
Frame cost and per-eye GPU residency are not yet production-accepted.
The first valid TLAS topology is cached and subsequently refitted, not rebuilt
and resorted per view. After that host-only change, the served two-view packet
hashes still match the actual GPU report exactly; no redundant GPU rerun.
Node267chunk frame preparation after8warmups/120samples:median.0805ms,
p95.1898ms. This excludes source/BLAS cook, upload, GPU and application frame
time; raw observations are cpu-frame.json, NOT a foreground FPS result.

shaders/webgpu/planet-mesh-ray-scene.mjs projects the same canonical slab/stackless
loop at both levels; the top-level primitive calls the shared triangle query.
Result retains distance,barycentric u/v,triangle id AND chunk id. Any-hit shares
that traversal and the finite max-distance contract. No ordinary shader,
uniform ABI, binding or renderer default changed in this milestone.

The scene API accepts generic chunk arrays, so complete world coverage is a
CALLER invariant supplied by createPlanetMeshCover, not a certificate bestowed
on arbitrary inputs. Upload arrays are owned but mutable; consumers must not
change published geometry or mix descriptors from another generation.

## Actual Counterexample And Fix

First real GPU run passed distance20m orbital/.02m near but FAILED attributes
for the exact center ray from orbit. The GPU selected triangle213 while the
independent f64 reference found245 in chunk237. The selected213 did not intersect
that stored ray in the reference. Large19million-metre triangle origins lose
barycentric precision; distance alone had hidden the error.

The primitive now rebases the ray near the TLAS chunk entry:
guard=max(.01,abs(near)*32*2^-23), shift=max(0,near-guard),
localOrigin=fma(rd,vec3f(shift),ro-offset). Leaf max distance becomes best-shift,
and the returned distance adds shift. Existing strict nearest comparison,
leaf.001 self-hit rule and miss sentinel remain. This does not restore precision
already lost in ro-offset; FMA lowering on other adapters is not certified.
The numeric guard is not a universal floating-point proof.

The SAME geometry, TLAS/descriptor buffers and rays were retained for the new
source execution. Geometry SHA312ca8867b1d655592f724b87194bec607b46d0cb9ea8de7d9240186a0974fef.
No post-result threshold change: barycentric limit stays.001, distance20m/.02m.

| View | Queries | Hits / Misses | Max Distance Difference m |
| --- | ---: | ---: | ---: |
| Whole globe |51|33 /18|1.22023215|
| Point detail |51|49 /2|.000002233064|

All102nearest AND any-hit checks PASS, including exact-center detail, clipped
finite segments and reversed rays. All816readback words finite; omitted
dispatch retains816NaNs. Selected triangle attributes independently checked
by all-triangle/selected-triangle f64 scans; no CPU BVH oracle reuse. Captured
GPU/console errors[], final phase=disposed and owned buffers/device destroyed.
Same Chrome3/tab1570325110/existing HTTPS4173, no extra server/tab/native game.
Pipeline creation100.3ms observed, NOT cold-cache/production Solar/FPS evidence.

## Evidence And Open Gates

docs/evidence/planet-mesh-scene-2026-11-01 retains failed unshifted and final
fixture/WGSL/raw reports, final independently rebuilt analysis and QA page.
All packet/ray/frame identities are SHA-bound; derived18MB geometry can be
rebuilt from authenticated ETOPO/fine/GLO30 source, not duplicated in Git.
Only102authored rays were executed; this is not an all-pixel/captured-game or
continuously moving-view certificate. Isolated shader validation and packet
tests are separate from GPU execution; normal/field/HDR quality remains open.

The prior raster633m gate remains FAILED, not reclassified as passing by this
new ray query. Do not rerun these102rays unchanged as another milestone.
Next: inspect real production storage/ABI/per-view ownership, then integrate
the complete geometry path under explicit QA admission and measure whole-frame
cost and source approximation. Do not add another parallel shader/scene policy,
duplicate18MB geometry per eye, or silently drop the canonical fallback.

Source interpolation error/LOD selection, physics same-generation contacts,
asynchronous cooking/residency, moving-camera/HDR/rebase, native data ownership,
cross-adapter precision, game FPS, ordinary defaults and public release remain
OPEN. The full original platform/game goal is not narrowed or completed here.

## Integration Decomposition

Read-only independent audit checked both research and clean production source.
rhi/webgpu-pro-pipelines.js scene storage bindings1/6/7/12/16/17/18 plus the
continuation scratch binding(group2/0) consume8slots. Do NOT append three
standalone buffers or assume binding19 is free just because its number is unused.
The bounded next patch is a shared aggregate suffix within binding16's terrain
allocation, preserving all original prefix guards/uploads, with one immutable
BLAS region and separate frame/view TLAS+descriptor regions. Existing buffer
reallocation must rebuild bind groups and retire old ownership, not invalidate
pending submissions. No18MB geometry copy per eye.

Float123/byte492 (FrameUniforms.prevCamUp.w) is currently zero in browser
writeWebGPUUniforms and native write_uniforms; motion reads only.xyz. A proposed
header pointer there is an ABI SEMANTIC CHANGE that must be documented/tested,
not an already implemented feature. Current browser has three uniform/view
slots. Source capability belongs in buildRayPassWGSL->createRayIntersectionsWGSL
before continuation generation/pruning, not in a mutable runtime global.
Native ordinary bindings still stop at17 and current profiles omit globalRelief;
this audit is not native geometry ownership or parity acceptance.

## Checks

22final focused packet/query/analyzer tests PASS, including complete-module Naga.
Full suite3174tests:3142PASS/0fail/32skip/98.967s; build PASS131.8s,
app.bb4e87a5bf/character.3cbcac82e9/styles.be87a848e6, dirty6c925b5a source.
Native offline check PASS; application has52warnings. Assembly PASS. The later
topology-cache change adds one focused test (8packet tests PASS) and preserves
the recorded GPU input identities; broad suite/build were not repeated for
that host-only change. These checks are not renderer/native/FPS admission.

```text
node tools/planet-mesh-scene-fixture.mjs stage <existing-HTTPS-test-directory>
node tools/planet-mesh-scene-fixture.mjs analyze docs/evidence/planet-mesh-scene-2026-11-01/gpu-report.json
node --test tests/planet-mesh-ray-scene.test.mjs tests/planet-mesh-scene-shader.test.mjs tests/planet-mesh-scene-analysis.test.mjs
```
