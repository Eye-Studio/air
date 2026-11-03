---
name: air-geospatial
description: "Implement Air world-layer geography, GPS/latitude/longitude, planetary terrain and imagery streaming, permanent geographic assets and celestial reference frames. Use for Earth/Sun/Moon domain data, not generic shading."
---

# Air Geospatial World

Primary point candidate is a ray-query accelerator, NOT distant geometry LOD.
See docs/point-seed-preparation-fallback-2026-11-03.md for current error handling,
independent port audit and remaining f32 first-crossing/quality limits. The old
.77m raster-seed error is not the live writer's measured error. Keep sampled,
continuous-model and all-pixel/f32 claims separate; no default/main promotion yet.

Moving-view budget: docs/point-view-moving-budget-2026-11-03.md. Only explicit
terminal-fallback proof skips subdivision; mixed bundles still split. Private
live RHI uses16leaves/<=21inspections and preserves canonical UNKNOWN fallback.
Actual browser50m move/cache + v3->v4 fallback retain source coherence; metrics
count current-source index builds, not lifetime totals. CPU Node profiles are
not GPU/FPS. Live RHI is implemented; older unreferenced statements below are
superseded by this receipt and point-seed-live-integration-2026-11-03.md.

Reusable source+AA owner: docs/point-view-owner-aa-2026-11-03.md. One copied
height/index/template per generation, cheap bounded view models, exactf32
source/frame/ray guards and retirement; five-phase envelope, NOTforcedAAoff.
Actual2202460GPUdirections/0violations, omitted551600unmatched rejects. JS
preparation/native shared-core and realRHIconsumer remain OPEN; do not build
an independent Rust policy or repeat unchanged ownership/AA diagnostic gates.

Whole-view continuous prefix: docs/point-view-qualification-2026-11-03.md.
Immutable bilinear cell height/partial block index; interval ray-bundle API;
actual23/0 AA0 view4leaves cover440492pixels. GPUdirection allpixel/omitted gates
complete, not GPUfield rounding/admission. Source-height shells+stable smallroot
avoid radius+height precision loss, observed1.4mm on256rays. BEFOREruntime:
per-generation index owner, AA phases, publication+local/mask/wholeframe gates.

Depth attribution: docs/primary-point-root-2026-11-03.md. Actual23/0 v3 data,
256continuous pure-point prefix checks + actual GPU ray/field/root replay point
to meshseedapproximation (.770m), canonicalmax.055m. Four-step shared local
secant candidate observed1.5mm, not integrated. Fixed+/-4m diagnostic bracket
is NOT a global/view/error envelope; first-crossing/source guards remain open.

Actual game GPU source: docs/primary-source-capture-2026-11-03.md. Archived
AIRPRI01 next-submitted23/0 uniform/terrain/relief bytes, source SHA and logical
v3 extent. Binding capacity includes an8.8MiB unused tail, NOT another layer.
Use actual packet for field/root analysis; GBuffer source-pair and global root
acceptance remain open. Signed-zero metadata must not silently change f32 bits.

Game numeric witnesses: docs/primary-hit-grid-2026-11-03.md. Captured game23/0
is NOT authored Everest fixture packet32168675. 4km seed/canonical distance
delta max.771729m;500m local-terrain grid exact, no full-frame/root certificate.
Metric ray-depth and projected positional LOD bounds are not interchangeable;
capture exact source payload/field before attributing differences to precision.

Cube interpolation LOD2026-11-03: docs/cube-interpolation-lod-2026-11-03.md.
Explicit interpolationError bounds affine geographic residual plus cube-chart
Hessian/normal curvature/covariance, not slope as height error. All microquads/
source knots covered; unwrapped longitude required; unsupported charts keep old
bounds. Actual static Earth installed357chunks/GPU draws, not image/FPS/motion
acceptance. Defaultfalse, budgets unchanged; next batch bodySplit draws/view.

Actual complete field gate: docs/planet-sector-field-gpu-2026-11-01.md. Current
whole field module (incl NEW helpers/types/constants) replaces historical source,
not only matching functions.3475actualGPU roots retained/11pointblend cases, but
overallFAIL27geographic residuals/max1.452m at frozen max(.15,root*3e-6) gate.
Body-fixed bank is NOTcamera-relative RHI admission or FPS. Historical3523height
probe sampled parent/fine, NOTfull point blend; don't overstate that evidence.

