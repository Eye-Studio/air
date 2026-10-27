---
name: air-geospatial
description: "Implement Air world-layer geography, GPS/latitude/longitude, planetary terrain and imagery streaming, permanent geographic assets and celestial reference frames. Use for Earth/Sun/Moon domain data, not generic shading."
---

# Geospatial Skill History (Dated)

Archived chronological skill notes. Pending/completed statements below reflect
their original checkpoints, not current state. Read docs/agent-status.md and
the routed evidence before relying on them. Current entrypoint remains
skills/air-geospatial/SKILL.md.

Distance-query refactor: docs/planet-distance-query-2026-10-27.md. Shared root
solver now has scalar and normal-bearing wrappers; atmosphere/visibility retain
masking and explicit terrain without global normal sampling.4225actualGPU
roots bit-identical/zero misses;1695NodePASS15skip/Naga. No measured FPS gain.
Ordinary dark house is an authored indoor start plus unmatched actor/world
lighting, not proof of displaced terrain. Interior quality remains OPEN.

Current surface candidate: docs/planet-surface-convergence-2026-10-27.md.
Old96-step trace misses35/4225 actual-frame rays; certified enlarged steps
plus192 evaluations give0misses. Normal Earth now enables global/fine by
default in candidate; Lab/lake/orbit/rocket defaults unchanged.1693NodePASS/
15skip/Naga; fresh ordinary image/performance/publication remain pending.
Keep real half-NDC projection distinct from canonical FOV in GPU fixtures.

Two-interest candidate: docs/planet-camera-relief-2026-10-27.md. GPU-only camera
residency protects the actor/Jolt primary rectangle EXACTLY; v2 binding18 has
one appended fine window and a smooth Euclidean moat. Serial cancelled IO,
eight camera tiles, explicit retry, no per-frame packet copies.48actualGPU
sites each overlap/far pass plus1685NodePASS15skip/Naga/build. Ordinary image/
FPS/default activation/orbit/native/poles remain OPEN; do not confuse this
candidate with the user's requested normal whole-planet result.

Current delivery: docs/imagery-distribution-2026-10-27.md.75e6bb67 PUBLIC/
CI40433355654 SUCCESS; exact HTTPS UI/bundles/all7photo indexes/nine samples
checked. It fixes encoded Content-Length vs decoded size, preserving SHA and
budgets (13tests). No visual/FPS/default-terrain/native acceptance implied.
Do not restart terminal9da or successful75e6; actual cache log is inspected.
Ordinary factory uses v3 height LOD; local200km z6/4photos/Jolt/errors[] checked.
Child Docker stage retains base inputs; local hardlinks/prod aliases avoid
duplicating677MB. Actual cache reuse/foregroundFPS/native remain OPEN. Older
candidate paragraphs below are historical; factory=v2 is no longer current.

Candidate multilevel photo residency: docs/planet-imagery-pyramid-2026-10-27.md.
Version3 hierarchical indexes, <=2level/4column caches, linear-light parents:
43688tiles/967641715B COMPLETE/full SHA+base-provenance verified. Actual56GPU
samples across7height-selected levels pass/max.001880,216parent color channels
pass/max12bytes. PID23480 FINISHED; don't restart. Existing factory stays v2;
v3 distribution/ordinary-view/FPS/public/native gates OPEN. Preserve base
stage cache: its bmng-source.mjs is unchanged; new pins are separate module.
Finer-source primary research and actual anonymous10m Sentinel COG probe:
docs/geographic-imagery-sources-2026-10-27.md. Not an integrated global mosaic;
retain masks/projection/provenance and provider licensing/fair-use constraints.

Whole-planet photography preparation: docs/global-bmng-2026-10-27.md.
Eight actual NASA August500m GeoTIFFs/2422801564bytes are permanent locally;
global32768tile/677237400B pack is COMPLETE/full SHA verified. Ordinary web
uses pinned root/column LRU, <=8decoded tiles, no external WMS.32actualGPU
Alps/Himalaya/South/date samples pass; ordinary Himalaya4/4/Jolt/errors[] but
image soft/coarse and automated~1Hz NOT quality/FPS acceptance. Reproducible
npm/Docker prep/public probe implemented; actual CI/public delivery/native/
multi-level imageryLOD still OPEN. Cooker32236 FINISHED: don't restart it.
Preserve ignored permanent raw/cooked assets; never ship partial roots.

