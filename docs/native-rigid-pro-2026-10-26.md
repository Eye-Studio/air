# Native Shared Rigid Pro Surface

## Implementation

`native/src/scene/rigid_asset.rs` strictly admits the actual portable cooker
packet, not FBX at runtime. The source is the same
`assets/models/rocket/flight-mesh.json` used by the web game: one visible opaque
mesh,9040triangles, Y-up metres with explicit source conversion. All indices,
UVs, winding and vertex order remain intact; connectivity does not invent stages.
Admission checks schema, material/group/component ownership, finite narrowed
streams, nondegenerate f32 normals, bounds and complete triangle coverage.
Unsupported material/texture/deformation content rejects, not silent truncation.
The supported opaque diffuse/GGX material is the existing web rigid contract,
not a general reconstruction of arbitrary FBX Phong/PBR materials.

`native/tools/assemble-shaders.mjs` now exports EXACT
`shaders/webgpu/rigid-pro-surface.mjs::RIGID_PRO_SURFACE_WGSL` bytes. Native
`build.rs` validates entries,416B Frame, three vertex locations and three MRTs.
The regular HLSL gate also checks this module. There is no separate Rust shader,
coordinate rewrite or astronaut visor/material heuristic in the generic pass.

`native/src/gfx/rigid_pass.rs` provides immutable mesh buffers and per-view UBO/
bind-group captures. Several captures/draws before one submission cannot overwrite
each other's current/previous matrices. It writes shared HDR Rgba16Float,
metric normal/distance Rgba32Float, material/motion Rgba16Float with CW/back-face
culling and Depth32Float. The actual browser shader supplies log-distance focus,
generic-raster/late-atmosphere flags80 and negative roughness encoding.

The pre-existing scene hit image is an immutable input, never an MRT output.
Texture identity checks reject aliases even through cloned wgpu handles. Owner,
format/usage/size/dimension, finite uniform and viewport guards run before encode
mutates the command encoder. Captures retain their sampled texture and bind
resources through wgpu ownership; no per-eye queue overwrite or CPU GPU wait is
introduced in production. Caller supplies model/normal/history matrices in the
same camera-relative frame and sRGB diffuse texture. Only the test waits/readbacks.

## Verification

- `tests/native-rigid-export.test.mjs` runs the actual assembler into an isolated
  output directory and compares the exported shader byte-for-byte to the web
  export. No production dist/server change is needed.
- Loader tests include a small independent triangle fixture, malformed packets,
  material/stream/index/group/bounds/component rejections and every actual packed
  Rocket vertex/index. Coordinator hardened normals whose squared f32 length
  underflows or overflows before normalization.
- `native_rigid_rocket_gpu` loads real mesh/PNG, uploads sRGB with the source Y
  flip and renders three draws: two distinct model/view histories and complete
  occlusion by pre-existing metric scene depth. Both visible draws occur in ONE
  submission. Surfaces have4136/4137pixels and centroids48.164/78.833; opposite
  motion vectors, flags80, roughness and log-focus values are asserted per pixel.
  Opaque source art was visually reviewed in both tracked images below.
- Invalid finite-frame/format/foreign-owner/viewport/cloned-input-output-alias
  requests reject; a separate submitted rejection-only batch leaves color/hit
  zero. A close scene-depth control suppresses all Rocket surface pixels.
- Actual RTX3060Ti Vulkan GPU gate PASS2.15s, DX12/DXC PASS2.32s, validation scopes
  empty. These include texture decode, fixture setup and readback; NOT frame time,
  universal compilation speed, live stereo headset or browser/native pixel parity.
- Full Node1492total/1477PASS/15skip/0fail. Native regular100PASS/21ignored/0fail.
  Final native suite PASS9.67s; all-target CheckOnly PASS13.65s is recorded in
  `.air-agents/native-rigid-pro-check.log`.
  Existing warnings remain; no ordinary binary relink/restart was needed here.

Run the existing process-scoped native toolchain, then set
`AIR_GPU_BACKEND=vulkan` or `dx12` and optionally `AIR_CAPTURE_DIRECTORY`:
`cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
--features native-jolt native_rigid_rocket_gpu -- --ignored --nocapture`.
For DX12 use `WGPU_DX12_COMPILER=dxc` with the existing SDK DLL directory on PATH.
Local final logs: `.air-agents/native-rigid-pro-{vulkan,dx12}-final.log`.

![Vulkan source Rocket](evidence/native-rigid-pro-2026-10-26/vulkan-view0.png)
![DX12 source Rocket](evidence/native-rigid-pro-2026-10-26/dx12-view1.png)

## Remaining Integration

This is the real imported-model native Pro prerequisite, NOT a new ordinary
Rocket menu scene. No launch/staging/controls/plume/smoke/follow-camera gameplay,
rigid-object BVH shadows/reflections, full optical graph composition, VR or whole
game FPS acceptance is implied. The existing web scene is unchanged. Next wire
the native game scene and common authored launch data/shared Rust flight kernel
to this pass; do not replace the model or duplicate browser physics formulas.
Keep `rocket-launch-contract.md` stage/payload asset limitations and all original
goal gates. Native31596 remains in its scene menu, windowed; browser tabs, HTTPS
server15260 and public deployment are untouched.

Codex specialist Leibniz completed only the pure loader (isolated rustc7PASS),
then was reviewed/closed. Coordinator owns export/RHI/GPU checks, normal hardening
and integration knowledge. No Cursor or redundant worker was started this turn.