Curved search source owner: docs/planet-sector-source-2026-11-01.md. Full-node
blocked min/max index (not corners), ERP pole/seam and fine602 halo, all active
point nodes conservatively unioned until local projection support is certified.
v1/v3/v4 parent1 only; unsupported remains canonical. Shared CPU complete cover
and stackless hierarchy are search candidates, not terrain hits/normal authority.
Historical GPU height witnesses pass, but gpuAdmitted:false: do not infer fresh
dispatch, f32 correspondence, RHI installation or performance acceptance.

Point coverage: docs/point-relief-coverage-2026-11-01.md. Only fixed-provider
authenticated404 means source-coverage, not generic502, zero sea level or absent
host. Worker/store preserve typed distinction; shared loader retains exact
parent and bounded per-region negative cache without disabling other regions.
Required migration still rejects; abort before cache/publication and explicit
retry preserve live field. Actual provider/worker/HTTP/loader passes; not GPU/FPS.

Live accepted-source mesh candidate: docs/planet-mesh-live-source-2026-11-01.md.
Canonical v1-v4 field snapshot/restore preserves f64 point origins, seams/poles,
fine blends and actor/camera moat; use existing constructors, not GPU-f32 inverse
coordinates/new sampler. On-demand snapshots, <64MiB/depth16/node128 budget;
source/LOD worker cache avoids repeated source copies. Accepted surface is read
AFTER publication. Near mesh LOD uses camera clearance, not moving aim-hit.
Actual Earth reached active source1/cook2; fullHDR/sourceerror/FPS/native OPEN.

Whole-cover TLAS/BLAS candidate: docs/planet-mesh-scene-2026-11-01.md.
Static BLAS packets stay perchunk under existing budgets; camera-relative TLAS
reads private roots/anchors, not vertices each frame. Actual102rays pass after
entry-rebased FMA fixed large-origin barycentrics; ro-offset rounding/FMA on
other adapters remain unverified. No source-error/physics/default/FPS admission.
Generic chunk scene does not itself certify whole-globe coverage: caller must
supply the complete same-generation cover. Preserve canonical fallback.

Complete globe mesh topology: docs/planet-mesh-cover-2026-11-01.md. Six-root
dyadic cover,2:1 edge balance across face joins, stitched fans without skirts,
one radial generation and pre-sampling payload budget. Canonical body high/low
vertices avoid cross-anchor split drift. Actual267chunk GPU raster coverage
passes, exact orbit ray-depth gate FAILS (633m;8bit raster model explains most).
Do not promote raster depth as exact root or waive20m. Near21microm; source
approximation, async ownership, physics/native/frame performance remain open.

GPU triangle query component: docs/planet-mesh-ray-2026-11-01.md. Same shared
packet plus canonical projected traversal returns nearest triangle attributes.
Actual source-aligned terrain132rays pass CPU all-triangle reference; max
distance difference.0006555m. Not canonical field/global cover or a game FPS
fix. Preserve unqualified whole-prefix fallback before any scene integration.

Shared ray geometry candidate: docs/shared-terrain-bvh-2026-11-01.md.
planet-mesh-ray-packet.mjs reuses engine/geometry/triangle-bvh.mjs, not a
terrain-specific copy of the character builder. Keep f64 anchors outside local
f32 packets. A source mesh BVH is not a canonical field first-hit certificate
or complete globe coverage; no ordinary renderer/default is changed here.

Actual secondary-ray successor: docs/captured-point-root-2026-11-01.md.
3418 captured Expand origins/directions, not authored Everest cameras;34exact
canonical function bodies. Stored-frame3405continuous candidates/13fallback;
realGPU signs/misses0, CPU/GPU refinement max7.13mm, legacy-to-zero gap4.767m
at grazing. Not whole-body masking/normal/image/FPS/native admission. Preserve
canonical fallback and tolerance-vs-geometric-zero distinction. No unchanged
3418-ray repeat; next guarded secondary geometry coverage +whole-frame gate.
Ideal spherical-prefix diagnostics are conditional groundwork, not GPU proof.

