---
name: air-geospatial
description: "Implement Air world-layer geography, GPS/latitude/longitude, planetary terrain and imagery streaming, permanent geographic assets and celestial reference frames. Use for Earth/Sun/Moon domain data, not generic shading."
---
# Air Geospatial World

Prepared imagery catalogs: ../../docs/prepared-imagery-catalog-2026-11-12.md.
Shared createPlanetDetailPlanner snapshots/validates geometry once per catalog
generation; browser prepared packs reuse it. Dynamic view/source readiness is
NOT cached. Standalone API keeps live validation; frozen records protect future
plans from result mutation. Nested source metadata is not deep-frozen. Not3FPSfix.

Centre-view IO cadence: ../../docs/surface-interest-release-2026-11-12.md.
Sharedsurface-interest-sampler100ms/smallmotion; invalidate onprovider/body/time/
turn/displacement. Onlyterrain/imageryresidency, NEVERphysics/visibility/render.
34selectedtests/browserbundlePASS, notFPS/nativeproof. Immutableproviderrequired;
publishedfield replacesquery. Existingqueryclosure assumesfixedbodylifetime.

Global packet cache: ../../docs/global-relief-packet-cache-2026-11-11.md.
Private decoded elevations allow lazy per-field angular derivative/extrema
preparation once; radius validation/bounds remain per call, packets stay fresh.
Never memoize an exposed mutable packet or reuse a radius-dependent Lipschitz
value for another body. Exact old-formula/mutation tests and actual ETOPO CPU
samples qualify preparation only, NOT recurring browser cost or a 3FPS fix.

Photo worker release: ../../docs/planet-photo-worker-release-2026-11-11.md.
Runtime9d1f8d7a0 public/LAN HTTPS bytes and Worker MIME verified,Deploy42922897951
SUCCESS. Fresh snapshot buffers transfer, resident ImageBitmaps never do. Keep
exact16row geographic math, cancellation/deadline cleanup and hashed worker URL.
Actual1024 Node-thread parity is NOT browserFPS acceptance; Rocket3FPS OPEN.

Rocket IO-cache release: ../../docs/rocket-world-cache-release-2026-11-11.md.
Runtime261b0b2b/Deploy42906564402 SUCCESS, public+LAN exactHTTPS verified.
Basis-length roundoff must not bypass the100ms interest cache; relative1e-12
comparison retains meaningfulscale/projection/query/jump/turn/age invalidation.
This is IO-only, not physics/ray tolerance or a measured fix for Rocket3FPS.

Advancing overview transfers: ../../docs/lan-relief-progress-2026-11-09.md.
30s inactivity plus180s absolute bound; only nonempty chunks renew, compressed
Content-Length is not decoded length. Preserve exact size/SHA/abort protections.
Selected publication is tracked in ../../docs/static-cache-release-2026-11-09.md.

Use for real geographic data, planetary fields, GPS and celestial frames, not
generic shading. Start with [feature routing](../feature-map.md) and the
[central candidate decisions](../../docs/renderer-candidate-decisions-2026-10-31.md).
Read only the topic references needed; recheck code before treating dated
evidence as current. [Current handoff](../../docs/agent-status.md) owns live status.
The [complete archived entry](references/checkpoints-through-2026-11-06.md)
is dated evidence, not active instructions or a pending-work list.

## World And Data Contracts

- World supplies shared simulation/render inputs; game consumes world and host
  adapters own IO. See [layer contract](../../docs/engine-layer-contract.md) and
  [geospatial APIs](../../docs/world-geospatial.md) for coordinates/GPS/celestial work.
- Air axes are +Y north, +Z Greenwich, +X 90E. Declare spherical versus WGS84
  geometry and vertical datum explicitly (ETOPO: EGM2008). Missing GPS altitude
  is null, not zero; location acquisition requires host consent/permission.
- Separate body-fixed positions from f64 spin/orbit frames; preserve body IDs,
  epochs, time scales and velocity transforms. Subtract f64 anchors BEFORE f32
  conversion. Use [world precision](../../docs/world-precision.md) for CPU/GPU rules.