Whole-pack distribution: docs/etopo-distribution-2026-10-27.md. Runtime9a7d25e5
PUBLIC VERIFIED: CI40409018859 actually cooked2592/reused0 on Linux, full SHA
gate and public exact manifest/eight samples pass. Ordinary Himalaya52/11 Jolt
anchor6772.3m/errors[]; image obscured/photos0/4, NOT visual/FPS acceptance.
Source/pack pins
are shared in etopo-source.mjs; npm prebuild prepares permanent ignored assets,
Docker's stable terrain stage reuses them across shader/scene changes, release
filter includes exactly2592tiles+manifest. All packaged SHA/localHTTPS probes
pass. CI must prove Linux cook/image delivery; public verification checks the
manifest/eight sites before success card, NOT all2592 over HTTP. Fine default
activation/photography/far-camera/native/FPS remain separate acceptance gates.

Dynamic source publication: docs/planet-relief-publication-2026-10-27.md.
Earth opt-in globalRelief=1&fineRelief=1 now follows PLAYER windows, stages
immutable source/mesh/stream plus separate GPU storage, publishes with Jolt
before physics, and rolls back both generations on failure. Actual3Jolt
boundary swaps at1e12, GPU40sites Alps/date stage/commit/rollback/retire, and
ordinary HUD37/8->38/8 pass. Night image/background1FPS NOT visual/FPS proof.
Far free-camera detail, fine poles, production pack, imagery/native remain OPEN.

Moving fine-source transfer ownership: docs/fine-relief-residency-2026-10-27.md.
Explicit browser loader retains <=8 SHA-verified tiles and one manifest;
adjacent windows fetch only two entering tiles, disposal aborts IO. Eight
actual-asset/CPU tests pass. The later publication checkpoint above connects
this owner; it is still not full multi-view/distance-dependent planetary LOD.
Never update only the mutable global payload or camera GPU window. Keep
actor coverage when free camera and player occupy different planetary cells.

Dark geographic views: docs/hdr-exposure-meter-2026-10-26.md. Old AutoISO used
sun/sky estimates rather than actual surface HDR. Generic frame meter fixes
that diagnosis; don't brighten geographic albedo or invent extra sunlight.
Actual existing47N/10.5E photo is brighter, still visibly limited by500m source.
This does NOT close imagery coverage/quality/global residency/native/FPS gates.

Fine GPU/CPU integration: docs/fine-relief-field-2026-10-26.md. Optional Earth
globalRelief=1&fineRelief=1 uses ONE blended60s/overview radial field for GPU,
initial mesh and regional Jolt source. Binding18 append602square/strict halos,
SHA-pinned four-tile browser loader; actual40site GPU Alps/date controls pass.
Originally fixed window only; the2026-10-27 publication above now follows
player windows. Fine poles/distribution/native/far-camera residency OPEN.
Ordinary image dark/indistinct: NOT quality or FPS acceptance. Never promote a
single cooked demo window as the requested whole-planet result.

Entire-planet60s assets: docs/etopo60s-pack-2026-10-26.md.2592 actual permanent
f32/halo tiles(~946MB), pinned source, all SHA/headers/3M+halo checks and real
Jolt mesh contacts pass. Pure codec/4tile residency + strict Node port; ZERO
native finer-field integration yet; browser opt-in now follows the reference
above. Keep GPU/collision field identical at the next gate; don't make another
floating patch. ERP polar IO
thrashing and asset distribution remain open. Pack is Git-ignored but NOT
disposable: preserve it before managed-worktree archival.