Stored-frame first-root diagnostic: docs/point-root-qualification-2026-11-01.md.
point-frame-segment +point-root-qualification bound whole-prefix coordinates/
signed derivatives over pure point cells (outward algebra, heuristic libm).
Actual canonical GPU89rays: brackets/misses0, CPU/GPU refined distance within
1.42/2.51mm; old tolerance return5.39/9.14cm earlier than refined zero. Not
continuous GPU-f32 certification or primary/FPS admission. Do not insert CPU
cell scans per render pixel or repeat unchanged89ray gate. Next real guarded
primary/HDR/whole-frame quality+cost, with v4/grazing/boundary fallback.

Async adaptive geometry ownership: docs/planet-mesh-worker-2026-11-01.md.
Shared planet-mesh-residency keeps one running/one latest pending source snapshot,
exact byte+domain identities, stale rejection/explicitretry. request() copies/scans
up to8MiB: demand changes ONLY, never frame polling. Browser worker port is lazy
and drains aborted work; real Chrome worker produced exact near/far measured
mesh bytes with obsolete generation rejected/errors0. Not ordinary primary/FPS
or native scheduling. Need conservative first-hit coverage before game admission.

Adaptive source-aligned geometry: docs/source-aligned-mesh-2026-11-01.md.
Shared pure PixelIsPoint cooker uses source-fragment extrema, spherical
curvature/twist bounds and conforming endpoint-owned fans; f64anchor-before-f32.
Actual authentic Everest near/far GPU radial gates PASS(.000583/.022672m),
P95 raster .365/.508ms; NOT gameFPS/globalcoverage or ordinary admission.
Only pure point weight=1, never blend/composed masks. Shared buffers reject;
work/packing budgets fail closed. Cook313ms must be asynchronous before host
integration. Next: generation/residency/projectedcoverage + real primary/HDR/
whole-frame acceptance, not another unchanged standalone gate.

Shared SpecularExpand relief bounds: docs/relief-directional-runtime-2026-10-30.md.
Actual same-view C/R/C saves15..17% whole GPU with exact629000pixel displayROI.
One captured workload is not all-view/cross-adapter/native parity. Keep original
scalar fallbacks, field/root/ABI and explicit OFF capability unchanged.
Published runtime3ff2ca6d/deploy41116845589 verified via HTTPS and public menu;
clean ordinary-bundle fixed Earth GPU47.55ms vs57.34ms reference. This remains
one RTX3060Ti view, not public-scene/Mac/native FPS acceptance.


Physical WorldCover bands: docs/worldcover-physical-rgb-2026-10-30.md.
Delivered runtime receipt: docs/worldcover-rgb-release-bc7877c9-2026-10-30.md.
Actual public Git manifest/all14PNG hashes and v3 endpoint verified; local GPU
albedo corrected. Final world appearance/native/FPS remain separate open gates.
Use actual asynchronous TIFF GDAL metadata: B04/red, B03/green, B02/blue,
B08/infrared, NOT collection wavelength-list ordering. Conversion changes
require new immutable recipes, asset/provider namespaces and pinned pack hashes;
never overwrite old prepared imagery or drop reusable verified raw COG ranges.
GPU material readback distinguishes wrong cooked color from geometry/lighting.
Pack/data tests are not ordinary visual or frame-time acceptance.

Foreground photo admission: docs/planet-foreground-imagery-2026-10-29.md.
Use canonical world.surfaceViewDetailInterest, not centre-only range/all-ray-hit
admission:15 real rays,20km and4x-nearest foreground window, non-degenerate area.
Pass its actual nearest hit AND bounds to imagery planning; keeping the old
centre height would still reject foreground. No fabricated footprint, unchanged
physics/camera-relief, <=8 layers/coverage/cook limits.67 focused tests pass;
ordinary/public image and performance acceptance remain separate.

Read `docs/agent-status.md` for current runtime/release state; dated evidence
below is not a permanent pending-work list. Keep detailed chronology out of
this entrypoint. Historical notes: `docs/geospatial-skill-history-2026-10-27.md`.

## Invariants