- Renderer, secondary rays, props, Jolt and basins must share the effective
  height field. Replace covered sphere support, not another floating plane.
  Route through [surface convergence](../../docs/planet-surface-convergence-2026-10-27.md)
  and [mesh/physics publication](../../docs/planet-relief-publication-2026-10-27.md).
- Real detail requires actual source resolution/datum, seam/pole/nodata handling
  and provenance. NASA500m/ETOPO60arcseconds are distant parents, not street detail.

## Public Source Roles (Browser)

| Layer | Role | Primary modules |
| --- | --- | --- |
| NASA BMNG z1–7 | Global **surface color** (~500m source), indexed ERP windows | `engine/world/bmng-source.mjs`, `env/browser/planet-imagery.mjs` |
| ESA WorldCover annual-v3 | **Regional photos** finer than BMNG where prepared/streamed | `engine/world/worldcover-source.mjs`, `tools/world-detail-http.mjs` |
| NOAA ETOPO 60″ | **Heights** (EGM2008): global overview + 2×2 fine ETOPO60 windows | `engine/terrain/etopo-source.mjs`, `engine/terrain/fine-relief.mjs` |

**Relief detail URL policy:** `env/browser/scene-location.js::reliefPolicy` —
`globalRelief`, `fineRelief`, `pointRelief` (each `0`/`1`). `pointRelief` enables
camera **height** point field via `app.js` `pointDetail`; it is not WorldCover.
**Bounded public verification (main-based QA port, 2026-12):** coordinator HTTPS —
11 BMNG files / 232832 B (bounded sample, not the full pyramid); pinned ETOPO manifest +
eight HTTP samples (`tools/verify-etopo-release.mjs`); CPU admits four real ETOPO
fine tiles at antimeridian (`fineReliefPlan` 2×2 column wrap; `tests/fine-relief.test.mjs`
fixture; live check at 2°N, 179.99°E); one ready Moscow WorldCover z12 PNG SHA matches metadata
(`tools/verify-world-data-release.mjs` fixture 12/4952/779). SWISSIMAGE one HEAD
404 proves only that tile absent, not Swiss global readiness. No full coverage/FPS
claim. Distinct from separate mobile zero-fallback acceptance lines.

## Ownership And Source Banks

Actor/collision and free-camera detail are separate interests. Preserve actor
support exactly, including fine/point/blend/moat domains. Publish immutable
CPU/mesh/Jolt/GPU generations together with cancellation and rollback; never
swap only GPU geometry or silently remove point fields for an easier shader.
Use [live migration](../../docs/planet-live-relief-migration-2026-10-27.md),
[point camera/v4](../../docs/planet-point-camera-2026-10-27.md) and
[source-bank host transactions](../../docs/point-pair-relief-host-2026-10-31.md).
OFF tools-only v4 actor coordinate reuse for numeric A/B:
`tools/candidates/point-pair-actor-coordinate-reuse.mjs` on the admitted
point-pair relief source; narrow actor-in-support/camera-outside trace reuse only.
Stage via `tools/stage-point-pair-numeric.mjs` `{ candidateMode: 'actor-coordinate-reuse' }`;
see [point-pair relief source](../../docs/point-pair-relief-source-2026-10-31.md).
No host registration; GPU dispatch equality vs canonical WGSL remains OPEN.

Match packet schema, owning body/radius/epoch, resources and validated shader
bank atomically. Copied adapters/arrays do not attest source ownership. Keep
canonical fallback on unsupported cases; never clamp unsupported source slopes.
The [point-fine domain preparation](../../docs/point-fine-domain-preparation-2026-11-06.md)
is experimental OFF/unregistered, not ordinary activation or an FPS claim.
Controlled Vulkan/DX12 full/fused numerical gates:
[GPU evidence and limits](../../docs/point-fine-domain-gpu-2026-11-06.md).
Real retained-field cost subsequently REJECTED,40..42%slower:
[decision and exact reconstruction](../../docs/point-fine-real-cost-2026-11-06.md).
Do not continue RHI activation based only on the controlled numerical pass.
Point-v3 owns header15; optional metadata must not shift existing offsets.
Coarse routing needs certificates outside BOTH fine and active point support,
capped at entry to both; v4/dual-fine need explicit handling, not geometry loss.

