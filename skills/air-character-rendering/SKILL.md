---
name: air-character-rendering
description: "Debug astronaut FBX import, UV/material mapping, CPU/GPU skinning, ray/raster character agreement, depth occlusion, and animated shadow silhouettes in Eye-Studio/air."
---

Ordinary06b GPU-refit animated views: docs/character-refit-release-port-2026-10-10.md.
Full optics/no errors, exterior suit/visor above and lower, Running/Running jump
posed silhouette and sphere reflection inspected. Animation preview is not
gameplay collision/movement or M4/default-enable acceptance; retain those gates.

# Air Character Rendering

Full BVH surface selector/material query: docs/character-full-surface-2026-10-11.md.
Same full shadow XYZ/UV packet; no sparse/proxy surfaces in opt-in mode. Three
actual atlas views +384rays vs all triangles exact; not game/GPU producer material
graph/M4/FPS proof. Negative raw count checked BEFORE legacy rounded conversion.

Optional full GPU BVH consumer: docs/character-geometry-refit-2026-10-11.md.
Actual full pose/94,800triangles/shared two-emitter ray masks PASS; stage-complete
GPU admission rejects omissions. Game/reflection-prefix/PRESENTED/M4/FPS open.

Actual GPU pose -> character raster: docs/character-geometry-raster-2026-10-11.md.
Full albedo/contour/depth/velocity checked front/low/above; GPU-gated draw and
model copies work in QA. Default game/full ray-BVH/optics/PRESENTED/M4/FPS open.

Actual optional skin/support -> raster48B/refit20N GPU packing:
docs/character-geometry-browser-2026-10-11.md. Full source UV/reversed remaps,
idle/run/jump and six failure controls verified; not actual game draw/BVH/FPS.
Partial writes require explicit admission; previous pose != PRESENTED history.

Actual browser optional pose owner: docs/character-pose-browser-2026-10-11.md.
Full65,691-vertex idle/run/jump and stale/missing-final/reuse/eviction checks PASS.
Only producer gate; complete game consumers, visible raster/transport, PRESENTED
admission and M4/FPS remain open. Never substitute QA readback into gameplay.

Actual skin->support SAME GPU buffer chain: docs/character-pose-chain-2026-10-10.md.
Five tiny/full idle-run-jump PASS with epoch17; old epoch16 omitted-skin now rejects.
Selected optional RHI owner has private epochs/failure seeds and fenced retirement.
Position.w is epoch metadata, never homogeneous w. Browser owner/game consumers,
PRESENTED admission, M4/default/FPS acceptance remain open.

Optional full-pose foot/headlamp GPU reduction: docs/character-gpu-support-2026-10-10.md.
Selected-only37actual Vulkan cases PASS/3negative controls FAIL; fixed rest head.
CPU-input support proof is NOT skin/support GPU chain, host wiring or FPS proof.

GPU pose migration consumers: docs/character-gpu-pose-consumers-2026-10-10.md.
Numerical probe/admission findings: docs/character-skinning-probe-2026-10-10.md.
Corrected GPU core tracked in selected checkout, NOT connected to gameplay.
Ceil-f32 thresholds, scaled normals, active-bone and finite-arithmetic preflight:
actual Vulkan five tiny cases PASS; full65,691-vertex idle/run/jump PASS max7.16e-7
against production CPU; original bad-threshold negative control still FAILS.
Packet ownership/preflight is mandatory; no partial pose publication/readback shortcut.
Host consumers, reuse, browser/M4 and FPS acceptance remain open.
Keep actor transform separate from baked mesh transform; exact full-mesh foot-min
snap, headlamp, raster/previous-presented, BVH and ray geometry must share pose.
Kernel-only output is not host integration or FPS gain; no full recurring readback.

Retained host pose staging candidate: docs/character-pose-staging-reuse-2026-10-10.md.
Synchronous queue upload copies allow reuse only behind existing submit/reentry
guards; GPU bytes and full current animation remain independent. Allocation
volume reduction is not measured FPS. Ordinary Lake jump/stereo/free-return
runtime passes; M4/native/all-scene/default-enable gates remain open.

