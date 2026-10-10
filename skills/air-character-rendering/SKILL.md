---
name: air-character-rendering
description: "Debug astronaut FBX import, UV/material mapping, CPU/GPU skinning, ray/raster character agreement, depth occlusion, and animated shadow silhouettes in Eye-Studio/air."
---

# Air Character Rendering

Release isolation/normal CPU check: docs/perf-web-release-2026-10-10.md.
Ship only accepted three shader deltas, not opt-in GPU-refit lifecycle changes.
Any-hit oracle is now archived/hash-pinned; source archives export the identical
GPU shader without Git history. Release836/scoped870hostPASS; isolated6a88b61
is pushed/clean-built, independent three-shader source review has no findings.
Actual normal CPU/grouped preview GPU11.53/CPU9.60ms/errors[], outward BACK;
clean ordinary Lab full-group front/above/below outward/opaque/errors[] verified.
Front GPU9.40/CPU10.10ms; different views are not matched causal A/B.
Clean ordinary Lake full-group front/above/below outward/errors[] verified;
steady front GPU13.43/CPU9.80ms, lower view7.86GPU is a different workload.
Water horizon noise/banding unresolved. Public release remains pendingc0b3934;
no default-all-scenes/M4/100Hz closure. Rebuilding dist does not replace the
already loaded browser bundle; record DOM script URLs before acceptance.

Exact any-hit candidate: docs/character-anyhit-2026-10-10.md. Shared traversal
stops only on existing qualifying triangle for boolean BVH shadow queries;
nearest-distance and capsule routes unchanged. Actual274synthetic/shared-edge
GPU rays plus negative verified,869hostPASS; same-tab full-scene lighting3.77->
3.08ms/GPU12.71->12.12,54000sampled RGB exact/errors[]. Local QA/GPUrefit only,
not full silhouette/all-scene/default/M4/native/100Hz acceptance. Next normal
grouped/default CPU-refit scene checks and release gate, not blind shadow tweaks.

Game GPU refit candidate: docs/character-gpu-game-integration.md. Opt-in shared
full-mesh pose/plan, same-encoder refit before ray consumers, no CPU BVH upload.
CPU writes invalidate output ownership before GPU reuse. Common admission retains
both histories; current full-optics QA still exceeds10ms on NVIDIA. A/B/newest
bundle, failure injection, scene/movement/M4/native gates remain separate.

Refit RHI/admission candidate: docs/character-refit-rhi-admission.md. Preserve
full geometry. Cached plan resources do not imply output topology ownership:
plan swaps and overlapping packet writes must reseed on reuse. One outstanding
encoder, private status tokens and shared GPU frame rejection protect temporal
history. Actual28 browser JS refits plus UV-corruption negative control PASS;
hashes, exact UVs, containment, inactive swap regions and failure cleanup checked.
This is not game/image/FPS acceptance; keep full integration and M4 gates open.

Full GPU refit candidate: docs/character-shadow-gpu-refit.md. Actual local
BVH subset4.70ms; CPU packet includes it. Validated topology plan and shared
compute passed actual Vulkan execution on full idle/run/jump mesh plus five
executed mutants; not production RHI-enabled or FPS improved. Preserve full
geometry, separate depth dispatches and require frame admission/status ownership.
Use tools/validate-character-refit.mjs for hashed fixture/negative-control evidence;
its numeric tolerance is not arbitrary-transform/raster equivalence proof.
Fixtures preserve signed-zero UV witnesses across JSON and cover tiled UVs;
the GPU probe seeds output once per base and tests repeated updates/recovery.

Latest public ordinary Lab/Lake static front/above/below regression:
docs/public-character-regression-2026-10-10.md. Full Lake groups ready, outward
anatomy/errors[] in all three; movement/underwater/native/M4 remain open.
No image here accepts water quality or whole-engine performance.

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

