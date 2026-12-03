# Native Earth Spawn Satellite Imagery (bounded slice)

Date: 2026-11-30. Source-only milestone; no runtime GPU proof in this batch.

## Scope

- Windows native **Planet** only, env opt-in `AIR_NATIVE_EARTH_SATELLITE_IMAGERY=1`.
- One **complete** installed z7 2×2 NASA Blue Marble Next Generation window
  (`imageryWindowAt(23, 0, 7)`), pinned in
  `assets/world/imagery/nasa-blue-marble/manifest.json` and four JPEGs
  `7/{127,128}/{47,48}.jpg` (~26 647 B total).
- Rejects manifest tiles with `derivation` (WMS fragment mosaics), incomplete
  quadrants, SHA/size mismatch, and non-`nasa-blue-marble` source ids.
- Does **not** use cooked `nasa-bmng-august/tiles` or `tiles-lod` (not installed
  in this worktree beyond source metadata).
- Coarse parent `earth_bmng_august_16384.jpg` remains when opt-in is off or load fails
  (`terrain_tile` zero disables the shared child branch).

## Shared contracts

- Geographic window geometry: `engine/world/planet-imagery-window.mjs`.
- Prepared atlas manifest: `assets/world/imagery/nasa-blue-marble/manifest.json`.
- WGSL sampling / `terrain_tile` ABI: `shaders/webgpu/ray-scene.js`
  (`[latMax, lonMin, lonMax, latMin]`); native `FrameState.terrain_tile` matches
  browser upload in `rhi/webgpu-textures.js`.

## Implementation

- `native/src/world/earth_spawn_imagery.rs` — verify manifest, stitch 1024²
  `CpuRgbaAtlas` (world-owned CPU RGBA; gfx upload adapts in `textures.rs`).
- `native/src/world/earth_spawn_imagery_residency.rs` — pure camera demand inside
  the fixed `imageryWindowAt(23, 0, 7)` bounds, one inflight admission, scene-activation
  stale discard, frame-boundary publish snapshot (`terrain_tile` + optional atlas).
- `native/src/gfx/earth_spawn_imagery_residency_host.rs` — off-frame `try_load` on
  demand; camera demand updates even while one transport slot is busy (`preserve_inflight`
  keeps owner inflight aligned); new admission begins only when transport is free; thread
  spawn failure and channel disconnect call `fail_admission` on the tagged generation
  (no render-thread panic); `TryRecvError::Empty` vs `Disconnected` distinguished.
  Frame-boundary publish uploads atlas mips and `FrameState.terrain_tile` only (no
  render-thread shader compile / `block_on`); transient GPU upload failure rolls back
  owner state so demand can re-admit; missing optional warmup terrain mips or a blocked
  publish path call `block_satellite_gpu_publish` instead (coarse owner, no satellite
  `terrain_tile`, no automatic per-frame retries). Pending `adopt_warmup_terrain_mips(None)`
  on scene load only clears stored mips; definitive missing warmup mips use
  `block_warmup_terrain_mips_unavailable`. Stale scene activation discards
  completed admission via owner generation match; scene bind retains transport until
  terminal `poll_admission` (no render-thread join). Env opt-in keeps one host session
  across Planet↔other hops: `set_planet_demand_enabled` gates camera/publish in place
  while `poll_admission` still drains inflight decode (no replacement host, no join).
  Planet reload re-binds scene activation on the same host when demand is re-enabled.
- `native/src/gfx/ray_init.rs` — when opt-in, `ray-warmup` compiles `MipmapPass`,
  reserves 1024² terrain+mips, and transfers the pass through `RayWarmupResult` into
  the residency host (`terrain_tile = 0` until publish). On **Planet** profiles
  without lab materials, a failed optional terrain `MipmapPass` does not fail warmup;
  decode/admission may still run but GPU publish stays blocked for the session (coarse
  parent, no `terrain_tile` satellite bounds, no per-frame re-admission).
- `native/src/gfx/textures.rs` — `publish_spawn_imagery_atlas` updates the reserved
  slot in place; default path remains 256² placeholder.
- `native/src/gfx/renderer.rs` — observes camera geodetic demand, polls admission,
  publishes alongside relief frame boundary work.

## Windows demo packaging (optional)

Default `tools/native-demo-package.mjs` **does not** copy NASA spawn tiles.
Pass `--earth-spawn-imagery` to stage **only** `manifest.json` and the four
tracked JPEG pins for `imageryWindowAt(23, 0, 7)` (~26 647 B JPEG bytes under a
64 KiB package budget). Verification is all-or-nothing and matches
`earth_spawn_imagery.rs` (version/source id, quartet completeness, SHA/size,
JPEG magic, rejection of `derivation`). Tile keys and `terrain_tile` geometry
come from `tools/helpers/earth-spawn-imagery-contract.mjs`
(`imageryWindowAt`); no bulk copy of other `nasa-blue-marble` files or derived
WMS tiles on disk. Runtime still requires `AIR_NATIVE_EARTH_SATELLITE_IMAGERY=1`
on Planet; packaging does not change default Orbit PNG/JPEG closure.

```powershell
node tools/native-demo-package.mjs <cargo.jsonl> <new-output-dir> --earth-spawn-imagery
```

## Limits

- Fixed spawn window only; camera selects coarse vs installed satellite inside that
  window only — not BMNG pyramid streaming, not arbitrary tile tracking.
- Not browser parity, not Orbit/Lab/Rocket; packaged quartet is optional, not default.
- No new downloads, no ESA/worldcover substitution, no runtime verification claimed here.