- Longitude seam portability: `docs/planet-longitude-seam-2026-10-28.md`.
  Use nonnegative remainder operands in shared globalReliefWrapX, including
  ix=-1 and minimumi32; don't negate minimumi32 or change geographic sampling.
  Actual native Vulkan returned1695instead2159 before the fix. Fixed Vulkan/
  DX12 production primary and browser GPU gates pass; exact public delivery,
  native ordinary integration, whole-planet coverage and FPS stay separate.

- Shared acquisition/residency boundary:
  `docs/planet-relief-host-ports-2026-10-28.md`. Actual implementations live in
  engine/terrain/{planet-relief-stream,fine-relief-loader,point-relief-loader}.mjs.
  Browser files are compatibility/adapter facades, not a second implementation.
  Inject createTerrainStream in engine callers; only the browser wrapper chooses
  EngineBrowserTerrainStream. Keep import-time IO/browser globals absent and
  stage the transitive QA import closure. This is NOT a Rust executable bridge
  or completed native data-owner integration; don't substitute fixed snapshots.

- Current public delivery/image evidence:
  `docs/planet-public-8d41296d-2026-10-28.md`. Exact release and ordinary
  actor-Moscow/camera-Himalayas photograph installation execute on airengine.tech:
  FOV55 six layers, FOV120 four layers after a real demand change. This is not
  global fine coverage,16/9 public validation, FPS or native parity. The SAME
  public compiler subsequently reached full-ready; final capture/error log saved.
  Do not rerun that point as a substitute for broader coverage/startup work.

- Step-domain successor: `docs/planet-step-domains-2026-10-28.md`.
  At fixed256cap, use parent/point-only bounds only for certified balls wholly
  outside point support or inside weight=1; keep the full bound in blend bands.
  Clear inherited bounds on dual-point composition. Actual composed4/3 AND16/9
  source/CPU AND ordinary1280x720/FOV120 eight-photo installation now pass.
  Nonconstant/polar/submeter fixtures and independent geometry review pass;
  Public ordinary4/3 photograph installation now executes in the reference above;
  full-ready FPS/final-quality/native gates remain separate and OPEN.

- Wide-view demand successor: `docs/planet-local-query-field-2026-10-28.md`.
  Budget-only256 FAILED ordinary protected actor+camera composition. Reproduce
  BOTH actual fields, not just camera. Select camera trace bounds only when the
  entire ray ball is certified disjoint from actor fine/blend/point/moat support;
  otherwise retain published bounds. Clear selectors inherited through new point
  layers. Full-field CPU/test AND ordinary local FOV120 four-photo installation
  pass. Selector-only16/9 exhaustion was fixed by the step-domain successor above;
  do not treat that historical failure as a current blocker or accept budget-only
  increases. Final quality/FPS remain separate. Host restores the installed
  atlas status after detail cancellation without refetch/upload; idle must not
  leave a permanent misleading loading label.

- Passive photo-phase diagnosis: `docs/planet-photo-phases-2026-10-28.md`.
  Public322f1835 reached full renderer readiness but photo publication remained
  loading. Distinguish parent IO, PNG fetch/read/hash/decode, CPU composition and
  GPU upload through framePerf HUD; source labels/ready bytes are not installed
  imagery. Stats must not start IO/timers or change provider failure ownership.
  Instrumentation is not an accepted loading fix or native/FPS evidence.

- Photo hierarchy public322f1835:
  `docs/planet-photo-release-322f1835-2026-10-28.md`. Exact CI/public HTTPS/data
  receipts pass; all four preparation stages actually CACHED, build208s.
  Public ordinary image/quality/FPS/native remain separate. Preserve successful
  jobs and do not conflate data caching with renderer shader compilation.

- Public terrain checkpoint d26731c4:
  `docs/planet-terrain-release-d26731c4-2026-10-28.md`. Exact CI/public HTTPS/data
  receipts pass; newer source changes are NOT in that release. BMNG preparation
  and pyramid took2713.5/2347.2s; verify Docker cache reuse before claiming fast
  releases. Do not restart successful jobs or repeat Telegram/source-cook tests.

