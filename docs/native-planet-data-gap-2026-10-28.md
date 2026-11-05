# Native Planet Data Consumer Gap

2026-11-06 prerequisite: `docs/global-relief-native-transfer-2026-11-06.md`.
Shared global producer -> explicit LE/hash/body transfer -> pure owned native
world packet now executes on the complete pinned 2160x1080 source, word-exact.
This does NOT close the production binding/profile, world owner, collision
migration, detail acquisition or imagery gaps below. Do not activate a static
packet as a substitute for those requirements or claim native world parity.

## Source Audit

Independent Codex air_platform Hegel inspected current eea8eb34 without editing,
building or running GPU/apps. Coordinator checked the production bindings,
Earth exporter, planet constructor and placeholder texture directly. This is
source evidence only, not new native runtime acceptance.

- `native/tools/export-earth-scene.mjs` still calls `loadEarthSpawnPatch` from
  `earth-terrain-assets.mjs`: the fixed earth-spawn-z14 Terrarium patch, not the
  browser's accepted ETOPO/GLO30 radial field. `scene/earth.rs` consumes the
  generated Earth JSON and `scene/planet.rs` installs one local terrain packet.
- Native Orbit has no terrain owner. `gfx/renderer.rs` uploads local terrain at
  binding16; `gfx/pipelines.rs` production scene resources end at water17.
  There is no production global-relief binding18/storage owner, even though
  the shared geographic WGSL and standalone validation export exist.
- `gfx/shader_profile.rs` lacks a relief capability and the normal shader
  exporter does not enable it. Passing standalone relief Naga/GPU tests does
  NOT make that module part of normal native Earth/Orbit transport.
- Native `gfx/textures.rs` loads NASA day/night parents but its terrain texture
  is a constant256-square placeholder; `gfx/uniforms.rs` leaves terrain_tile
  zero, disabling the shared child-photo material branch.
- Native camera-relative geometry rebasing exists. Geographic actor/view
  scheduling, source acquisition, atlas replacement and accepted-generation
  relief publication do not. Rebasing alone is not planetary data streaming.

## Required Implementation Boundary

Use the existing world planning/packet/provider contracts rather than another
hand-authored native map or an exported one-region snapshot. Add a native
planetary-data owner with independent actor/view interests, bounded verified
acquisition, cancellation/retry, and photographic compositor output. Integrate
binding18 and the relief capability in every consuming production transport
profile; publish the actual mipmapped atlas and geographic bounds. Keep lab
resources/demand disabled where the planet is absent.

Actor relief activation must publish CPU field, mesh, Jolt support, props and
GPU data as one rollback-capable generation. A distant camera may replace its
own data without removing actor support. Recompute local point frames after
f64 origin subtraction; preserve shared datum/source/recipe identities.

Incremental ABI/base-data work is permissible, but cannot be called completed
native planetary parity until moving-camera acquisition, actor contacts and
ordinary Earth/Orbit images execute. Native WGSL validation, a static snapshot,
and successful browser images do not satisfy those gates. This remains part
of the full active goal, not a replacement or reduction of it.