Visor source audit: docs/character-visor-transport-audit-2026-10-10.md. Active
raster reflection is a 12cm projected screen-color sample, not a reflected-hit
trace. Confirm front albedo/mask/normals before changing materials. Diagnostic
lab-albedo/mask/normal cameras now observe the front; host test is not image
acceptance. Preserve the full posed geometry and do not darken authored maps
or F0 to hide transport errors.

Current local front witness: docs/specular-color-store-2026-10-10.md.
3c71ad2 lab-back shows chest fasteners/visor/opaque suit/errors[]; label is
opposite visual anatomy. Gray visor material parity and low-angle/underwater
remain open. Saved image is not complete character acceptance.

Public performance/inside-out priority: docs/render-performance-budget-2026-10-10.md.
Public3c71ad2 retains CW and verified trusted manifest/bundles. Actual public
dark geography shows opaque rear suit/stars/errors[]; not full visual acceptance.
Local fixed lab rear suit agrees before/after performance changes. Front/visor
and low-angle gates remain open; same local lab-back witness now booting.
Precision QA is localhost-only; public qa URLs do not select scene/camera.
Read latest docs/agent-status.md before browser actions; do not reload midcompile.
Vertex staging reuse must rewrite every mutable pose; normal-length
fast path retains scaled hypot for extremes. Full BVH uploads remain expensive;
source inspections and3060 measurements do not certify MacBook Air M4.

Start at `engine/character/index.js`, `tools/bake-character.mjs`,
`rhi/character-pass.js`, `shaders/webgpu/ray-character.js`,
`rhi/webgpu.js`, and character/light packing in `env/browser/app.js`.
Paths are relative to the Air repository.

Feature routing: `skills/feature-map.md`. Portable preparation lives in
`tools/character-cook.mjs`, CPU skinning in `engine/character/skinning.mjs`,
native data/pose in `native/src/character/`.

## Learned Contracts

- Browser full-shadow BVH now coexists with flat ray LOD in binding7: cached
  authored94800triangles, posed refit, negative node count and absolute tri base.
  Shared traversal derives node base=triBase-nodes*8; native remains zero-base.
  Read docs/character-shadow-bvh.md before altering packing or capacity. Mock
  uploads/native Vulkan probe pass; one fixed Earth browser silhouette and
  shadows-off A/B exist. Optimized refit Node median5.49ms is NOT game FPS;
  matched optimized browser/all-emitter analytic penumbra remain open. Preserve
  same-buffer UV updates and full posed mesh, not capsule substitutes for speed.

- Both browser surface paths need self-depth: monolithic formerly had no depth
  attachment while Pro did. Common less/write depth32float pipeline and existing
  frame target are now wired in both; alpha shadow stays depth-free. See
  docs/character-material-parity.md. Descriptor tests are not GPU image proof;
  Lake above/below inside-out user report remains visually unverified.

- Seed native controller.facing with Actor's initial visual direction. Leaving
  it None lets the first idle camera view choose a different body orientation,
  making a nominal front witness show the back. Actor idle-camera regression
  passes; ordinary lab frontv2 shows black visor/chest/opaque suit afterfix.
  This does not certify browser/reflection parity or acceptable frame cost.

- Map selection is canonical engine/character/material-textures.json, consumed
  by browser import, cooker and native scene textures. Read
  docs/character-material-parity.md: native ray path previously used Color.png
  instead of the raster color atlas, and omitted flipY/sRGB. Keep native ray
  and raster row orientation/linear sampling aligned. Re-cook v5 assets after
  changing this config; metallic-named authored atlas is not a metalness map.
  Pixel decoding/type checks passed; final appearance still needs runtime gates.

- Authored forward is local -Z; model basis right/up/-forward has determinant +1.
  Do not mirror UVs or invert controls to compensate.
- Browser exterior winding is CW with production right/up/forward camera
  bases and ray-matched +Y projection; native CCW uses -Y. Never test with
  a mirrored right vector: that masks inside-out surface culling. See
  `tests/character-projection.test.mjs` and the Vulkan character-screen probe.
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