**Rocket v4 browser cost witness (2026-12-05):**
../../docs/rocket-relief-v4-browser-baseline-2026-12-05.md — parked Rocket IAB
session on public **d8158a8f4**: `single-point-v3`/schema3 ~72fps GPU med ~14ms
then real v4 `point-pair-v3-v4` ~44fps med ~23ms after 120+ samples; not
randomized A/B, not 3FPS closure. `getReliefSourceStatus` **ready** =
active==target bank per `rhi/webgpu-pro-pipelines.js`; checklist ms are compile,
not frame GPU. Synthetic **2549cebf9** Dawn A/B/A: exact 8160 u32, timestamps
slower on candidate — actor-coordinate reuse **rejected**. Next gate: matched
live v4, 120+ ready samples, exact geometry/HDR, one stage. Historical FAIL on
forced pair-v3 frames: point-pair-frame-cost-2026-10-31.md.

## Implementation Routes

| Task | Read First |
| --- | --- |
| Shared data acquisition/residency and host ports | [Host boundary](../../docs/planet-relief-host-ports-2026-10-28.md) |
| Radial point descriptors, datum and local angular precision | [Point field](../../docs/point-height-field-2026-10-27.md), [v3 integration](../../docs/point-relief-integration-2026-10-27.md) |
| Ray step domains, directional rates and blend bounds | [Step domains](../../docs/planet-step-domains-2026-10-28.md), [wide rays](../../docs/planet-wide-rays-2026-10-27.md) |
| Shared global WGSL seam and bound precision | [Longitude portability](../../docs/planet-longitude-seam-2026-10-28.md), [local bound](../../docs/fine-relief-local-bound-2026-11-04.md) |
| Geographic demand, source cooking and permanent storage | [Global demand](../../docs/planet-global-demand-2026-10-27.md), [data admission](../../docs/planet-data-admission-2026-10-27.md) |
| Installed imagery, real channels, hierarchy and footprint | [Regional runtime](../../docs/planet-regional-runtime-2026-10-28.md), [physical RGB](../../docs/worldcover-physical-rgb-2026-10-30.md), [terrain footprint](../../docs/planet-terrain-footprint-2026-10-28.md) |
| BMNG array ABI (foundation) | Binding 5 `texture_2d_array<f32>`; default layer 0; optional loopback cross-LOD via `?framePerf=1&bmngAtomicInactiveLayer=1`; `FrameUniforms` 528 B tail `bmngTerrainBlend`@496, `bmngTerrainSecondaryBounds`@512; `rhi/webgpu-textures.js`, `shaders/webgpu/ray-scene.js` |
| BMNG cross-LOD host admission | `env/browser/planet-imagery.mjs::bmngImageryBoundsOverlap` aligns ascending unwrapped lon intervals with `360·round(Δcenter/720)` before strict `<` overlap; requires positive-area lat/lon; malformed/zero-width bounds reject; dateline z7/z6 plans overlap without per-endpoint ±360 hacks |
| BMNG footprint-led indexed demand (loopback opt-in) | `engine/world/bmng-footprint-lod.mjs` mirrors `reversibleCrossLevelWeight` posting (`π·radius/512`). With `bmngFootprintLodOptIn`, `env/browser/app.js` passes nadir footprint and `gravityBody.radius` before `planetImagery.update`; `bmngIndexedImageryDemandZoom` compares footprint to the **published zoom posting** (`pubFoot=posting/2^Z`, hard catch-up at `pubFoot/2` and `2·pubFoot`, interior cross when `foot≥pubFoot` on finer pub or `foot≤pubFoot` on coarser pub). Symmetric posting deadband `|log₂(foot/pubFoot)|≤0.0011` (RHI `promote≥0.999`) holds primary near posting without a secondary host state machine. Cross-inactive only in open RHI weight interval; height-only when flag off. Tests: `tests/bmng-footprint-lod.test.mjs`, `tests/planet-imagery-host.test.mjs` |
| Partial IO, cancellation, bounded residency and retries | [Progressive acquisition](../../docs/planet-progressive-source-2026-10-28.md), [recovery](../../docs/planet-relief-recovery-2026-10-28.md) |

