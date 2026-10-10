---
name: air-render-architecture
description: "Design or change RHI, GPU resource contracts, render passes, and native Vulkan/Metal portability in the Eye-Studio/air engine. Use for backend parity, bindings, buffer layouts, frame targets, and render architecture changes."
---

# Air Render Architecture

Selected-tree check scope (2026-10-11): inspect native/Cargo.toml and build.rs.
This tree has optional native-jolt OFF by default; plain cargo check is not
Jolt acceptance. build.rs validates monolithic ray.wgsl only, not all Pro WGSL.
Native496B ABI correction: docs/native-orbital-uniform-2026-10-11.md.
Double-derived orbital residuals/browser-Rust5case agreement, invalid prior
motion and native first-frame Y sign; native image/temporal parity still OPEN.
Naga gate now expanded: docs/native-shader-module-validation-2026-10-11.md.
Assembler-derived list covers13complete modules, real invalid-Pro negative
rejects. This supersedes monolithic-only validation, not GPU pipeline evidence.

Optional GPU refit20N consumer: docs/character-geometry-refit-2026-10-11.md.
Same encoder/model copies for every uniform; sixth storage admission binding,
20B pending/count/error status and final exact-count gate. No default/FPS claim.

Optional raster consumer owner: docs/character-geometry-raster-2026-10-11.md.
Device/encoder/private receipt checks, EIGHT storage bindings including prior
support, model copies64/384 after host uniforms, GPU-gated indirect draw.
Host lifetime success is not GPU/PRESENTED admission; no game/default/FPS claim.

Optional geometry buffer ABI: docs/character-gpu-geometry-pack-2026-10-11.md;
actual browser chain: docs/character-geometry-browser-2026-10-11.md. Initial seven
storage bindings now eight with prior support; raster48B/refit20N unchanged. No partial-output
consumer allowed; actual game RHI/PRESENTED/native/M4 integration remains open.

Browser optional GPU-pose owner evidence: docs/character-pose-browser-2026-10-11.md.
Actual small/reuse/failure/full authored GPU cases pass. maxStaticPackets bounds
resident identities; explicit retireStatic required, GC is not GPU eviction.
Post-claim encode failure requires discarding encoder and disposing/recreating
owner; complete consumers/PRESENTED/native/M4/FPS gates remain open.

GPU skin/support chain and RHI admission: docs/character-pose-chain-2026-10-10.md.
Actual Vulkan epoch-stamped chain passes and rejects old finite pose without skin.
Optional selected RHI owner initializes failed final status and uses bounded fenced
retirement; docs/character-pose-pass-2026-10-10.md. Epochs cannot wrap; position.w
is metadata. Browser owner/consumer/PRESENTED gates remain open; numerical kernels
and mocked lifetimes do not establish host parity or FPS improvement.

Grouped transport binding reuse: docs/transport-binding-reuse-2026-10-10.md.
Pass-local compatible layout prefixes permit scene/effects binding once;
scratch rebinding still follows group identity and dynamic tile offset.
Diagnostic split passes require fresh bindings. Command reduction alone is
not measured FPS or browser/native acceptance; check the linked runtime state.

Current-release GPU refit port: docs/character-refit-release-port-2026-10-10.md.
Same-encoder pose/refit/admission works in fixed QA, but adds0.52ms GPU cost and
needs ordinary/all-eye/scene/failure/M4 gates before default enable or deployment.

Whole-module pruning candidate: docs/stage-module-function-scope-2026-10-10.md.
Shared tiled finalization preserves exact retained bodies/globals/ABI; nested
template calls need balanced scanning, including inner calls. Full912/Naga15
and initial fixed-region GPU RGB equality passed, with unchanged10.94ms cost.
Not an FPS/cold-start win by itself. Clean5f04 host normal/underwater/active
glass gates passed; paired preload optimization evidence is separate in
docs/glass-preload-guard-2026-10-10.md. Public promotion tracked in delivery doc.