Rejected CPU scratch-rounding experiment and new topology/validation gates:
`docs/character-cpu-refit-rejected-rounding-2026-10-10.md`. Math.fround locals
were0.60-1.33% slower in five full-mesh host rounds and reverted. Do not treat
fewer source reads or old042 vertex-upload reuse as a BVH/FPS improvement.

Raster pose uploads: docs/character-vertex-snapshots-2026-10-10.md. Explicit
producer tokens invalidate after skinning AND presented-history commit/reset;
frame-local cache only, never mutable-array identity alone. Distinct encoded
poses need distinct vertex buffers; same token may reuse across eyes while
uniform snapshots stay independent. Host checks/source review are not FPS or
full runtime acceptance. Full GPU skinning must preserve foot/headlamp consumers.

Latest current-release GPU refit port: docs/character-refit-release-port-2026-10-10.md.
Actual same-device GPU/CPU/GPU reduces CPU9.10->6.40ms, increases GPU9.57->10.09ms;
not an FPS/M4 claim. Default remains CPU; ordinary close silhouette/movement gates
are open. Private topology maps must coexist with fused CPU refit/alias semantics.

Opt-in CPU phase diagnostic candidate:
docs/character-packet-phase-timing-2026-10-10.md. Subset rings must not change
geometry or double-count packet cost; host tests/build are not measured gains.

Latest actual public checkpoint: docs/direct-prepare-owned-stores-2026-10-10.md.
Release50c full normal Lake groups and front/above/lower exterior opaque suit,
black visor verified in the existing tab, available errors empty. Public front
GPU13.11/CPU9.30ms is not a matched speedup or M4/100Hz acceptance. Historical
release paragraphs below must not be treated as current served provenance.

CPU full-mesh refit: docs/character-cpu-refit-fused-2026-10-10.md. Pack padded
leaf bounds directly, reduce internal offsets in reverse preorder; preserve
all triangle/UV/transform bits and owned topology snapshots. Frozen hash-pinned
CPU oracle plus full authored idle/run/jump packets and paired browser A/B show
10-11%CPU-refit reduction after alias guard, not game FPS/GPU/native/M4/100Hz.
When UVs share the output buffer, defer leaf writes until triangle packing
finishes; snapshotting UVs would incorrectly erase original sequential alias
semantics. Scratch is lazy/retained only for that case; rerun alias oracles.


Published three-shader optimization: docs/performance-release-delivery-2026-10-10.md
and docs/perf-web-release-2026-10-10.md. Boolean shadow BVH early exit preserves
nearest callers/triangle predicates; archived oracle is hash-pinned/no Git-history
dependency. Local Lab/Lake static outer geometry is verified, not native/M4/
underwater/movement/full reflected-visor quality or100Hz acceptance.

Stereo viewport candidate: docs/character-reflection-viewport.md. Eye-local
reflection UV must map to full framebuffer with per-draw origin and half-texel
eye bounds. Initial `target` parameter failed actual WGSL compilation; renamed
textureSize passes Naga/SPIR-V with a rejected negative control. Ordinary Lab
full-group stereo and mono low-angle accepted/errors[]; Lake/M4/native remain
open. Do not confuse the12cm screen sample with ray transport.

QA camera correction: docs/character-material-live-qa.md. Old look-at QA
bases were mirrored, unlike ordinary cameras; correct albedo could therefore
appear on the wrong visible shell. Keep right=up cross forward, det+1, and
place front material views on positive actor facing. Do not change global
culling from mirrored QA images. Lamp conversion is for per-eye offsets:
mono offset is zero, not the world camera. Corrected QA front now has outward
normals and black lit visor/errors[]; ordinary/lake low-angle remains open.

lab-albedo/lab-visor-mask/lab-normal-view now select the actual front camera,
not the rear helmet; existing benchmark sides unchanged. Regression is in
tests/character-material-qa-camera.test.mjs, not rendered material acceptance.
Active character.js reflection projects a 12cm offset into sceneColor, not
a reflected-hit trace. Confirm authored albedo/mask/normals; do not darken the
atlas/F0 to hide transport errors. Full reflection/material parity stays open.