Implement shared acquisition in `engine/terrain/`; browser files are adapters,
not duplicate implementations. Keep import-time IO/browser globals absent.
Terrain/photo interests use the published field snapshot, not loaded candidates
or reference-datum altitude. Residency hints are not contact/root certificates.
Keep Docker data-stage import closures aligned when shared modules move.

## Native Versus Browser

Native embedded base and ordinary Orbit relief are coarse-only, NOT browser
fine/point/photo streaming or detail parity. Native Earth retains authored local
DEM; global-field Earth/Jolt migration and detailed owner integration need their
own acceptance. Do not revive older claims that
Orbit has no terrain or treat shared WGSL/export tests as native gameplay proof.

**BMNG terrain atlas extent (native + browser):** Indexed tile size and 2×2 window atlas width/height are exported once from `tools/helpers/indexed-bmng-imagery-contract.mjs` (`INDEXED_BMNG_TILE_SIZE`, `indexedBmngZ7WindowPlan`) through `native/tools/export-indexed-bmng-contract.mjs` → `OUT_DIR/indexed-bmng-contract.rs` (`TILE_SIZE`, `WINDOW_TILES_PER_AXIS`, `TERRAIN_ATLAS_SIZE`). Native hosts include `native/src/bmng_atlas_layout.rs` (gfx `BMNG_TERRAIN_ATLAS_SIZE`, spawn/indexed admission) without `gfx`→`world` coupling. Invariant: `TERRAIN_ATLAS_SIZE == TILE_SIZE * WINDOW_TILES_PER_AXIS` (currently 512×2 → 1024² RGBA8 per window); binding-5 allocation and upload validation use that extent only.