Use inside the Air repository, identified by `rhi/webgpu.js`,
`native/Cargo.toml`, and `shaders/webgpu/ray-pass-manifest.js`.
Paths below are repository-relative. Reinspect current code; the audit is dated.
Use `skills/feature-map.md` for routing and `docs/native-render-mode-gap.md`
before claiming frontend mode parity.
Read `docs/engine-layer-contract.md` when changing engine/game/host boundaries.
Preserve four product layers: standalone renderer with video settings,
gameplay engine with Jolt, world with geographic/celestial domain data, and
authored game with scenes/mechanics/assets. World emits terrain/environment
descriptions through ports, not GPU commands or live solver pointers.
Platform/RHI adapters must not become separate games. Shared algorithms/data
contracts, not matching directory names, establish portability.

## Entry Points

- `rhi.js`: browser backend selection, currently WebGPU only.
- `rhi/webgpu.js`, `rhi/webgpu-frame-targets.js`: command submission and targets.
- `rhi/webgpu-uniforms.js`, `shaders/webgpu/ray-header.js`: browser/WGSL ABI.
- `shaders/webgpu/ray-pass-manifest.js`: shared shader composition and pass order.
- `native/src/gfx/renderer.rs`, `native/src/gfx/pipelines.rs`: native execution.
- `native/src/gfx/uniforms.rs`, `native/src/constants.rs`: native ABI mirror.
- `native/tools/assemble-shaders.mjs`, `native/build.rs`: generated shaders.
- `engine/game/frame-packet.js`: game-to-render boundary.

## Workflow

1. Identify the active frontend and renderer mode. Shader generation does not
   imply native execution of that pass. Check both the manifest and its caller.
2. Before changing a resource, list producers, consumers, lifetime, format,
   units, coordinate space, and maximum range. Propagate ABI changes through
   JavaScript, WGSL, Rust, bind-group layouts, and target allocation together.
3. Keep gameplay and DOM settings outside GPU resource ownership. Prefer typed
   frame data and an explicit capability query over backend-name branching.
4. Record pipeline inputs/outputs and optional-pass dependencies. Reuse the
   shared manifest instead of adding another independent pass list.
5. Validate shader assembly, affected pipelines, and both frontends where
   affected. Report unavailable platforms rather than assuming parity.

## Fragile Contracts

- Raw meter distances cannot be stored in half floats at orbital scale.
  Choose a documented depth encoding or suitable float32 resource and update
  every reconstruction consumer. Float32 world coordinates alone also do not
  preserve centimeter detail at planet radius.
- Multiple `queue.writeBuffer` calls to one uniform allocation before a single
  command-buffer submission do not snapshot uniforms per draw. Use separate
  allocations, aligned dynamic offsets, or an indexed per-draw data buffer.
- Define projection Y, UV origin, handedness, depth range, and camera-relative
  origin explicitly. Do not solve native orientation with blind shader-text
  replacements.
- Account for bytes per pixel and peak resource lifetimes before adding targets.
  Allocate optional resources only when needed; verify resize/disposal behavior.
- CPU physics roles remain parallel to exported boxes, not new GPU ABI fields.
- Add common effects to shared WGSL composition and common scenes to the export,
  with frontend resource/input/UI adapters rather than duplicate implementations.
  Native Pro execution does not establish Standard-mode parity.

## Native Direction

Preserve WGSL/wgpu portability where practical. Vulkan and Metal are graphics
backends; MetalFX is an optional native reconstruction integration. A Metal
backend does not provide MetalFX automatically. Inspect the repository's pinned
wgpu version and official API documentation before designing interop.

Require a shared color/depth/motion/jitter/exposure/history-reset contract
before adding a temporal upscaler. Keep a working portable path when native
features are unavailable. Do not advertise hardware ray tracing or WebGL until
an implemented, tested path exists.