Partial photo residency: docs/partial-imagery-2026-10-26.md. Load permanent
children before remote IO; alpha-covered atlas keeps the real global parent
under missing children, including mip10. Actual GPU2Alps/2parent passes.
Two new permanent Alps photos, TWO STILL MISSING; six total is not global
offline coverage. Explicit bounded curl/64px offline cooking exists; do not
put fragment-fetch storms into the game or claim source500m is finer detail.

Authored starts: docs/geographic-spawn-2026-10-26.md. spawnLat/spawnLon move
the actual Earth scene only with globalRelief=1; geoLat/geoLon are camera-only.
Shared world options copy/normalize coordinates; never reuse the fixed Sahara
DEM at a different location or invent sea-level altitude. Real ETOPO/factory
tests at Alps/Himalaya/poles/date line pass. Alps photo fetch still times out;
blurry overview is not detailed relief/photo acceptance. No native UI parity.

Actual browser integration: `docs/global-terrain-publication-2026-10-26.md`.
Earth globalRelief=1 now authors initial props and streamed local meshes from
the SAME global EGM2008 source as GPU overview; no duplicate source download.
Actual host/Jolt20reanchors6km + contacts pass. Physical interest preserves
source indices; GPU/frame-cost, detailed LOD and native global consumer remain
OPEN. Default remains regional; never call this18km source detailed terrain.

Global cell foundation: `docs/planet-global-cells-2026-10-26.md`.
Body-fixed cube-sphere keys/center anchors, explicit regional-controller mode,
honest EGM2008 provenance and antipodal coverage rejection. All DEM iteration
must be body-relative before world translation; real slopes at 1e12 otherwise
failed convergence. Actual ETOPO remote-site mesh tests pass; ordinary browser
global cell/Jolt publication and detailed LOD are NOT integrated or accepted.

Newest photo-window milestone: `docs/planet-imagery-window-2026-10-26.md`.
Pure2x2/dateline plan -> bounded source cache/composition ->1024sRGB/11mips.
Actual GPU NASA colors/dateline fixture/disable PASS; four permanent spawn
images,500m source, not whole-world offline coverage. Revalidate the manifest
and key permanent image caches by SHA. Geographic QA camera never moves actors;
explicit geoSun authors QA daylight only. Global Jolt/LOD/native consumers OPEN.

NEWEST: `docs/global-relief-runtime-2026-10-26.md`. Actual pinned entire-planet
ETOPO10arcminute overview now has explicit browser GPU capability, shared WGSL
Lipschitz ray surface and native Naga24 active-variant validation. Actual16site
WebGPU readback/reverse-disable PASS (<0.5m numerical delta, NOT source accuracy).
Binding18/16float header/one upload; disabled64B default, no Lab work. Keep OFF
by default until detailed LOD joins, Jolt parity, native runtime consumer and
full-frame cost pass. Near terrain/photos remain incomplete; don't confuse the
18km overview with requested fine surface detail or whole-feature acceptance.

Newest incomplete planetary-surface checkpoint:
`docs/planet-surface-integration-2026-10-26.md`. Pure global source addressing
and bounded browser photo IO/upload exist; this is NOT global terrain. Single
active photo rectangle has a known tile-edge coverage gap (spawn lon0 is an
edge), and source detail is500m, not street-level. Permanent seed pack is partial.
Require neighboring LOD residency, real spherical elevation and shared collision
before declaring the user's whole-planet request complete or publishing it as
such. A ready HUD and passing source tests do not establish visible detail.

Native DEM scene inputs: docs/rocket-controls-dem-2026-10-26.md. Ordinary Earth/
Rocket now use actual shared asset-loader+runtime patch, strict Node filesystem
port/SHA/no fallback, same scene/mission/terrain GPU+Jolt inputs. Height363.82m
matches web; real native1e12 translation contacts/jump/rebase tested. Keep f64
body-relative render origin and local float packet. This is ONE512m local DEM,
not global imagery/LOD/streaming or seam acceptance; never close those gates.

