---
name: air-geospatial
description: "Implement Air world-layer geography, GPS/latitude/longitude, planetary terrain and imagery streaming, permanent geographic assets and celestial reference frames. Use for Earth/Sun/Moon domain data, not generic shading."
---
# Air Geospatial World

Desktop native-Jolt coordinate launch: `gl-native --earth-site=27.98,86.925`
selects geographic Earth without changing the authored Earth menu scene.
`native/src/cli.rs` validates signed decimal degrees; `native/src/lib.rs`
uses the platform resource mount for `assets/world/terrain/global/tiles-60s`.
No manifest means coarse relief; an installed but invalid pack fails admission.
Desktop `AIR_NATIVE_ETOPO_DATA_ROOT` overrides the packaged tile pack with
an absolute resource root using the same relative path. An invalid explicit
root fails admission; do not silently select packaged or coarse terrain.
Windows release Vulkan verified a package with no `tiles-60s` directory:
an external ETOPO root selected the fine profile while external BMNG
published `7/255/47`; the scene reached reflection-ready frames.
Coordinate mode uses the existing paired ETOPO/Jolt window path. This is a
desktop launch option, not a mobile or web geography UI.
Coordinate startup uses one `air-earth-site` worker for file admission and
contact-packet preparation. The host polls a one-result channel without
blocking, then uploads the accepted scene and starts Jolt on the normal path.
Returning to the menu drops the receiver; a late result cannot launch a
scene, although already running CPU preparation can finish. Surface
suspension retains the request. The loading UI separates terrain from shaders.
Windows release Vulkan smoke at `22.499,179.999` reached reflection-ready
frames with and without the mounted pack, selecting `world-dry-fine-relief`
and `world-dry-relief` respectively. The unoptimized fine path still cost
about 27 ms Direct plus 12 ms Atmosphere at 640x400; this is not FPS acceptance.
Native BMNG residency keeps the most recent camera interest even when it
returns to the window already being decoded. When the residency selects
overview, the gfx host restores layer-0 texels and bounds together, or disables
the tile bounds if overview is unavailable. Successful detail uploads log
`BMNG imagery published` with the admitted window key.
Native imagery interest is driven only by a drawn scene. Coordinate startup
must not decode a detailed window for the loading screen's placeholder camera.
Windows release Vulkan at `--earth-site=22.499,179.999` selected installed
ETOPO60 and published BMNG `imagery-window/7/255/47` before reflection-ready
frames. Before gating requests by `draw_scene`, the same run first published
the unrelated `7/127/47`; after gating, only `7/255/47` was published.
This verifies the runtime handoff at one site, not imagery LOD or FPS parity.
Native indexed BMNG selects z1-z7 using camera height above the reference
sphere. `export-indexed-bmng-contract.mjs` transfers the browser's height
constants to Rust; zoom travels with pending/deferred requests and the
pinned atlas decoder verifies that level. This remains a single 2x2 atlas,
without temporal blending or a screen-space tile traversal.
Native retains the requested zoom inside a 5% band at each altitude
threshold, resets it on scene change, and uses the ordinary shared target
after a larger jump. This reduces height-driven decode churn, not lateral churning.
Native imagery z1-z6 anchors to the center camera ray's F64 near sphere hit;
z7 and sky misses keep the body-relative camera nadir. This affects imagery
interest only, not relief residency or collision; it is not frustum-wide LOD.
`native/src/gfx/orbit_world_texture_derivative.rs` centralizes warmup eligibility
(`warmup_derivative_eligible`) for `world-dry`, `world-dry-relief`, and
`world-dry-fine-relief` when `SceneTextureRequirements::world` is true; forest
replaces ground maps, and lab/water/full stay on authored JPEG. Pin checks,
manifest purpose/schema, source hash/byte caps, and JPEG fallback on Miss are
unchanged; no new derivative blobs. `native/src/gfx/ray_init.rs` selects
`load_for_scene_orbit_derivative_ab` only when a resolved derivative directory
exists. Prior release Vulkan at `22.499,179.999` on relief profiles: JPEG
control spent ~1.57 s resizing the two textures; the mounted PNG package hit
both 4096x2048 entries and skipped those resizes. DX12 QA on ordinary
`world-dry` logged ~2.94 s + ~1.18 s JPEG decode/resize for the pair; same-binary
A/B vs packaged PNG or `--orbit-jpeg-only` packaging is coordinator-owned, not
re-measured here. Both relief arms published the same BMNG window; first
reflection-ready profile appeared about two seconds earlier with PNG in that
single pair, not a startup SLA.
Loading or rejecting a replacement retains the last verified atlas and its
bounds; the shader uses the global map outside those bounds. A scene reset
still restores the packaged overview. Publication and residency share the
verified straight CPU atlas plus ready `TerrainImageryGpuChain` via `Arc`
(worker/overview bootstrap); the frame thread uploads the retained chain only.
Windows release Vulkan published `7/255/47` at the geographic ground site
and `6/95/31` at the authored orbit spawn; both rendered reflection-ready
frames. A CPU regression covers discarding a result from a superseded zoom.