- Global photographic parents: `docs/planet-photo-parents-2026-10-28.md`.
  Dynamic coarse WorldCover fills fine nodata within the SAME eight-layer atlas.
  Preserve fine-first acquisition/coarse-to-fine composition, genuine source
  coverage and layer-membership cache identity. Actual six-photo GPU recovery
  and CPU gap-fill pass; ordinary six-layer installation executes. Public/native,
  final quality/coverage and FPS remain separate.

- Photo composition scheduling: `docs/planet-compositor-task-2026-10-28.md`.
  Keep16-row cancellable batches, but use the host task scheduler rather than
 64nested timers per atlas. GPU colors/task count and ordinary Himalayas four
  photo layers pass; final quality/cold recovery/public/FPS remain separate.

- Native consumer gap: `docs/native-planet-data-gap-2026-10-28.md`. Normal
  native Earth still uses a fixed Terrarium patch, Orbit no terrain, production
  bindings stop at17 and photo atlas is a placeholder. Shared WGSL/export tests
  are not native planetary integration. Use one actor/view data owner and the
  shared packet/provider contracts; do not replace streaming with a static map.

- Shared progressive photographic acquisition:
  `docs/planet-progressive-source-2026-10-28.md`. Global AND regional providers
  publish verified tiles before a slow neighbor, retain bounded partial data
  and reuse it on explicit retry. Preserve coarse-to-fine ordering/source roots.
  On moving windows publish retained tiles before new edge IO, independently of
  plan order; return geographic order and isolate corrupt retained neighbors.
  GPU/compositor publication errors must not latch a source failure; distinguish
  external camera cancellation from the internal work deadline. One atlas owner,
 16bitmaps/64metadata/64failed windows per provider, no per-frame recook loop.

- Terrain-aware view demand and photo mip selection:
  `docs/planet-terrain-footprint-2026-10-28.md`. Use the published field snapshot,
  not a loaded candidate or reference-datum altitude. Bounded f64 center/corner
  queries, exact-ray caching and half-NDC pixel angles; no quantized movement.
  GPU photo footprint comes from actual ray distance. Ready global photos
  publish before cold regional preparation. Keep CPU cost, actual GPU sampling,
  ordinary image and native/public/FPS gates separate.
  Pure-world module refactors must also update isolated Docker data-stage COPY
  inputs: `tests/geographic-docker-inputs.test.mjs` checks all four closures and
  reproduces the missing planetary-grid CI fault. Local web build is not Docker.

- Ordinary planetary regional-photo selection/composition:
  `docs/planet-regional-runtime-2026-10-28.md`. Coordinates and requested ground
  footprint select real sources; one atlas/material, eight layers, shared16
  bitmaps. Preserve source-root identity, actual installed attribution, nodata
  fallback and cancellation. Actual source/compositor/GPU material gate passes;
  ordinary quality, reference-sphere LOD, native/public/FPS remain separate.

- Fine photographic provider ingress and transport limits:
  `docs/planet-regional-provider-2026-10-28.md`. Swiss source/backend contracts
  are NOT ordinary browser integration or global submeter coverage. COG block
  mode is opt-in8KiB for Swiss; preserve identity/budgets and reject queued
  reads after failure. Small STAC pages must finish bounded pagination, not
  publish a partial catalog. Actual fine cook/local HTTPS now PASS:
  `docs/planet-fine-photo-2026-10-28.md`. Fresh Node preparation connections avoid
  the paced pooled-socket failure; accept actual clamped RGB8 and isolate shared
  job domains independently of public imagery keys. Browser selection/material
  integration now has the separate successor reference above; native/public
  and ordinary quality remain OPEN. Never claim fine detail from source labels.

- Planetary stream recovery and truthful installed-point status:
  `docs/planet-relief-recovery-2026-10-28.md`. Camera ownership must not depend
  on regional actor chunks; retry reconstructs missing owners without replacing
  live owners or Rocket contact frames. Resident demand keys are NOT proof of
  active camera point data. Protected fallback-actor overlap remains OPEN.

- Explicit resident-data recovery: `docs/planet-data-retry-2026-10-27.md`.
  Reset BOTH imagery failed-window admission and service404 breaker, preserve
  valid bitmaps/accepted atlas, refuse pending/disposed retries. A full fallback
  atlas still needs explicit same-key refresh after provider recovery. Outdoor
  retry UI includes Orbit; this is not initial-fatal-boot reconstruction.