**Native indexed BMNG (release QA):** `native/src/world/indexed_bmng_imagery*.rs` + `indexed_bmng_imagery_residency_host.rs` + `renderer.rs`. Default convenience APIs (`bmng_terrain_array_layer_count`, `SceneTextures::minimal`, `DecodedSceneTextures::upload`) always **one** binding‑5 layer. **Opt-in cross-LOD:** both env flags plus installed pack plus Earth/Orbit scene or matching warmup profile allocate **two** layers via `bootstrap_textures_for_scene`, `upload_with_terrain_layers`, and `WarmupRequest::terrain_array_layers` (warmup cache identity). Host blending only when the live texture has two layers and the scene is eligible; single-layer fallback clears 528 B cross-blend tail atomically (`terrain_tile` + zero tail by default). **Opt-in cross-LOD details:** `AIR_BMNG_TERRAIN_BLEND=1` and `AIR_NATIVE_BMNG_CROSS_LEVEL_BLEND=1` (Earth/Orbit only) with the scoped allocation above; adjacent complete windows decode into the inactive physical layer; demand/weight share the same nadir footprint (`indexed_bmng_nadir_footprint`, `indexed_imagery_demand_zoom` aligned with `engine/world/bmng-footprint-lod.mjs`). Physical primary id is packed in `bmngTerrainBlend.x` (+10 steps); promotion at weight ≥0.999 flips metadata; cancel ≤0.0001 clears standby. While cross-LOD primary+standby are visible, `note_interest_with_optics` drains matching resident/cross window keys and geographically harmless key shifts inside published primary/secondary bounds or their overlap (`bmng_geodetic_within_bounds`, antimeridian unwrap); demand outside the pair drops standby CPU-only (no inactive-layer write), preserves resident primary, and admits the latest window through the nonblocking worker; optical cancel (`≤0.0001`) replays `drain_interest`. CPU witnesses: `cross_active_*`, `cross_active_harmless_key_shift_*`, `cross_active_outside_pair_coverage_*`, `stale_cross_decode_after_spatial_invalidation_*`, `bmng_geodetic_within_bounds_handles_antimeridian`. `ReplacePrimaryLayer0`/`publish_cpu_atlas` idle blend must publish `pack_bmng_terrain_blend(0, primary_physical)` — not an all-zero tail — after physical primary=1. CPU witnesses: `cross_active_*`, `replace_primary_blend_encodes_physical_layer_not_zero_tail`, `native_cross_mid_band_*`, `native_promoted_primary_*`; GPU `native_cross_level_two_layer_hdr_center_weighted` ignored without env+device. Without flags — unchanged residency and no extra GPU memory. **Split read-only roots:** `AIR_NATIVE_BMNG_DATA_ROOT` (tiles-lod) vs packaged overview (`native_packaged_imagery_root()`). One background decode, wanted-key/session reject, bounded failure retry, overview restore, warmup `rebind_after_texture_swap` (drops cross-standby CPU-only, publishes idle blend with physical-primary via `pack_bmng_terrain_blend`, not zero 528 B tail — `indexed_bmng_imagery_residency_host.rs`). CPU tests: **19** `#[test]` in `indexed_bmng_imagery_residency.rs` including `texture_rebind_invalidation_clears_ready_standby_preserves_resident_primary` and `replace_primary_blend_encodes_physical_layer_not_zero_tail`; plus `native_publication_path_updates_terrain_tile_and_layer0_cpu`. QA port expects `cargo check --tests` and **42** focused JS BMNG/imagery checks; ignored GPU rebind/HDR readback in `earth_spawn_imagery_gpu_tests.rs` remain fail-closed and were **not** run in the docs batch. GPU HDR witnesses remain opt-in — **not** claimed browser parity, production crossfade, or published native Earth rollout without env + device evidence. Not the same gate as mobile zero-fallback geographic physics.
Use [native transfer](../../docs/global-relief-native-transfer-2026-11-06.md),
[embedded loader](../../docs/native-default-relief-loader-2026-11-06.md),
[GPU storage](../../docs/native-global-relief-storage-2026-11-06.md) and
[Orbit integration](../../docs/native-orbit-global-relief-2026-11-06.md).
Transfer retains source identity, trusted outer authority and declared bounds;
base-only admission must reject fine/point packets, not silently strip detail.

## Assets And Acceptance

Predownloaded sources/cooked packs in `assets/world/` are permanent data, not
disposable caches. Preserve ignored binaries before worktree archival. Track SHA,
license, attribution and immutable recipe/source namespaces; do not overwrite
verified raw ranges or cooked assets. No proprietary Earth-cache scraping when
public sources suffice; Mercator does not cover poles. Source-specific licenses
and CRS gates: [imagery sources](../../docs/geographic-imagery-sources-2026-10-27.md),
[Swiss discovery](../../docs/swissimage-provider-discovery-2026-10-27.md).

Prepared catalogs/labels/downloads are not complete view coverage or installed
imagery. Verify required tile keys, actual PNG integrity/material channels and
installed attribution; preserve fine-first acquisition/coarse-to-fine composition.
Keep asset/CPU tests, shader assembly, Naga, actual GPU precision/root tests,
ordinary image/console checks, matched whole-frame cost, native gameplay and
public delivery as separate gates. Fewer field queries are not an FPS result.
Use related physics/light-transport/render-validation skills as needed. Missing
assets are explicit skips, not passes. Broad coverage, poles, grazing/oblique LOD,
nodata quality and cross-platform performance remain independent acceptance.
Record implementation, invariants, reproducible evidence and limits via the
feature-map knowledge contract; consult central decisions before repeating trials.
