# Native Character Surface Prerequisite

This checkpoint advances the full platform-parity goal; it does NOT deliver an
ordinary native controllable astronaut. Browser runtime inputs are unchanged.

## Implementation

- `native/src/character/{mod,pose,mixer,bvh}.rs` reuses the preserved primary's
  portable cooked-v5 loader, f64 hierarchy/skinning, animation mixer and stackless
  full-mesh BVH. Primary files were read-only. Assets already tracked under
  `assets/character/baked-v5`: 65,691 vertices and 94,800 triangles.
- `native/tools/animation-mixer-reference.mjs` uses the actual FBX/Three mixer
  oracle. The absent primary-only cook helper was replaced with local source
  loading, not a second animation algorithm.
- `native/tools/assemble-shaders.mjs` exports EXACT shared `character.js` surface
  bytes, after the ray-header coverage dependency. `native/build.rs` validates
  entries, uniform allocation, vertex locations and MRT shape through Naga.
- `native/src/gfx/character_pass.rs` creates the shared `vsMain`/`fsPro` pipeline:
  four vertex streams, immutable UV/index buffers, CW back-face culling,
  Depth32Float/Less/write, linear HDR RGBA16 + metric hit RGBA32 + material RGBA16.
  Each captured view owns its uniform allocation. Previous positions are explicit;
  there is no implicit frame-history commit. Invalid/nonfinite uploads reject
  before any vertex buffer writes. Scene color and log-depth focus are borrowed
  immutable snapshots, never the same attachments being written.
- Native production material loading now reads the browser's
  `engine/character/material-textures.json`: the authored color atlas (NOT the
  obsolete `Color.png`), vertical flip for all four maps, sRGB color and linear
  normal/metallic/roughness. Missing or corrupt authored images reject rather
  than silently turning into black placeholders. Unrelated world/lab fallback
  behavior is unchanged.

## Executed Evidence

`cargo test --offline --manifest-path native/Cargo.toml --bin gl-native` includes
all-clip Three reference positions, crossfade clocks/weights/skinned meshes,
frame-frequency independence, invalid/paused animation clocks and quaternion
shortest arc. Canonical material pixels/flip match independently decoded source;
an intentionally corrupt image rejects.

`node --test tests/native-character-shader-export.test.mjs`: 3 PASS, including
exact shared factory bytes, load-order failure control and no source mutation.
`npm test`: 1360 total, 1347 PASS, 13 SKIP. Web build and native all-bin offline
check pass. Assembly alone remains weaker than GPU execution.

Explicit GPU fixture:

```powershell
$env:AIR_GPU_BACKEND='vulkan'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_character_surface_gpu -- --ignored --nocapture
$env:AIR_GPU_BACKEND='dx12'
$env:AIR_DXC_DIRECTORY='C:/Program Files (x86)/Windows Kits/10/bin/10.0.26100.0/x64'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_character_surface_gpu -- --ignored --nocapture
```

Both execute the full authored mesh on RTX 3060 Ti: 6,898 visible pixels at
128x192, finite nonzero surface radiance, normalized hit normals and metric
distance, matching logarithmic radiance depth, flags18/material-1, zero motion
without correspondence, and complete rejection behind log-depth foreground.
Two views captured BEFORE one submission produce independently expected nonzero
motion from distinct previous vertex positions (stream3), not a shared mutable
uniform snapshot. The fixture uses `DecodedSceneTextures::upload`, not its own
material loader. An optional `AIR_CHARACTER_CAPTURE` saves an offscreen image;
the Vulkan front image was inspected (opaque suit, dark visor, authored patches).
This tiny image is NOT a scene-performance measurement or all-angle acceptance.

Production texture upload GPU fixture rerun on Vulkan/default DX12: 525,276
channels, three last-mip witnesses, existing mip admission preserved. Character
color now independently checks sRGB-to-linear decode; other mip0 bytes stay exact.

## Open Gates And Next Integration

Default DX12 FXC FAILS character reflection-loop compilation (X3511 unroll limit).
DX12/DXC and Vulkan pass. Do not claim every compiler works or silently disable
visor reflection. Native host/compiler policy still requires explicit resolution.

The new surface owner is not yet connected to the ordinary native frame graph,
player, third-person/free-mode switching or scene lifecycle. Next: compose between
Atmosphere and Output, create immutable scene/focus snapshots (focus.g is LOG
depth, not hit0 metric depth), add render-attachment usage to the selected MRTs,
upload the real BVH after scene upload with correct dynamic buffer capacity and
negative node-count ABI, then verify an ordinary window including movement,
silhouette shadows/reflections and optics. Do not import the old primary GPU pass:
its interleaved streams, CCW/no-depth mono path and metric-focus flag are obsolete.
Full native/game/settings/world/water/XR/rocket and FPS gates remain open.

Cursor CPU port212.011s/5 files and shader export178.367s/3 files completed once,
no violations/retries. Codex McClintock read-only review found corrupt-image
fallback and insufficient production/multi-view witnesses; all three were
addressed and GPU tests rerun. No new servers or terminal windows were created.

Source a90b544a pushed main/release branch. Trusted LAN HTTPS4173 build-info
reports a90b544a/dirty=false, existing server PID15260 reused. Native-only source
does not require an identical public web redeploy; public runtime delivery is
not claimed here. Final Rust suite: 25 PASS/7 explicitly ignored GPU fixtures;
selected GPU fixtures above were executed separately, not inferred from skips.
