# Native planetary overview integration

## Implementation

`native/tools/export-planet-overview.mjs` invokes the shared
`engine/terrain/planet-relief-stream.mjs` loader with a local asset-root port.
The pinned global source is verified by the existing loader; there is no
second Rust height formula, network acquisition, or replacement regional map.
`export-earth-scene.mjs` preserves its JSON output and emits a little-endian
`planet-overview.bin` plus CPU sample oracle beside it during the native build.

`native/src/gfx/global_relief.rs` admits only the current v1 2160x1080 packet
or the disabled 16-zero header. It checks finite values, dimensions, bounds,
reserved fields, payload extrema and device storage limits before replacing
the live buffer. The static overview is decoded once; upload happens on scene
installation, not per frame. SceneBuffers owns the production binding18 buffer.
The native shared shader profiles explicitly enable global relief for world
profiles and exclude it from Lab.

Only the orbital Planet scene (`ring.is_some()`) installs the overview.
Earth/Lake/Rocket deliberately retain their current surface until their actor
contacts and camera terrain can publish one consistent generation. This is an
initial global consumer, NOT native fine terrain or photographic streaming.

## Evidence

- Focused exporter and longitude tests: `node --test
  tests/native-planet-overview-export.test.mjs
  tests/global-relief-seam-wrap.test.mjs`: 9 passed.
- Existing full native run: 103 passed, 25 ignored; source log
  `.air-agents/native-overview-rust-suite.out`.
- Existing full Node suite exited zero; source log
  `.air-agents/native-overview-node-suite.out`.
- Production WorldDry trace/layout/SceneBuffers GPU tests executed on both
  Vulkan and DX12: 18 sites, including 14 planetary rays and four orbital-tube
  occlusion controls. Exact seam discovery and retained GPU evidence:
  `planet-longitude-seam-2026-10-28.md`.
- Independent read-only review found no concrete scoped admission, ownership,
  layout or scene-gating defects. Review is not runtime acceptance.

## Open Gates

No ordinary native image, sustained frame-time or cold-start acceptance yet.
Vulkan external validation layers were unavailable; wgpu error scopes and GPU
outputs are the evidence, not a claim of active Khronos validation layers.
Native fine/point packets, photographs, dynamic actor/view scheduling and
atomic renderer/physics publication remain required for actual browser parity.
Keep this candidate on the work branch until ordinary scene validation.