Native ETOPO detail QA: `AIR_QA_ETOPO60_ROOT` selects the local indexed
pack instead of the mutually exclusive fixed `AIR_QA_FINE_WINDOW`.
`native/src/world/fine_relief_tiles.rs` validates four tiles per actor window;
`native/src/lib.rs` rejects stale results and publishes GPU field and local
patch only after Jolt accepts. Free camera does not drive collision residency.
Windows Vulkan QA at `22.499,179.999`: logging confirmed publication of
window `71/12` and two accepted contacts (gaps +0.1 and -1.1 mm).
CPU real-tile overlap and Vulkan/DX12 rejection checks passed. This is not
a frame-rate fix; polar handoff and visual continuity remain unverified.

Regional trace acceleration foundation: `FineReliefWindow::height_envelope`
returns 400 row-major half-degree min/max pairs. Both coarse and fine
bilinear stencils include one-node margins; F32 endpoints round outward.
The map is not in the GPU packet yet. A future step may use a cell bound
only after certifying that the entire ray segment stays in that cell.
The installed antimeridian window `71/12` passed 32,400 CPU samples,
including shared edges. Envelope maximum 27.07 m; no GPU/FPS claim.
Rejected GPU trial: append 3.2 KB of envelope pairs and test every eighth
positive field step using a safe ball-to-cell-edge distance and radial
tangent lower bound. On the Vulkan spawn capture the 2,006,844 rays and
160,890,683 iterations were unchanged; total instrumented test wall time
was 78.5 s versus roughly 10 s previously (not cache-controlled or an
isolated compiler timing). GPU trial removed. Try a coarser one-time ray
interval bound before the trace loop instead of an in-loop cell probe.
Native fine-relief QA-branch default: append 400 interior
slope bounds to the fine packet; blend-edge blocks have no certificate.
Build with `AIR_QA_ATMOSPHERE_LOCAL_SLOPE=0` to omit the optimization;
`AIR_QA_ATMOSPHERE_LOCAL_SLOPE_REFERENCE=1` remains the runtime A/B control.
Matched DX12 default release at `22.499,179.999`, 640x400 Ray, no other
terrain performance QA flags: reflection-ready Atmosphere 8.999/9.000 ms
without the tail vs 3.560/3.561 ms with it. Direct remained about 22 ms;
this removes about 5.44 ms of atmosphere work, not the Direct bottleneck.
Only the atmospheric module uses the tail. It gets one angular-cell
reach and slope bound per ray and limits it by the inner radial shell.
Vulkan spawn counts: 62,466,694 steps vs 160,890,683 (-61.2%), same
2,006,844 rays and zero cap exits. In the +15-degree horizon pose,
both yaw turns at exposures 0.25 and 4 matched the previous HDR bytes.
Build and packet fixture passed. Reflection-ready native release at
640x400, exposure 4: Vulkan Atmosphere 5.017/5.234 ms versus scalar
edge-block 11.752/11.826 ms previously; Direct 4.768/4.542 ms.
Same candidate executable on DX12/DXC: Atmosphere 3.910/3.911 ms,
Direct 3.672/3.666 ms, without a matched DX12 baseline or HDR gate.
Set `WGPU_BACKEND=dx12` for the application; `AIR_GPU_BACKEND` is the
test fixture selector. Confirm the adapter/backend in logs before scoring.
DX12/DXC same-binary HDR A/B: set
`AIR_QA_ATMOSPHERE_LOCAL_SLOPE_REFERENCE=1` to omit the optional tail;
unset it or use 0 for the candidate. At the +15-degree buried horizon,
the four yaw/exposure captures (±8 degrees, exposure 0.25/4) matched
byte-for-byte as did the primary hit buffer. Packet tests passed in both
arms. This is a fixed-fixture image gate, not live motion evidence.
On RTX 3060 Ti DX12/DXC, the same horizon fixture with
`AIR_QA_ETOPO_HDR_DAY_SWEEP=1` and `AIR_QA_SUN_ELEVATION=15` also matched
at +15 and +45 degrees in both arms. The +45 HDR differed from +15,
and the baseline HDR and primary-hit buffers matched across arms.
Stationary DX12/DXC same-binary A/B at `22.499,179.999`, 640x400 Ray,
exposure 4: reflection-ready (`revision=1`) Atmosphere medians over
120-frame windows were 9.080/8.963 ms reference vs 3.877/3.926/3.597 ms
candidate. Direct medians were 3.855/3.776 vs 3.704/3.723/3.498 ms.
These are GPU pass timings, not application FPS. Keep production promotion
separate pending broader visual and platform validation.
Matched DX12 negative control at `27.98,86.925` (Everest), with the same
640x400 Ray, exposure 4 and revision-1 gate: Atmosphere 1.791/1.786 ms
reference vs 1.756/1.751 ms candidate; Direct 5.506/5.708 vs 5.477/5.684 ms.
This does not show a material win at that pose; Direct is the larger cost.
Do not extrapolate the antimeridian speedup to the whole globe.
The same candidate release in Vulkan live walk (`AIR_QA_ETOPO_WALK=1`,
exposure 4) published window `71/12` and accepted both crossings with
support gaps +0.1 and -1.1 mm. This verifies collision residency, not
visual continuity during motion.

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

