---
name: air-geospatial
description: "Implement Air world-layer geography, GPS/latitude/longitude, planetary terrain and imagery streaming, permanent geographic assets and celestial reference frames. Use for Earth/Sun/Moon domain data, not generic shading."
---
# Air Geospatial World

Desktop native-Jolt coordinate launch on checkpoint b588da00b:
`gl-native --earth-site=27.98,86.925` selects geographic Earth without
changing the authored Earth menu scene (`native/src/cli.rs`,
`native/src/lib.rs`, `native/src/scene/planet.rs`). Finite signed decimal
degrees; `--earth-site` rejects `--vr` and requires `native-jolt`.
One `air-earth-site` worker loads optional `assets/world/terrain/global/tiles-60s`
via resource mount or absolute `AIR_NATIVE_ETOPO_DATA_ROOT`; missing packaged
manifest falls back to coarse overview for the contact patch only. Invalid
explicit roots fail admission. One packed v1 terrain packet feeds existing GPU
surface upload and Jolt (`etopo_contact`, no duplicate geometry). GPU keeps
overview `world-dry-relief`; this checkpoint does not select a global fine
shader profile. Stale async results are discarded on menu/suspend.
The mobile/XR integration checkpoint also carries the shared native CPU ETOPO
coarse sampler, verified fine-window decoder, and bounded contact-mesh builder
(`native/src/physics/etopo_contact.rs`, `surface_packets::jolt_heightfield`).
Native CPU coarse height (v1 base packet): `GlobalReliefPacket::coarse_height_at`
matches admitted overview words; `build_etopo_contact_patch` brackets min/max
radial shells then bisects local-up columns (≤32 cells, ≤1024 m). `pack_contact_patch`
emits the same terrain ABI as authored DEM exports; pole/dateline vertex fixtures
at translated f64 origins pass <0.005 m radial error. `jolt_heightfield` must
agree with `ground_clearance` within 0.004 m on packed ETOPO and authored Planet/
Forest/Lake packets. **Local patch vs global relief (desktop `--earth-site` only):**
GPU keeps overview `world-dry-relief`; gameplay publishes at most one **local**
v1 terrain packet for render+Jolt under a stable f64 patch origin while the player
moves (`EtopoContactStream` in `native/src/scene/earth.rs`, wired from
`native/src/lib.rs`). Optional ETOPO60 tile windows refine the contact mesh only;
they do not select a global fine shader profile or change menu Earth/XR/Android
scenes.

Browser Orbit uses deferred overview admission under `regional-v1`; its
camera-driven detail owner is separate from the actor collider. The host
test in `tests/aerial-field-host.test.mjs` verifies that overview/fine v1
retain the same pipeline bank, and point v3 prepares separately and can roll
back. This is a pipeline transaction check, not a live descent witness.

