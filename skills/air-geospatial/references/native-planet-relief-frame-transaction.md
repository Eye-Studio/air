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
scope for this gate. The 1×1 target is a depth-oracle convenience only, not a
workload proxy for timing.

## Opt-in primary GPU bench (timestamps)

`native_earth_overview_relief_bench_gpu` (`AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH=1`)
reuses the same Planet frame-transaction OFF→ON seam, WorldDryRelief profile,
embedded packet, and one warmed fixed geodetic equator view. Both arms share
device/resources and a representative fixed primary size (`640×400`, same as the
module fixed-frame harness). The only intentional difference is publication /
binding (`apply_global_relief_publication`). Requires adapter
`TIMESTAMP_QUERY` + `TIMESTAMP_QUERY_INSIDE_ENCODERS` (existing encoder
`write_timestamp` / resolve / map path). Reports per-arm median and nearest-rank
p95 of 16 warmed primary GPU samples after 4 warm + reheat, plus finite hit
identity within each arm and center-depth ETOPO invariants. Primary-only
`ProTracePass` (no Reflections/Glass).

### Bench limitations

- Not ordinary Planet gameplay, window/HUD FPS, cold compile, or Glass cost.
- Not a paired speedup gate or admission of overview publication as faster/slower.
- Timestamps bracket primary encode only; exclude upload/compile/CPU/readback.
- Single fixed equator view; north-ray and multi-state sweeps are out of scope.
- Reheat + map gaps can still affect clock stability; retain raw sample vectors.
- 1×1 readback remains the depth-correctness gate; never use it as a cost proxy.

## Opt-in full-scene Earth A/B (FrameProfile stages)

`native_earth_overview_full_scene_ab_gpu`
(`AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB=1`) extends the existing
`native_earth_fixed_frame_gpu` authored Earth fixture (same follow-player camera,
`Settings::default()`, `640×400`, Reflections + character, local DEM upload) with
a Planet frame-transaction OFF→ON publication toggle on one `WorldDryRelief`
graph. Both arms share device/resources/camera/settings; only
`publish_frame_boundary` + `apply_global_relief_publication` differ.

ON requires bind evidence before timed samples: owned packet `Arc` identity,
`global_relief_enabled`, and `capture_view` `requirements().global_relief`.
Reuses existing FrameProfile pass stamps (`trace`…`ui`) with blocking QA
readback (`FrameProfile::take_submitted_intervals`). Timed samples use balanced
interleaved **ABBA** after fixed warmup (`OFF,ON,ON,OFF` × 4); arms toggle via
cloned `ReliefSnapshot` reapplies — a single `publish_frame_boundary` only
(`NativeReliefGenerationTransaction` consumes staged state; repeated publish is
not supported). Reports per-stage arm medians, ABBA paired deltas per stage (no
assumption that `trace`/`direct` move together), arm sums, and in-log raw
vectors — not FPS. No compact frame artifact writer exists on this harness.

### Distinct deterministic assertions (DEM vs overview)

Ground Ball + authored local DEM is **not** an overview pixel-consumption proof.
In WGSL, `intersectTerrainPatch` still wins when closer and
`gravityBodySphereRootMasked` drops overview/sphere roots inside the DEM
footprint (`shaders/webgpu/ray-intersections.js` gravity-body hit + global-relief
integration). Near-pad Ball primaries therefore stay identical OFF→ON with
overview bound — asserted as **local DEM precedence** (`terrain_enabled` +
`assert_eq` primary hashes).

Overview consumption is asserted separately on the **same** Planet transaction
and `WorldDryRelief` primary graph via an eligible high-altitude geodetic equator
view (`overview_geodetic_view([0,0,1], 100_000)`, 1×1 primary depth): OFF smooth
altitude, ON depth vs embedded ETOPO oracle (tolerance 20 m), nontrivial Δ. That
view sits outside the local DEM footprint; it does not omit `upload_terrain`.

```powershell
$env:AIR_GPU_BACKEND = 'vulkan'   # or dx12
$env:AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB = '1'
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::pro_frame::orbit_fixed_frame_gpu_tests::native_earth_overview_full_scene_ab_gpu -- --ignored --exact --nocapture
```

### Full-scene A/B limitations

- Default Planet/`native_earth_fixed_frame_gpu` remain unchanged (`WorldDry`, no
  overview). This gate is ignored + env-gated only.
- Not ordinary window/HUD FPS, cold compile, browser point-v3/v4, or admission
  that overview is faster/slower.
- Ground Ball primary OFF≠ON is **not** required and must not be relaxed into a
  soft check; DEM precedence equality + high-altitude oracle Δ are the gates.
- `WorldDryRelief` + Reflections compiles Glass (orbital capability); ground
  coverage still asserts zero ring pixels. Glass inside-pass detail
  (`AIR_FRAME_PROFILE_GLASS`) is not required.
- Timestamps exclude upload/compile/CPU map gaps; reheat + readback can still
  disturb clocks. Block OFF-then-ON cohort order is avoided; ABBA paired deltas
  are attribution only, not FPS or admission.
- High-altitude 1×1 depth is the overview consumption oracle inside this harness;
  the standalone primary-only bench remains the lighter cost proxy.

## Not in scope

Network acquisition, Jolt migration, photo residency, public docs delivery.
Ordinary window/FPS, Glass compile, or visual observation claims.