## Ownership And Source Banks

Actor/collision and free-camera detail are separate interests. Preserve actor
support exactly, including fine/point/blend/moat domains. Publish immutable
CPU/mesh/Jolt/GPU generations together with cancellation and rollback; never
swap only GPU geometry or silently remove point fields for an easier shader.
Use [live migration](../../docs/planet-live-relief-migration-2026-10-27.md),
[point camera/v4](../../docs/planet-point-camera-2026-10-27.md) and
[source-bank host transactions](../../docs/point-pair-relief-host-2026-10-31.md).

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

## Implementation Routes

| Task | Read First |
| --- | --- |
| Shared data acquisition/residency and host ports | [Host boundary](../../docs/planet-relief-host-ports-2026-10-28.md) |
| Radial point descriptors, datum and local angular precision | [Point field](../../docs/point-height-field-2026-10-27.md), [v3 integration](../../docs/point-relief-integration-2026-10-27.md) |
| Ray step domains, directional rates and blend bounds | [Step domains](../../docs/planet-step-domains-2026-10-28.md), [wide rays](../../docs/planet-wide-rays-2026-10-27.md) |
| Shared global WGSL seam and bound precision | [Longitude portability](../../docs/planet-longitude-seam-2026-10-28.md), [local bound](../../docs/fine-relief-local-bound-2026-11-04.md) |
| Geographic demand, source cooking and permanent storage | [Global demand](../../docs/planet-global-demand-2026-10-27.md), [data admission](../../docs/planet-data-admission-2026-10-27.md) |
| Installed imagery, real channels, hierarchy and footprint | [Regional runtime](../../docs/planet-regional-runtime-2026-10-28.md), [physical RGB](../../docs/worldcover-physical-rgb-2026-10-30.md), [terrain footprint](../../docs/planet-terrain-footprint-2026-10-28.md) |
| BMNG array ABI (foundation) | Shared scene binding 5 `texture_2d_array<f32>`, layer 0 only; `rhi/webgpu-textures.js`, `native/src/gfx/textures.rs`; multi-layer/crossfade NOT active |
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

