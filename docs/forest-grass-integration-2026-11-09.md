# Dense Forest Grass Integration

## Implementation

`engine/render/forest-grass-instances.mjs` owns deterministic 8m terrain tiles:
768 tufts/tile, 12 tufts/m2, two crossed triangles per tuft. Stable rank reduces
density over 12..32m, with a final 4m height fade. No camera-grid repositioning.
Two new tiles per engine frame are shared across eyes; hard caps are 96 tiles,
32768 instances and 65536 triangles/view. The existing sparse merged grass
remains; the new cover is a separate near-camera feature, not its replacement.

`engine/terrain/runtime-patch.js` exposes `queryHeightLocal`, using the SAME
triangle interpolation as `queryLocal` without allocating normals/cell results.
The grass sampler uses it when available, retaining the existing API fallback.
1024 random samples plus seams/edges match full-query heights exactly.

`engine/render/forest-grass-view.mjs` transforms F64 world differences into the
fixed patch frame before F32 upload, and rejects distant views before tile work.
`shaders/webgpu/forest-grass.mjs` shares the rigid Pro BRDF and 416B frame ABI.
The actual three MRTs retain metric/log depth, motion, normal and flags80.
Grass receives tree Sun shadows but does NOT cast shadows into their map.

`rhi/forest-grass-pass.mjs` packs all tile frames into one aligned UBO arena per
view, with dynamic offsets, one bulk write and cached borrowed-material bind
groups. Four independent view slots prevent sibling-view overwrite. Instance
buffers stay pinned until actual submission/fence completion or encoder discard.
Borrowed palette, sampler, depth and shadow map are never destroyed here.

`env/browser/forest-world.mjs` prepares the optional pass; `rhi/webgpu.js` draws
it after trees/ground and before the existing late atmosphere/local fog stages.
`env/browser/modules.mjs` exposes the shared factories. The RU/EN video setting
`forestGrass` disables dense selection/drawing, not the legacy sparse mesh.
Toggling OFF retains prepared resources; this is not a no-compilation toggle.

## Reproducible Evidence

`node tools/forest-grass-gpu.mjs <absolute-webgpu-index.js> <fresh-output> d3d12`
executes real indexed instancing, reads every frame and tests shadow, motion,
disabled and omitted controls. 21 frames, three attachments each, are byte-exact
before/after packed upload and the height-only query. The fixture has 7979 tufts,
15958 triangles and 4984 covered pixels. Authenticated raw archives live under
`docs/evidence/forest-grass-{before-upload,packed,height-fast}-20261109/`;
`tests/forest-grass-gpu-evidence.test.mjs` recomputes their checks, not only flags.

`node tools/forest-scene-gpu.mjs <absolute-webgpu-index.js> <fresh-output> d3d12 dense-grass`
also draws actual forest ground/trees and fog. Root and selected-release runs
agree: tree64136, grass15262, ground68803, sky15639 pixels; errors0, live resources0
after disposal. Fog preserves depth/material, 160 CPU probes max error0.00006091.

Observed warm CPU encoding median1.1033 ->0.2606ms after packed uploads. Latest
height-only cold selection median1.1469ms/max2.5105ms versus1.5145/max3.2631ms.
These are isolated fixture observations, NOT whole-game FPS or guaranteed
cross-device gains. GPU timestamps are coarsely quantized; zero samples do NOT
mean zero GPU cost. Shader compilation and execution were real D3D12 runs.

Selected full Node suite:3362PASS/40skip/0fail before the final archive assertion;
root6081PASS/38skip/0fail before height-only API, with latest terrain/grass focused
checks passing. Default assembly and offline Cargo check pass (59 existing
warnings). Native frontend grass integration, ordinary browser images/console/
frame-time acceptance and tree-shadow resolution improvement remain OPEN.
This milestone does not close the complete platform-parity goal.