- Scene ownership: `docs/planet-scene-ownership-2026-10-27.md`. Earth/Rocket/Orbit
  default to planetary relief. Rocket's initial contact/pad frame stays fixed;
  sphere/box migration must NOT move it. Orbit camera explicitly has no ground
  primary to protect; Earth/Rocket retain exact primary/Jolt support. Lake
  basin composition/native binding18/ordinary new image acceptance remain OPEN.

- Late first actor GLO30 now requires a full surface/world transaction:
  `docs/planet-live-relief-migration-2026-10-27.md`. Stage4m mesh, sphere/prop
  poses and new Jolt on copies; GPU/physics/host publish together, rollback
  solver BEFORE poses. Preserve f64 clearance/velocity and shared house anchors.
  Actual translated Jolt/rollback passes; ~300ms one-time cost is NOT accepted
  smoothness. Ordinary/native/public and broader attachment policies are OPEN.

- Initial ETOPO fallback must not permanently suppress remote camera point IO.
  See `docs/planet-fallback-camera-2026-10-27.md`: explicit scene policy, v3 over
  composed parent, complete actor-rectangle disjointness (date seam/edges), exact
  primary restore. Camera-only overlap remains guarded until actor migration. Explicit
  retry must reset source circuit breakers as well as residency failed keys.

- World domain follows `docs/engine-layer-contract.md`; game consumes world,
  world supplies shared simulation/render inputs. Keep host IO in adapters.
- Air axes: +Y north, +Z Greenwich, +X90E. Adapt ECEF/GeoJSON explicitly;
  preserve existing day/night texture alignment, longitude wrap and pole rules.
- Planet is spherical, not implicitly WGS84. Declare height datum (ETOPO uses
  EGM2008); missing GPS altitude is null, not zero. Do not acquire user location
  without the host permission/consent path.
- Keep body-fixed positions separate from f64 spin/orbit frames. Preserve body
  IDs, epoch/time-scale and velocity transforms for future Earth/Sun/Moon work.
- Subtract f64 body/local anchors BEFORE f32 conversion. Renderer, secondary
  rays, props, Jolt and water basins must use the SAME effective height field.
  Replace covered base-sphere support; never add another floating terrain plane.
- Actor/collision detail and far free-camera detail are separate interests.
  Preserve actor coverage exactly; publish CPU/mesh/Jolt/GPU generations with
  cancellation, bounded residency and rollback, not a mutable GPU-only swap.
- Global day/night imagery is a distant parent. Detailed photos require real
  source resolution, bounded residency, mip/LOD/seam handling and provenance;
  changing zoom or adding normal maps does not create finer terrain/data.
- A nonempty prepared catalog is not complete view coverage. Compare required
  tile keys before skipping on-demand acquisition; mixed source roots retain
  coarse-to-fine order and the shared residency budget. See global-demand ref.
- Failed metadata may reconcile a subsequently verified immutable asset through
  the imagery-only read port; this must not restart cooking or consume admission.
  Keep ready metadata, actual PNG integrity and ordinary image gates separate.
- Predownloaded sources/cooked packs are permanent `assets/world/` data, NOT
  disposable caches. Preserve ignored binaries before worktree archival. Track
  SHA, source license and attribution; no proprietary Earth-cache scraping when
  public sources suffice. Mercator does not cover poles.

## Implementation Routes