**Native indexed BMNG (release QA, single layer):** `native/src/world/indexed_bmng_imagery*.rs`
verify CPU pyramid admission; `indexed_bmng_imagery_residency_host.rs` + `renderer.rs`
publish layer 0 of binding 5 and pack `terrain_tile`. The single-layer delivery
branch has no blend fields. **Split read-only roots:** an absolute
`AIR_NATIVE_BMNG_DATA_ROOT` points to a root with the indexed `tiles-lod` pack
under its normal asset hierarchy. The runtime package includes the tracked
overview manifest and four z7 tiles, not the full indexed pyramid.
The loader uses `native_bmng_data_root()` for detail and
`native_packaged_imagery_root()` (repo `assets/world/imagery/`, never the external BMNG
install). Renderer does not hardcode QA drive letters; env unset falls back to packaged
root for both. Camera nadir uses `body_fixed_geodetic_degrees` and z7 2×2
`imagery_window_at_z7`. One decode worker, session + wanted key gate; scene change never
joins an unfinished worker (non-blocking drain/try_recv). `current_layer0_upload` keeps
texels and bounds paired. CPU test `native_publication_path_updates_terrain_tile_and_layer0_cpu`
exercises external BMNG + packaged overview concurrently; GPU HDR witness
`native_publication_changes_hdr_primary_center` requires `AIR_NATIVE_BMNG_DATA_ROOT` and
`AIR_GPU_BACKEND`, uses production `ProTransportPass::required_features()` / `aggregate_limits()`,
before/inside/outside HDR compare — NOT browser crossfade/two-layer parity.

**Native opt-in WorldCover annual-v3 (QA, NOT shipped):** absolute
`AIR_NATIVE_WORLDCOVER_DATA_ROOT` wins over the packaged mount; a non-absolute
env disables WorldCover (no silent packaged fallback). When unset, one-shot
discovery via `platform::assets` mount + `PACKAGED_ANNUAL_V3_REL`
(`assets/world/imagery/esa-worldcover-2021/annual-v3`) and `preparation.json`
recipe gate (`native_worldcover_data_root` / `select_worldcover_data_root` in
`worldcover_imagery_residency.rs`). No marker → BMNG/overview only. Split from
BMNG (`AIR_NATIVE_BMNG_DATA_ROOT`) and ETOPO (`AIR_QA_ETOPO60_ROOT` /
`AIR_NATIVE_ETOPO_DATA_ROOT`). CPU admission `native/src/world/worldcover_imagery.rs`
matches `tools/world-detail-store.mjs` / `engine/world/planet-imagery-grid.mjs`;
residency `native/src/gfx/worldcover_imagery_residency.rs` + host hook in
`indexed_bmng_imagery_residency_host.rs`. Geo spawn: `gl-native --earth-site=lat,lon`
(`native/src/cli.rs`, `native-jolt`). One background `air-worldcover-decode` thread;
deferred interest while decode in flight. Deepest installed parent when fine tiles
absent (witness Alps: demand through z13/z14, installed
`imagery/12/4312/989`, parent reuse across sibling child demands). Publishes
layer 0 only: `HOST_IMAGERY_ABI` `Rgba8Unorm`, `mip_levels: 11` (1024² full
premultiplied-linear chain in `earth_spawn_imagery.rs`), shared binding 5 — no
new shaders. Receipt JSON must match `ANNUAL_V3_RECIPE`. The pack supplies
license/attribution (CC-BY-4.0 / ESA WorldCover); native admission checks tile
identity and both image hashes, not license text. This is not global 10 m coverage. Latitude
−60…+83°, zoom z8–14, ≤8 tiles per 1024² atlas. Browser `WORLDCOVER_SOURCE`
documents source metadata for cooks; native does not download tiles at runtime.
24 CPU tests (`worldcover_imagery` + `worldcover_imagery_residency::tests`, includes
packaged root selection).
GPU witness `native_publication_worldcover_etopo_z12_primary_witness` (ignored):
RTX 3060 Ti Vulkan/DX12 hit0 L1 0, albedo L1 0.730/0.798, HDR L1 1.245/1.363,
local-mesh-off depth delta 0.133/0.361 m — publication/readback only. Benchmark
graph creation on same QA binary (driver cache not controlled): 24.227 s Vulkan /
184.432 s DX12; DX12 directPrepare 65.237 s, atmosphere 65.737 s; asset
admission ~186 ms, imagery publication ~95 ms — not FPS. Rejected: deferred-only
Vulkan 33.25 s total; DX12 deferred aborted after 259 s without graph; budget
opt-in DX12 188.09 s (not a startup fix). Live DX12 progressive timings
8.449 s / 34.490 s / 19.477 s (preview/canonical/off first canonical) were
sequential with uncontrolled cache; progressive policy unchanged. Ordinary demo
packaging excludes WorldCover data.

