# Native Planet Overview Frame Transaction

Integration contract for embedded ETOPO overview admission on native only. Browser
relief-camera generations are unrelated.

## Gate

- `AIR_PLANET_GLOBAL_RELIEF=1` enables `WorldDryRelief` on ordinary Planet
  (`line_light_count == 0`, no lake). Default Planet stays `WorldDry`.
- Orbit always uses `WorldDryRelief`, fail-closed packet validation, and
  production `SceneBuffers::new_with_global_relief` on warmup buffer replacement
  (no frame transaction).

## Owners (Planet QA only)

| Stage | Owner | Action |
| --- | --- | --- |
| Pre-mutation load | `prepare_planet_relief_frame_transaction` | After embedded packet resolve, `stage` generation `1` in a local `NativeReliefGenerationTransaction` before warmup/graph/buffer mutation. |
| Post-mutation load | `commit_scene_global_relief` | Bump `scene_activation`, `apply_global_relief_publication(tx.snapshot())` (disabled header, `packet: None` until commit). |
| First real frame | `GpuRenderer::publish_staged_relief_at_frame_boundary` | `publish_frame_boundary(ReliefLiveContext)` then `apply_global_relief_publication`. Runs only when `draw_scene && ray_ready`, before `capture_view`; not gated on `global_relief_enabled`. |
| Per view | `ProTracePass::capture_view` | Reads `SceneBuffers::global_relief_buffer()`; bind group rebuilt each view. No `record_dispatch_binding`. |

## Orbit (unchanged production route)

| Stage | Owner | Action |
| --- | --- | --- |
| Warmup replacement | `prepare_replacement_scene_buffers` | `SceneBuffers::new_with_global_relief` admits the embedded overview at load; no `NativeReliefGenerationTransaction`. |

## Preserved behavior

- Local authored terrain: `upload_terrain` unchanged; global field does not overwrite it.
- QA packet failure on Planet: `ShaderProfile::WorldDry`, no transaction, `clear_global_relief`.
- Orbit packet failure: error from `load_scene`, not masked.
- `WorldDryRelief` capture without an owned packet: `ProTracePass::capture_view` errors (`Global relief profile requires an owned packet`).

## Source paths

- `native/src/gfx/renderer.rs` — Orbit load admission, Planet QA frame publish
- `native/src/gfx/global_relief_transaction.rs` — stage / commit / live context
- `native/src/gfx/scene_buffers.rs` — `new_with_global_relief`, `apply_global_relief_publication`, `clear_global_relief`
- `native/src/world/default_relief.rs` — embedded overview loader

## Opt-in primary depth readback

`native_earth_overview_relief_readback_gpu` (`AIR_NATIVE_EARTH_OVERVIEW_RELIEF_GPU=1`)
stages the embedded packet, renders primary-only with the disabled snapshot (OFF),
publishes at the frame boundary, then re-renders the same geodetic rays (ON).
Asserts owned packet evidence before the ON encode and nontrivial metric depth
change versus recorded ETOPO sample heights. Full Reflections/Glass are out of
scope for this gate.

## Not in scope

Network acquisition, Jolt migration, photo residency, public docs delivery.
Ordinary window/FPS, Glass compile, or visual observation claims.