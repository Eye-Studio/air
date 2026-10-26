# Shared Fine Planetary Elevation Field

This is an integration checkpoint, NOT completion of whole-planet detailed
terrain/photos. All original goal gates remain active. The previous turn only
restated scope (no progress); this turn changes the actual browser source and
shared GPU field and executes GPU/Jolt acceptance below.

## Implementation And Invariants

- `engine/terrain/fine-relief.mjs`: deterministic body-fixed 2x2 ETOPO60s
  residency, 602x602 f32 samples including outer halos. Four source tiles are
  strictly decoded/addressed; shared two-pixel halos must agree. No extra plane
  or surface object is added. Longitude wraps across the date line.
- The continuous radial field blends fine heights into the real global10min
  parent over 0.5degree at its geographic boundary. CPU mesh generation and
  WGSL use that SAME field, not fine collision over a coarse visible planet.
  Radius and EGM2008 datum are explicit. Window placement is fixed at scene
  creation, not quantized to camera origin/rebasing.
- Existing binding18/header16 remains. Zero slot9 retains overview behavior.
  Fine slots9..15: offset after parent,602,startTileX,startTileY,0.5,10800,0.
  Additional payload is exactly602*602*4=1449616B. RHI preallocates that bounded
  extra capacity only for the global-relief capability. No new GPU pass/binding.
- Shell min/max include BOTH sources; Lipschitz bound includes fine gradients
  and the smooth blend gradient. Normal differences use the fine grid inside
  the window. Trace iteration bound remains96; exhaustion remains a miss.
- `env/browser/fine-relief.mjs`: SHA-pinned complete manifest, four sequential
  exact-size/SHA tile reads, chunk limits, cancellation and30s deadline. It
  never downloads the whole946MB pack at startup. Missing data fails explicit
  fine mode rather than silently pretending it loaded.
- Ordinary Earth `env/browser/app.js` passes the composed source into initial
  mesh creation and existing regional stream; uploads that source's packet.
  `fineRelief=1` requires the existing `globalRelief=1` Earth route to consume
  it. Default behavior is unchanged, and unsupported scenes do not gain fine
  collision/render parity implicitly.

## Reproduction And Evidence

Local HTTPS ordinary scene:
`/ground/?scene=earth&globalRelief=1&fineRelief=1&spawnLat=46.5&spawnLon=9.5&geoLat=46.5&geoLon=9.5&geoHeight=12000&geoSun=1`.
The normal release build still excludes the ignored fine pack. For local QA,
the exact manifest and requested tiles were copied as generated artifacts into
the EXISTING dist/server; no second server, native restart or security change.

- `node --test tests/fine-relief.test.mjs`:5PASS. Core matches independently
  decoded tiles within1e-7m; boundaries, geographic wrapping, gradient bound,
  owned packets, bad halos/addresses, real SHA loader, actual RHI rejection
  before writes and return-to-overview covered.
- `tests/etopo-mesh-source.test.mjs`: raw AND shared-blended source modes pass
  real Jolt support at Alps/Himalaya/north/south/date line,120ticks/site,
  normal contact gap<8mm with body translation1e12. Polar blended mode honestly
  uses the global parent, not fine polar data.
- Actual WebGPU `tests/global-relief-gpu.html?fine=alps` and `?fine=date`:
  40sites EACH, actual fine/coarse sample readback, intersection normals/rays,
  fine-to-parent and global-disable reverse controls. Raw UI results under
  `docs/evidence/fine-relief-2026-10-26/`. Max sampled CPU/GPU difference:
  Alps0.026275m,date0.013917m. These are numerical agreement, NOT DEM accuracy.
  Source trace bound L2.141103/2.010827. No uncaptured GPU errors.
- Ordinary Earth reaches actual Jolt geographic collider, waits0,
  EGM2008 anchor2391.4m (overview was2065.1m), fine GPU/source status active.
  `earth-alps.png` is dark/indistinct, NOT accepted geographic image quality.
  NASA child coverage remains2/4 with timed-out missing children. No new
  console error; FBX unsupported SpecularFactor/weight warnings remain.
- Full `npm test`:1597PASS15skip1612total. Build PASS. Shared active variants
  assemble; native offline all-targets/native-jolt check + Naga PASS10.57s.
  Native window was preserved; native fine runtime consumer is NOT implemented.

## Remaining Requirements

1. Dynamic camera/player interest-driven fine residency with atomic GPU and
   collider publication, not just a fixed start window. Full source pack exists
   for2592tiles; four resident tiles are a budget, not the final world extent.
2. Fine polar topology (currently abs(startLatitude)>=84.5 uses true overview).
3. Permanent whole-pack distribution outside Git and production packaging;
   do not substitute one pre-cooked demonstration window for the planet.
4. Complete geographic imagery coverage/LOD, image quality and clear visible
   terrain at varying altitude. Current dark image is a FAILED quality gate.
5. Controlled foreground A/B GPU/frame timings, horizon rays/trace exhaustion,
   large-origin render joins, dynamic seam traversal, native source/upload.
   Background1FPS and a ready HUD do not establish performance/visual success.

Cursor review job fine-relief-host-review-20261026-v1-086ec757 completed84.8s,
no edits. Correct host/filter findings independently checked; its missing-assets
observation applies to the isolated snapshot, not the coordinator's real pack.
Its proposed single pre-cooked release window is NOT adopted as final scope.
No production deployment for this incomplete opt-in asset path. Stable source
checkpoint may be pushed to the release branch only; public8b426f92 unchanged.