Use [native transfer](../../docs/global-relief-native-transfer-2026-11-06.md),
[embedded loader](../../docs/native-default-relief-loader-2026-11-06.md),
[GPU storage](../../docs/native-global-relief-storage-2026-11-06.md) and
[Orbit integration](../../docs/native-orbit-global-relief-2026-11-06.md).
Transfer retains source identity, trusted outer authority and declared bounds;
base-only admission must reject fine/point packets, not silently strip detail.

**Native CPU coarse height (v1 base packet):** `GlobalReliefPacket::coarse_height_at`
in `native/src/world/relief_packet.rs` samples the same admitted f32 words as
`globalReliefCoarseHeight`, with f64 lat/lon ingress, WGSL `globalReliefWrapX`
seam reads and pole-cap collapse. Invalid coordinates return `Err`, not a sentinel.
Unit tests cover synthetic cell centers, bilinear blends, ±180 wrap and poles;
`default_relief.rs` compares the embedded ETOPO transfer against
`engine/terrain/global-relief.mjs` `sampleHeight` with `1e-3 m` float tolerance.
The same-packet GPU witness `native_orbit_relief_trace_gpu` agrees within
0.26 m at both dateline sides and the north cap on RTX 3060 Ti Vulkan/DX12.
The equatorial fixture `terrain_real_jolt_contact_matches_embedded_etopo_near_equator`
settles a real Jolt sphere with a radial contact residual below 0.05 m and no
base-radius plane. It exercises `native/src/physics/etopo_contact.rs`, the
bounded CPU contact-mesh builder. The builder brackets a local-up column by
the packet's min/max radial shells and samples the same field during bisection,
before narrowing only local heights to f32. It bounds work to 32 x 32 cells
and a 1024 m width. Pole/dateline vertex fixtures at a translated large-world
origin pass with less than 0.005 m radial error. No gameplay activation.
The same Jolt test rejects a one-metre raised replacement and swaps an
overlapping ETOPO contact mesh in place through
`JoltWorld::replace_terrain_in_place`, preserving body ID, pose, velocity, and
the dynamic rebuild count. It requires existing mesh ownership and player
coverage in both meshes. It is not a transition from the spherical fallback
or a transaction with the render publication.
**Invariant:** CPU height authority is decode-only on validated base packets; it
does not publish GPU storage, physics shells or Jolt contacts.
**Open gate:** atomic relief publication must precede gameplay collision parity;
GPU QA (`global_relief_gpu_tests.rs`, `0.5 m` gate) remains the shader witness.
At native scene load, `SceneBuffers::upload_scene_surfaces` validates the
terrain packet, device storage bound, and water compatibility before writing
either surface. The Vulkan/DX12 Orbit probe checks that a rejected water
packet neither installs new terrain nor clears an existing valid DEM.
This only coordinates the two GPU surface owners, not the Jolt generation.
For contact-mesh QA, `pack_contact_patch` emits the generated v1 terrain
ABI and `jolt_heightfield` reads that packet after the canonical terrain
validator. The GPU probe verifies the packed surface at its true height and
with a two-metre lifted control to distinguish it from the global parent.
Vulkan and DX12 pass, as does the real Jolt contact test with the round trip.
The host retains one prepared scene through warmup and surface suspension,
avoiding duplicate initial admission before physics starts. Gameplay ETOPO
selection defaults off. Windows QA can launch `--scene earth` with
`AIR_QA_ETOPO_SITE=latitude,longitude` (native-jolt build) to enter the shared
ETOPO world profile and spawn on the same packed 1024 m contact mesh.
On the RTX 3060 Ti Vulkan host, the `23,179.999` route reached completed
Reflections and two 120-frame windows at 640x400; Direct alone measured
15.28/15.22 ms. This is not a suitable default quality/performance claim.
The QA mesh is static; moving terrain ownership and authored house/planet
integration remain open.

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