Browser exterior and initial CPU fix: docs/character-public-fix-2026-10-10.md.
Browser +Y projection uses CW exterior; native -Y stays CCW. Reusable raster
staging rewrites mutable poses, normal sqrt retains hypot extreme fallback.
795 candidate tests and ordinary night scene acceptance do not certify M4
performance or bright above/below views. Preserve full geometry/AA/shadows.

Start at `engine/character/index.js`, `tools/bake-character.mjs`,
`rhi/character-pass.js`, `shaders/webgpu/ray-character.js`,
`rhi/webgpu.js`, and character/light packing in `env/browser/app.js`.
Paths are relative to the Air repository.

Feature routing: `skills/feature-map.md`. Portable preparation lives in
`tools/character-cook.mjs`, CPU skinning in `engine/character/skinning.mjs`,
native data/pose in `native/src/character/`.

## Learned Contracts

- Authored forward is local -Z; model basis right/up/-forward has determinant +1.
  Do not mirror UVs or invert controls to compensate.
- Browser exterior winding is CCW; native CCW uses a different projection Y.
  Test projected triangles instead of blindly copying sign replacements.
- Visor classification is dark AND smooth, with dielectric F0 rather than a
  forced metal-like reflection floor. Preserve the albedo diagnostic.
- Use shortest-arc angular response with deterministic 180-degree reversal;
  normalized linear interpolation can stall at exact opposition.
- Animation uses finite nonnegative actual dt, no artificial minimum step.
  Previous posed vertices advance only when committing a presented scene.
- Foot support projects matrix columns onto local up once, then uses scalar
  vertex heights, no temporary world objects and no downward snap. Preserve
  full posed mesh accuracy when optimizing.

See character material/projection/skinning/turning/foot-support and animation
time tests; `docs/web-character-cpu-2026-10-02.md` contains timing limitations.

## Diagnose Before Replacing Assets

1. Identify the FBX actually loaded, mesh/material groups, UV set, texture URLs,
   and runtime asset revision. Inspect source images and embedded material
   assignments; filenames alone do not prove map semantics.
2. Isolate unlit base color and UV checker views from lighting, normal maps,
   roughness, reflections, and tone mapping. Compare against the supplied
   Mixamo/source reference without expecting identical scene lighting.
3. Verify UV indexing after welding/remapping, UV seams, texture orientation,
   wrap mode, and sRGB versus linear interpretation. Flip UV/image exactly once.
4. Build tangent-space normals from the actual UV tangent basis and handedness.
   An arbitrary world-up basis cannot preserve an authored normal map.
5. Check skin bind matrices, coordinate conversion, scale, posed normals, and
   material boundaries. The baseline importer takes only the first skinned
   mesh; do not assume all FBX parts survive.

## Keep Representations Consistent

The browser currently bakes skinned vertices on CPU and has separate raster,
ray geometry, and capsule/projection shadow paths. Determine which are active
before modifying buffers. Share pose, topology mapping, UVs, and material data
where possible; do not assume changes propagate between representations.

Collision capsules may stay approximate. Visible mesh and requested real shadow
must track the current animation. A cheaper shadow LOD needs an explicit
silhouette/error check, not a cylinder substituted without disclosure.

For multiple shadow draws, inspect GPU buffer lifetime as well as geometry:
repeated writes to one allocation before submission are not per-draw snapshots.
Check mesh occlusion against the ray scene's decoded depth in the same space.

## Verification Set

- Neutral front/back/side views: visor, chest, limbs, and UV seams.
- Idle and running poses: no detached shadow or bind-pose silhouette.
- Behind a sphere/wall, on a raised surface, and under two independently toggled
  lights; no character/shadow drawn through foreground geometry.
- Compare CPU skinning/upload time and GPU passes before/after at equal settings.

Preserve working textures while fixing unrelated shadows. If only source-level
checks were possible, do not report that the character now looks correct.
