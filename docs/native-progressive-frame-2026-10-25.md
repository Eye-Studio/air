# Native Progressive Pro Frame

## Implementation

The ordinary `gl-native` frontend now executes shared compute sources through
`native/src/gfx/pro_frame.rs`, not `create_ray_render_pipeline`. Core readiness
means Trace, tiled Direct, Atmosphere and Output. Reflections publish separately
(Glass only for world-capable profiles, then Specular). Glossy, Indirect and DOF
have demand-triggered owners; they are not replaced by permanently disabled code.
These optional modes have not all received runtime acceptance in this milestone.

`pro_transport.rs` generalizes the former Direct owner using each graph's actual
stage order, scratch stride, access and dispatch Z from generated metadata.
`pro_image_pass.rs` owns the shared atomic passes. `pro_resources.rs` validates
formats, dimensions, usage, exact bindings and writable aliases before encoding.
Storage views explicitly select mip zero and one array layer. Direct-only device
requirements remain five images; the complete host requests seven.

Scene selection happens before compilation. A profile change replaces geometry
buffer ownership, invalidates frame targets and resets history. Compiler work is
serialized across core and optional jobs, including scene transitions. A stale
result cannot publish into another profile. Menu exit prevents queued work and
new optional jobs, but cannot cancel a driver call already in progress. Failures
latch instead of automatically restarting expensive compilation.

Graph targets carry owner identity and publication revision. Publication/resize
rebuilds targets and resets history. Captured uniforms are immutable and use the
shared framebuffer-top-left ray Y. HDR scene/post/history storage is RGBA16F.
Presentation uses shared `blit.js` and its separate spatial-upscale variant,
with the target-sRGB override and actual crosshair/AA uniforms. This is not TAAU.

`assemble-shaders.mjs` exports all four staged graphs plus five atomic passes for
Lab/world-dry/world-water; generic sources remain unchanged. Build-time Naga checks
21 staged + 81 profile + 5 generic atomic modules. CPU assembly is not GPU evidence.
`shader_progress.rs` retains completed durations. The right-side egui checklist
scrolls and distinguishes waiting, compiling, ready and failed.

## Reproduction And Evidence

RTX3060Ti, driver617.42, Windows, wgpu24:

```powershell
npm test
npm run build
node native/tools/validate-pro-passes.mjs
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
cargo check --offline --manifest-path native/Cargo.toml --bins
$env:AIR_GPU_BACKEND='vulkan'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_pro_images_gpu -- --ignored --nocapture
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_post_gpu -- --ignored --nocapture
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_pro_frame_gpu -- --ignored --nocapture
$env:AIR_GPU_BACKEND='dx12'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_post_gpu -- --ignored --nocapture
$env:AIR_DXC_DIRECTORY='C:/Program Files (x86)/Windows Kits/10/bin/10.0.26100.0/x64'
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_pro_frame_gpu -- --ignored --nocapture
```

- Node1344:1331 pass,13 skip. Rust21:17 pass,4 explicitly ignored GPU tests.
- Vulkan image-admission: ten positive/negative cases including read/read alias,
  two-mip input, missing/duplicate/wrong-format/wrong-size/writable-alias cases.
- Vulkan and default DX12 post:780 known HDR pixels, red2.0 survives, both velocity
  stages, resized partial tiles and rejected former192B uniform binding.
- Vulkan and explicit DXC Lab frame:117 pixels;91 change after real Specular.
  Center RGB changes from approximately .0144/.0216/.0360 to7.199/4.609/2.307
  from an off-camera emitter. Finite scene/focus and poisoned-primary preservation
  under foreign-owner/stale-revision rejection pass. Not an independent numerical
  transport oracle; the prior separate Direct oracle remains separate evidence.
- Actual1280x800 window: Lab base appears after ~4.5s including textures2.26s;
  Direct stage times29-808ms, Specular35-867ms. Settings/menu remain responsive;
  checklist scroll reaches all reflection rows and retains timings.
- Actual Lab -> menu -> Planet succeeds. World textures53.77s dominate base load;
  trace606ms, Direct Prepare5.40s, Atmosphere3.17s, Glass Expand6.86s and Solar4.66s.
  These exceed the fast-start/one-second compiler goal. Do not call it solved.
- HUD observed Lab143-161/Planet129-134FPS after readiness in simple views. This
  is not GPU-timestamp profiling, a percentile benchmark, or full-game acceptance.

Raw local logs: `.air-agents/native-pro-frame-stderr.log` and
`.air-agents/native-pro-frame-node-tests.log`. No public web runtime code changed.

## Open Limits

Full browser/native scene, actor, menu/settings, atmosphere and game parity remain
open. Native scenes are still simplified; the checked Planet view had black sky.
No lake/glass-liquid quality, world-glass numeric oracle, Glossy/Indirect/DOF image
acceptance, presentation color/upscale oracle, Metal runtime or VR acceptance is
claimed here. Texture decode/resampling requires profiling/cooking rather than
another shader split. The old legacy constructors remain unused by ordinary
startup and used layout helpers/probes must not be removed indiscriminately.

Two bounded Cursor jobs supplied full export and checklist modules, independently
integrated. Codex Boyle reviewed resource ownership and authored the two GPU
fixtures; coordinator ran actual GPU tests and fixed findings. No paid retries.
The full goal in `platform-parity-goal.md` remains active and incomplete.