| Change | Read First |
| --- | --- |
| Coordinates, GPS, providers, celestial APIs | `docs/world-geospatial.md` |
| Global radial field/default Earth/ray convergence | `docs/planet-surface-convergence-2026-10-27.md` |
| Whole-view point rays, bounded local derivatives and directional-rate contract | `docs/planet-wide-rays-2026-10-27.md` |
| Independent actor/camera field/residency | `docs/planet-camera-relief-2026-10-27.md` |
| View-directed terrain/photo interest, oblique slant-range LOD | `docs/planet-view-interest-2026-10-27.md` |
| Shared scalar/full intersection | `docs/planet-distance-query-2026-10-27.md` |
| DEM mesh/triangle queries/Jolt coupling | `docs/terrain-runtime-patch.md`, `docs/planet-relief-publication-2026-10-27.md` |
| ETOPO permanent source/production distribution | `docs/etopo60s-pack-2026-10-26.md`, `docs/etopo-distribution-2026-10-27.md` |
| NASA photos/LOD/distribution | `docs/global-bmng-2026-10-27.md`, `docs/planet-imagery-pyramid-2026-10-27.md`, `docs/imagery-distribution-2026-10-27.md` |
| Finer imagery research (not yet integrated) | `docs/geographic-imagery-sources-2026-10-27.md` |
| Actual10m WorldCover source/range assets/cooking | `docs/worldcover-detail-source-2026-10-27.md` |
| Slow COG bodies, bounded256KiB persistence/legacy reuse and actual cook | `docs/cog-small-range-2026-10-27.md` |
| Real photo atlas/GPU sampling isolation and source resolution vs terrain clearance | `docs/planet-detail-sampling-2026-10-27.md` |
| Actual regional submeter source discovery, Swiss CRS/licence/COG gates (not integrated) | `docs/swissimage-provider-discovery-2026-10-27.md` |
| Same-material10m detail/NASA-parent runtime candidate | `docs/planet-detail-runtime-2026-10-27.md` |
| Coherent annual parents/real nodata fallback/footprint candidate | `docs/planet-annual-pyramid-2026-10-27.md` |
| Catalog-independent geographic demand/Node cooker/browser protocol | `docs/planet-global-demand-2026-10-27.md` |
| Source-independent planetary photo grid/provenance and bounded429 admission recovery | `docs/planet-photo-grid-2026-10-27.md` |
| Permanent-volume/rate admission and complete immutable publication | `docs/planet-data-admission-2026-10-27.md` |
| Data service image/proxy/owned volume and HTTPS release gates | `docs/world-data-deployment-2026-10-27.md` |
| Incremental release scope and Windows metadata replacement | `docs/planet-release-audit-2026-10-27.md` |
| Historical GLO-30 source discovery (point raster/non-square) | `docs/copernicus-dem-discovery-2026-10-27.md` |
| Point-grid contract/bounded native windows and integration gates | `docs/copernicus-window-2026-10-27.md` |
| Shared point-field descriptor/local angular precision and actual GPU kernel evidence | `docs/point-height-field-2026-10-27.md` |
| v3 shared radial field, origin-only RHI updates and real ray acceptance | `docs/point-relief-integration-2026-10-27.md` |
| Global GLO-30 demand, cross-degree cooking, actor/Jolt activation and release gate | `docs/planet-point-demand-2026-10-27.md` |
| Independent point camera interest, protected actor support, screen demand and v4 | `docs/planet-point-camera-2026-10-27.md` |

## Verification And Limits

Use relevant `air-physics`, `air-light-transport` and `air-render-validation`
skills, plus `air-agent-workflow` for bounded delegation. Main entrypoints are
`engine/world.js`, `engine/bodies.js`, `engine/scene.js`, `engine/terrain/`,
`env/browser/global-relief.mjs`, `shaders/webgpu/global-relief.js` and native
scene consumers. CPU geography alone does not prove native runtime parity.

Run coordinate tests for frame changes; terrain changes also require real
asset/datum/seam checks, Jolt contacts, actual GPU precision/ray tests, and
ordinary image/console/performance evidence. Missing assets are explicit skips.
Build, ready HUD, downloaded files and narrow GPU samples are separate gates.

Global parent is NASA500m / ETOPO60arcseconds, NOT city/street detail. The
prepared ESA annual-v2 pyramid now executes in ordinary Earth (14tiles/two
regions). The former left hard boundary is absent in the checked view, but
nodata/softness still FAIL quality. Quarter-tile window centering now preserves
LOD11/fine12 in the executed old/new planner regression with unchanged budgets;
runtime acceptance is separate. See annual reference. Global on-demand detailed
coverage, not more hardcoded regions, remains required. This is not global10m
coverage or native acceptance.
Fine poles, screen-footprint/oblique LOD, finer imagery, full native consumption,
ordinary quality and foreground FPS remain open. The authored indoor Earth
start has mismatched actor/world lighting; do not fix it by altering terrain
albedo or inventing solar illumination. Never claim whole-planet completion
from one patch, one scene, one tested camera or one platform.