The fine ETOPO60 loader revalidates HTTP cache entries, while keeping verified
tiles in a bounded scene cache. On local HTTPS Orbit at 1 km, this removed the
stale manifest 404 after package installation. The same run then reported
`Point relief host unavailable` and retained overview packet v1. The Orbit
camera now accepts verified ETOPO60 when optional GLO-30 fails. Explicit retry
can revisit that same point window without fetching the ETOPO tiles again.
Protected actor publication still requires its requested point field. The
real-pack CPU test uses a mock GPU commit. Local Chrome WebGPU with the pinned
ETOPO60 pack and no point service also published window 35/12 at 23 N, 0.05 E,
1 km, with schema v1, no camera point field and eight scene frames. The short
GPU timing sample (71.60 ms median, n=8) is not a performance acceptance result.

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
Use [native transfer](../../docs/global-relief-native-transfer-2026-11-06.md),
[embedded loader](../../docs/native-default-relief-loader-2026-11-06.md),
[GPU storage](../../docs/native-global-relief-storage-2026-11-06.md) and
[Orbit integration](../../docs/native-orbit-global-relief-2026-11-06.md).
Ordinary native Planet global overview is QA-only (`AIR_PLANET_GLOBAL_RELIEF=1`);
default Planet stays `WorldDry` with authored local DEM. On that QA path only,
embedded packet read/validation failure downgrades to `WorldDry` and keeps local
terrain upload; Orbit remains fail-closed and GPU buffer admission errors are not masked.
Orbit admission is unchanged: warmup replacement uses
`SceneBuffers::new_with_global_relief` after embedded packet resolve. QA Planet
only (`AIR_PLANET_GLOBAL_RELIEF=1`, successful packet) uses
`prepare_planet_relief_frame_transaction` before warmup/graph mutation,
`commit_scene_global_relief` for the disabled storage snapshot, and
`publish_staged_relief_at_frame_boundary` at the first `draw_scene && ray_ready`
frame before `ProTracePass::capture_view`. Local terrain still uses `upload_terrain`
on the scene-buffer owner. Dispatch bind groups are rebuilt each view and do not
use relief dispatch-slot bookkeeping.
Bounded opt-in GPU primary depth readback (not ordinary runtime): sibling
`native_earth_overview_relief_readback_gpu` in `orbit_fixed_frame_gpu_tests.rs`
reuses fixed-frame backend/readback helpers with the same stable geodetic north/
equator rays, Planet frame-transaction OFF→ON publish evidence, and metric first-
hit depth versus recorded embedded ETOPO heights (nontrivial Δ, not hash-only).
Primary-only `ProTracePass` (no Reflections/Glass) avoids WorldDryRelief Glass
compile/label limits. Does not change default Planet gameplay.
Sibling opt-in bench `native_earth_overview_relief_bench_gpu`
(`AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH=1`) times the same OFF→ON publication
toggle at fixed `640×400` with existing encoder timestamps; reports med/p95 and
hit identity. Not FPS/admission. Limits in the frame-transaction reference.
Full-scene sibling `native_earth_overview_full_scene_ab_gpu`
(`AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB=1`) reuses the authored Earth fixed-
frame camera/settings/graph with the same Planet transaction OFF→ON seam,
requires ON bind evidence, asserts local DEM precedence on ground Ball primaries
plus high-altitude geodetic overview depth Δ vs ETOPO, and prints FrameProfile
per-stage GPU median totals (not FPS). Default Planet unchanged.
```powershell
$env:AIR_GPU_BACKEND = 'vulkan'   # or dx12
$env:AIR_NATIVE_EARTH_OVERVIEW_RELIEF_GPU = '1'
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::pro_frame::orbit_fixed_frame_gpu_tests::native_earth_overview_relief_readback_gpu -- --ignored --exact --nocapture
$env:AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH = '1'
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::pro_frame::orbit_fixed_frame_gpu_tests::native_earth_overview_relief_bench_gpu -- --ignored --exact --nocapture
$env:AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB = '1'
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::pro_frame::orbit_fixed_frame_gpu_tests::native_earth_overview_full_scene_ab_gpu -- --ignored --exact --nocapture
```
Transfer retains source identity, trusted outer authority and declared bounds;
base-only admission must reject fine/point packets, not silently strip detail.
See [native planet relief frame transaction](references/native-planet-relief-frame-transaction.md).

Bounded native **spawn satellite** vertical slice (2026-11-30, source-only evidence):
`AIR_NATIVE_EARTH_SATELLITE_IMAGERY=1` on **Planet only** admits the permanent
complete z7 2×2 window at 23°N/0°E from
`assets/world/imagery/nasa-blue-marble` (manifest + four SHA JPEGs) when camera
geodetic demand is inside `imageryWindowAt(23, 0, 7)`; outside stays coarse parent
(`terrain_tile = 0`). One off-frame inflight decode, scene-activation stale discard,
frame-boundary upload/mips + `terrain_tile` on reserved 1024² slot (`MipmapPass`
from `ray-warmup`, no render-thread compile at publish; transient GPU failure reopens
demand; optional-only terrain mip miss blocks satellite publish for the session — coarse
parent, no per-frame retry). Shared `containsPoint` geometry with
`engine/world/detail-imagery-plan.mjs`. Rejects manifest tiles with `derivation`,
incomplete quadrants, and non-NASA-blue-marble ids. Not BMNG pyramid streaming.
Implementation: `native/src/world/earth_spawn_imagery.rs`,
`earth_spawn_imagery_residency.rs`, `gfx/earth_spawn_imagery_residency_host.rs`.
Optional Windows demo packaging (`--earth-spawn-imagery`): manifest + four JPEG
pins only, `tools/helpers/earth-spawn-imagery-contract.mjs`. Not Orbit, not
runtime GPU proof. Doc:
[../../docs/native-earth-spawn-imagery-2026-11-30.md](../../docs/native-earth-spawn-imagery-2026-11-30.md).

Native **indexed BMNG** metadata slice (2026-11-30, source-only):
`native/src/world/indexed_bmng_imagery.rs` resolves one **z7** tile from an
explicitly installed `assets/world/imagery/nasa-bmng-august/tiles-lod` root using
the same v3 manifest/level/column/tile metadata rules as
`env/browser/indexed-imagery-pack.mjs` (64 KiB JSON budget, canonical relative
paths, pinned root manifest bytes/SHA on every resolve regardless of install rel).
Single-open bounded reads (`limit + 1`) only:
`manifest.json`, `levels/7.json`, `columns/7/{x}.json`; optional single JPEG load.
`admit_indexed_bmng_z7_window_atlas` reuses one root/level validation per call,
checks only the two window columns + four JPEG members, stitches 1024² CPU RGBA +
`terrain_tile` (shared stitch helper with spawn imagery; no gfx). Window grid plan
matches `indexedBmngZ7WindowPlan` / `imageryWindowAt`. QA: staged 11-file chain +
`AIR_INDEXED_BMNG_QA_FIXTURE` ignored Rust test (west/east windows).
The dateline window wraps source columns 255 -> 0 but keeps its ABI bounds
continuous (178.59375..181.40625 degrees). Polar rows clamp without wrapping.
Rust/JS planner tests cover both date-line signs and the end rows.
Pins via `tools/helpers/indexed-bmng-imagery-contract.mjs` →
`native/tools/export-indexed-bmng-contract.mjs`.