Native ETOPO QA recenters the contact window after 192 m of lateral player
travel, not free-camera travel. One worker prepares the shared terrain packet
off-thread; the renderer publishes it only after Jolt accepts it. Run the
native-jolt lib test filter `etopo` for two real-Jolt support transitions and
the ignored `native_orbit_relief_trace_gpu` probe for render publication and
rejection. This does not certify ordinary Earth gameplay or fine DEM streaming.
Set `AIR_QA_ETOPO_WALK=1` with the native QA site to drive two contact window
crossings using the ordinary frame loop and Jolt input, then return control.
At `23,179.999` Vulkan release accepted both while rendering at 640x400
with reflections, support gaps -0.0004/-0.0006 m and no base ground body.
This tests live physics/render publication, not visible seam quality or
default Earth, browser or fine-tile physics parity.
Fine-window interchange QA: `tools/prepare-native-fine-relief.mjs` uses the
browser loader with a local file port (verified parent, manifest and four
tiles). It emits the unchanged 16-word fine header and 602x602 tail,
with hashes for the parent GPU packet and split payload. For 23,179.999,
set `AIR_QA_ETOPO60_ROOT` to an installed pack and run
`node --test tests/native-fine-relief-export.test.mjs`: reconstruction is
byte-identical to the browser packet across wrapped tile columns 71/0.
`native/src/world/fine_relief.rs` admits the split window for CPU sampling
against the exact embedded parent. Run the ignored
`fine_relief_matches_browser_dateline_and_blend_samples` test with
`AIR_QA_FINE_WINDOW` pointing to the exported directory. Eight real
browser samples (dateline, blend, outside, pole) agree within 2 cm;
bad lengths, hashes and nonfinite payloads reject. The CPU decoder is
not a GPU trace certificate and is not yet attached to a live scene.
The same bounded contact mesh builder can now sample the fine window.
The ignored native-jolt `etopo_fine_contact_uses_detail_and_crosses_the_dateline`
test takes the same `AIR_QA_FINE_WINDOW`, drives a real controller east,
and replaces two resident meshes through the shared scene packet decoder.
The initial mesh differs from the overview by more than 10 m; both swaps
preserve pose/velocity and support within 5 cm. Do not mount this patch
over an overview-only renderer in gameplay: the outer edge needs the
same fine field to avoid a height discontinuity.
Fine `trace_words` reconstructs the shared storage ABI using the exact
parent and fine samples. It recomputes min/max and a conservative slope
bound using the whole admitted parent range (not the narrower browser
support range), rounded outward for F32 storage. The real-window test
verifies an understated external bound produces the same reconstructed
words. The ignored `native_fine_relief_radial_gpu` probe binds that packet
to the shared full trace WGSL. Seven radial rays at 50 km cover both sides
of the dateline, blend edges and the overview fallback. On RTX 3060 Ti
Vulkan and DX12 the maximum CPU/GPU sample error is 0.012 m and root error
0.130 m. Live QA: `AIR_QA_FINE_WINDOW` with `AIR_QA_ETOPO_SITE` selects
`world-dry-fine-relief` (shared regional-v1 WGSL). The same window builds
initial and recentered Jolt terrain and the GPU regional buffer. Vulkan
release at 23,179.999 accepted two shifts (support -0.0004/-0.0014 m),
with reflections ready by the second and Direct near 3.8-4.2 ms at
640x400 using the sky budget. Fixed window, no streaming, default change,
grazing-ray acceptance or visual seam claim.
Known regional-v1 horizon failure: the ignored
`native_fine_relief_radial_gpu` probe now uses the exported native regional
shader and adds four eastbound oblique rays (CPU reference scans at 8 m
and bisects). Both Vulkan and DX12 fail the -3 degree ray at 23,-179.999:
192-step trace returns miss while CPU finds a root at 4,991.069 m. Two
-5 degree hits and the +3 degree miss agree. In the probe only,
`AIR_QA_FINE_TRACE_EXTENDED=1` raises the cap to 1,024; both backends
recover the missed root within 0.87 m. Do not treat the diagnostic as a
shipping fix or enable a blanket higher cap without cost and quality gates.
Build with `AIR_QA_FINE_DIRECTIONAL_RATE=1` to test the shared regional
candidate in both the probe and the native QA scene. Browser loopback
Rocket-only opt-in: `framePerf=1&regionalAtmosphereDirectionalQA=1` wires
`regionalDirectionalRateQA` only while compiling the scalar `atmosphere`
pass for the active `regional-v1` clear bank (`rhi/webgpu-pro-pipelines.js`);
not Trace, Direct, transport graphs, Output, cloud, water, or cooperative
modes. QA timing/evidence only; default off; not production or accepted
quality/perf.
It keeps 192 steps
and tightens the positive-side bound using constant ray impact parameter,
the padded outer shell and the admitted height slope. The -3 degree root
agrees within 0.865 m on Vulkan and 0.847 m on DX12; the other oblique
cases pass. At 23,179.999 on Vulkan, 640x400 with sky budget and reflections,
two stationary Direct windows went 4.08-4.27 -> 3.84-4.01 ms; Trace stayed
around 0.65 ms. Default unchanged; broader root/image/runtime gates remain.
Native render altitude is signed relative to the reference sphere, matching
the browser view packet. The HUD keeps its nonnegative value. Earlier live
native timings at the negative ETOPO site used a zero-clamped shader
altitude: do not use them as horizon-image evidence. The explicit radial
and oblique QA probes already supplied signed altitude independently.
Matched full-graph horizon QA: set `AIR_QA_ETOPO_HDR_HORIZON=1`,
`AIR_QA_FINE_WINDOW`, `AIR_QA_SUN_ELEVATION=0` and
`AIR_QA_ETOPO_HDR_CAPTURE`; run ignored `native_earth_fixed_frame_gpu`
with native-jolt, rebuilding for directional flag off/on. At 23,-179.999,
250 m over the detailed terrain, facing east at -3 degrees, Vulkan 640x400
recovered a visible horizon strip (7,912 sky-to-hit, 0 hit-to-sky, max
shared depth shift 0.139 m). Use `tools/compare-etopo-horizon.mjs` to
produce base/candidate/depth panels. One scene/view, not a proof of all
new intersections or browser/continuous-motion acceptance.
The CPU-only `etopo_horizon_recovered_pixels_match_cpu` check reads the
paired depth captures via `AIR_QA_HORIZON_BASE` and `AIR_QA_HORIZON_CANDIDATE`
plus the same fine-window directory. A systematic spread of 102 recovered
pixels found independent CPU roots, max height residual 0.0524 m and
first-root distance difference 1.0868 m. This samples the recovered band,
not every pixel or every horizon angle.
Native local tile port: `native/src/world/fine_relief_tiles.rs` opens the
pinned manifest once, plans the same geographic key as the browser and
reads only its four addressed tiles. Each read is byte-bounded and
SHA-verified; identity, range and two-sample halos must match before the
window is returned. The opt-in `fine_tiles` tests use `AIR_QA_ETOPO60_ROOT`
and `AIR_QA_FINE_WINDOW`: raw tiles reproduce the exported trace words
exactly, adjacent wrapped windows agree in the overlap, and polar keys
defer. Dynamic scene selection/publication is not implemented by this port.