Read `docs/world-geospatial.md` for APIs, provider research, current limits and
future Sun/Moon contracts; follow `docs/engine-layer-contract.md` for dependency
direction. For significant bounded implementation/review, use the economical
delegation workflow in `docs/agent-workflow.md` (one Cursor worker at a time).
The user also permits a dedicated geography subagent for independent datum,
seam, precision, asset-integrity or terrain/collision checks. Keep its task and
write scope disjoint from Cursor/coordinator work; start with one specialist.
Read `skills/air-agent-workflow/SKILL.md` for cost/lifecycle safeguards.

Source: `engine/world.js`, `engine/bodies.js`, `engine/google-provider.js`,
`engine/scene.js`, and native scene exports. Geographic CPU math is shared
source but new native runtime integration is not yet accepted.

- Preserve Air axes: +Y north, +Z Greenwich, +X90E. Explicitly adapt ECEF and
  GeoJSON order. Body center is mandatory; longitude wrap and pole behavior
  have tests. Never silently change existing globe texture alignment.
- Existing planet is spherical. WGS84 is explicit; GPS height/DEM datum need
  reconciliation. GPS missing altitude remains null, not zero. New location
  acquisition needs a host adapter and user-facing consent, not automatic tracking.
- Keep geographic positions body-fixed; spin/orbit transforms are a separate
  f64 frame service. Reserve Earth/Sun/Moon IDs, ephemeris epoch/time scale and
  velocity transforms; no camera-driven orbit or single-planet global singleton.
- Near geometry/physics uses local anchors before f32. Retain the same terrain
  height for rendering, secondary rays, Jolt and water basin composition.
- Keep day/night global images as distant fallback; detail requires bounded LOD
  residency, real elevation geometry and seam/transition handling. A normal map
  or higher zoom number is not actual displaced terrain or higher source resolution.
- Store predownloaded data as persistent `assets/world/terrain/` asset packs,
  with checksums/provenance/licenses. Git-ignore huge binaries, not tooling.
  Global Mercator excludes poles; distinguish coarse global coverage from
  high-detail regional coverage. Do not scrape proprietary Earth caches when
  public data is available. Do not claim unlimited hosted throughput.

Offline preparation: `tools/download-terrain.mjs` bounded/resumable Terrarium
asset downloader; `tests/terrain-download.test.mjs`, `docs/offline-terrain.md`.
Use `tools/download-terrain-region.mjs` for bounded local higher-zoom asset
packs; tests/terrain-region.test.mjs covers date line, resume and error state.
Pixel spacing does not establish source DEM survey resolution or accuracy.
NOAA ETOPO60arcsecond GeoTIFF supplements Mercator polar gaps and bathymetry.
Downloaded data is not yet active terrain geometry; track transfer validation
separately from decode/datum/seam/collision/runtime acceptance.

Local DEM mesh foundation: `engine/terrain/height-grid.js` and
`tools/cook-terrain-patch.mjs`; read `docs/terrain-mesh-foundation.md`.
Use numeric half-pixel Terrarium sampling and height-anchored f64 local patches.
Keep exact regular X/Z and solve curved Y, not radial projection that drifts
the grid underneath collision queries. Binary decode bounds and triangle
queries have tests. Cooked meshes are not yet wired into game or native draws.
`tests/jolt-geographic-terrain.test.mjs` runs actual WASM contacts on this same
mesh, including real permanent DEM when available; compare triangle-normal
distance to sphere radius on slopes, not vertical Y alone. Asset absence is an
explicit skip, not evidence of real-data acceptance.

Runtime consumer: `engine/terrain/runtime-patch.js`,
`docs/terrain-runtime-patch.md`; validates bounded binary/grid topology and
f64 frames, provides exact triangle height/normal and accelerated XZ DDA rays.
The same loaded arrays passed real Jolt WASM component tests. Before scene
activation replace base-sphere support AND covered render/secondary-ray hits;
do not put props on DEM with an invisible sphere or tangent collider beneath.
Runtime tests compare acceleration against independent exhaustive triangles.

Run `node --test tests/geographic-coordinates.test.mjs` for CPU coordinate changes.
For geometry changes also use `air-world-scenes`, `air-physics` and actual GPU
precision/runtime validation. Passing conversion tests is not rendered relief,
native parity or accepted orbital dynamics.
