# Astronaut Realtime And Crowd Audit

## Actual Asset

On 2026-11-07, parsed `assets/character/breathing-idle-mesh.fbx` with the actual
Three FBXLoader and ran shared `prepareCharacterModel(root, 1.76)`. Result:
65,691 vertices, 94,800 triangles, 52 bones, four skin-influence slots, one
material group. Counts agree with `assets/character/baked-v5/manifest.json`.
The loader warns about source vertices with more than four influences and
discards excess weights. This audit does not certify the discarded weights.

All four available PNGs in `assets/character/textures` are 2048x2048, verified
from PNG IHDR. Actual material paths come from
`engine/character/material-textures.json`; file names alone do not establish
texture semantics. No texture mapping change was made during this audit.

This mesh is not inherently excessive for one close-up desktop character.
That is an architectural assessment, not measured frame-rate acceptance,
mobile/VR acceptance or proof that many copies are inexpensive.

## Executing Costs And Existing Optimizations

- `engine/character/index.js`: updates mixer/skeleton and calls full CPU
  `bakeSkinnedFrame` each animation update. `engine/character/skinning.mjs`
  applies up to four influences per vertex, reusing major output arrays.
- `env/browser/presenter.js` and `engine/game/motion-history.js`: conservative
  posed-bounds per-eye culling skips raster upload/draw, AFTER pose preparation.
  Offscreen actors can still be required by shadows/reflections.
- `rhi/character-pass.js`: reuses static UV/index data, but a rendered view
  uploads dynamic position, normal and previous-position streams. At full
  65,691 vertex count these three f32x3 streams total 2,364,876 bytes per view
  per update, before optional remapping, uniforms and ray-shadow uploads.
- `engine/character/shadow-bvh.mjs` and `rhi/webgpu-scene-buffers.js`: CPU
  shadow mode transforms real posed geometry, updates triangle records/BVH and
  uploads the full BVH when required. Demand gates avoid proven-unused work.
- `rhi/character-shadow-refit-pass.mjs`: experimental GPU refit still consumes
  CPU-skinned positions; it is not a complete GPU skinning path.
- `engine/character/ray-lod.js`: legacy sampled ray subset is NOT a
  topology-preserving simplified mesh. Ordinary raster actor skips its creation;
  it does not reduce the rendered raster mesh or full shadow mesh.
- No raster geometric LOD chain, distance/significance animation-rate budget
  or skinned crowd instancing path was found. Current host owns one character;
  duplicating a singleton is not a supported scalable crowd implementation.

At unchanged full detail, 100 visible copies imply 9.48 million submitted
triangles per geometry pass and 6.57 million skinned vertices per pose update.
These are arithmetic work counts, not benchmark results or a hardware limit.

## Required Follow-up

Cook topology-preserving, UV/skin-aware mesh LODs offline; select by projected
screen error/size with hysteresis, not distance alone. Preserve near-field
silhouette, visor/material boundaries and animation deformation. Keep collision
geometry independent and validate shadow/reflection LOD separately.

Introduce shared mesh/texture assets plus per-actor transforms/pose state;
evaluate a shared GPU skin/pose-cache path with previous-pose motion inputs.
Schedule presentation animation by significance/budget without reducing game
simulation correctness. Cull each consumer independently: main view, each eye,
shadow and reflection; offscreen does not automatically mean unused.

Acceptance needs representative 1/10/50/100-actor scenes, static and independent
animation cases, near/far views, shadows/reflections on/off and mono/stereo.
Record CPU preparation, GPU passes, upload bytes, memory and visual error.
No crowd runtime or current FPS measurement was executed by this audit.

Industry references: Epic's Animation Budget Allocator documents throttled
skeletal animation ticking within a platform CPU budget:
https://dev.epicgames.com/documentation/unreal-engine/animation-budget-allocator-in-unreal-engine
NVIDIA's skinned-instancing example combines character instances, mesh LODs
and frustum culling; it is a design reference, not a drop-in Air implementation:
https://developer.download.nvidia.com/SDK/10/direct3d/Source/SkinnedInstancing/doc/SkinnedInstancingWhitePaper.pdf