Native indexed BMNG **camera residency** (2026-11-30): `AIR_NATIVE_INDEXED_BMNG_IMAGERY=1`
on Planet admits a camera-snapped z1-z7 2×2 window from installed `tiles-lod` via
`indexed_bmng_window_at`; one off-frame inflight tagged by scene + anchor;
frame-boundary `publish_spawn_imagery_atlas` (spawn ABI, no shader change); two failures
per window suppress re-admission until scene rebind; warmup pending `adopt_warmup(None)` vs
definitive `block_warmup_terrain_mips_unavailable`; `poll_admission` drains off-demand;
separate from fixed spawn
`nasa-blue-marble` (`AIR_NATIVE_EARTH_SATELLITE_IMAGERY` — indexed wins if both set).
`indexed_bmng_imagery_residency.rs`, `gfx/indexed_bmng_imagery_residency_host.rs`.
The bounded failure map preserves the newly recorded window even when its
key sorts before all retained entries. Suppression is local to that window,
not a blanket block on reading the next available region.
Native Planet admission also checks a nadir footprint (camera height, vertical
FOV and internal render height) against an ERP 4096-wide parent reference.
It enters below 80% of a reference texel and leaves at 100%; leaving retires
the atlas at the frame boundary and drains any worker without publishing
its stale result. Within that gate, native selects levels by projected footprint
with 10% hysteresis and retains the current atlas until replacement. Real tile
readback of z7 -> z6 -> z7 passed on RTX 3060 Ti Vulkan and DX12, without an
overview frame. Oblique-ray footprint and interactive descent remain unverified.

**Runtime handoff (2026-12-02, internal, not public manual):** coordinator verified
native indexed BMNG on `D:\AirWorldData` (`tiles-lod` pins: **43 688** JPEGs,
**967 641 715** bytes, manifest SHA
`6c8df0166ea5bebd64af74e35a1b99fec591f4af9ce2b5f81563a8a8eccb07e7`) with opt-in
`AIR_NATIVE_INDEXED_BMNG_IMAGERY=1`, `AIR_NATIVE_BMNG_DATA_ROOT`, descent QA+capture
under `D:\AirBmngSeamQA`. RTX 3060 Ti **Vulkan and DX12** each published z3–z7 on the
moving oblique 35 s descent with `world-dry` and with `world-dry-relief`
(`AIR_PLANET_GLOBAL_RELIEF=1`); stderr + `pairs.jsonl` agree on window keys and CPU
upload-submit (~0.55–0.81 ms). The launch command set the oblique flag.
WorldDryRelief first Vulkan capture: `directPrepare` **16424 ms** vs warm **8 ms**
(same profile, uncontrolled cache). Evidence is residency/publication + capture metadata
only — not worldwide visual parity, not demo-package install proof, not browser streaming.
Receipt: [../../docs/native-indexed-bmng-imagery-2026-11-30.md](../../docs/native-indexed-bmng-imagery-2026-11-30.md),
[../../docs/agent-status.md](../../docs/agent-status.md).

This worktree usually lacks the full pyramid on disk; contract tests use labeled
fixtures. Optional bounded QA install for **two adjacent real z7 windows**
(columns 127–129, rows 47–48, 232 832 B verified chain):
`node tools/prepare-indexed-bmng-qa-fixture.mjs <absolute-destination>` —
explicit destination only; pins via `indexed-bmng-qa-fixture-contract.mjs`.
Doc:
[../../docs/native-indexed-bmng-imagery-2026-11-30.md](../../docs/native-indexed-bmng-imagery-2026-11-30.md).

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

## ETOPO desktop contact streaming anchor

`--earth-site` native walks use streamed local DEM patches (`native/src/scene/earth.rs`)
without retargeting the scene’s stable `render_origin` on each handoff. GPU packets encode
patch origins relative to that anchor; physics contact center moves only after a staged
GPU+Jolt publication succeeds. Global overview relief imagery stays coarse; fine tiles
affect the local heightfield/Jolt lattice only. Public detail: `website/docs/mechanisms.md`.

The contact lattice has 32 cells per side at 32 m spacing (1024 m span).
Allow one background preparation per active stream; scene exit disconnects
the receiver and does not join the worker on the frame thread. Publication
revalidates against the current player rather than the worker's old focus.
