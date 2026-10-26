# Planet Surface Integration, 2026-10-26

## Scope And Acceptance

The user requires relief and photographic surface detail for the WHOLE planet,
not a floating tangent square or a single spawn-region demonstration. This
checkpoint is an incomplete browser imagery integration, NOT that acceptance.
Do not promote it to production as a finished planetary surface.

Existing Earth runtime terrain is a 512m spawn patch, expanded through a bounded
local tangent lattice backed by nine pinned Terrarium tiles. The rest of the
body remains spherical. `engine/terrain/global-relief.mjs` is not connected to
runtime geometry. Global ETOPO data in the primary checkout is not automatically
available to this worktree, release assets, rendering or physics.

## Current Implementation

- `engine/world/planet-surface-source.mjs`: pure shared EPSG:4326 photo and
  Mercator DEM addressing, wrapped longitude, poles, source metadata and URLs.
- `env/browser/planet-imagery.mjs`: one in-flight request, eight decoded tiles
  maximum, two attempts per key, 2MiB body and chunk budgets, abort/disposal,
  stale-camera suppression, SHA-pinned permanent assets and online fallback.
- `assets/world/imagery/nasa-blue-marble/manifest.json`: PARTIAL pack, one
  verified 6817-byte spawn image, SHA
  `4bcb2f01205bdce10f48dc20f901e32c562aa201436b033433be580665e6bb0e`.
  Other seed requests timed out; no whole-world download claim.
- `rhi/webgpu-textures.js`: photo-only typed upload, 512px sRGB, ten actual
  mip levels; geographic bounds publish after submitted mip work. A per-device,
  per-format pipeline promise avoids recompilation for every new photo tile.
- `shaders/webgpu/ray-scene.js`: photographic color on actual body/terrain hits,
  not the old false-colored normal map. Day/night and detail longitude now use
  Air axes +Z Greenwich, +X90E. South-hemisphere bounds are valid.
- `env/browser/app.js`: only world scenes create the photo streamer; scene
  teardown cancels it. No new photo download blocks first scene presentation.
- `tools/download-planet-imagery.mjs`: two bounded asset-download workers;
  checkpoint each successful tile so later timeouts retain verified data.

NASA Blue Marble Next Generation source resolution is approximately 500m.
Increasing zoom does NOT supply street-level photography. Attribution and
usage references are stored in the manifest/source metadata.

## Verification

- Full Node suite: 1515 PASS, 15 explicit skips, zero failures (1530 total).
- Source/host tests include poles, southern bounds, wrap, URLs, LRU closure,
  cancellation, stale requests, HTTP/MIME/byte failures and permanent SHA.
- `npm run build`: PASS. Native all-target offline check with `native-jolt`:
  PASS, including generated shared WGSL/Naga validation. Not native photo parity.
- Existing local HTTPS QA tab1570324445, ordinary Earth: status reports
  `ready imagery/7/128/47`, real mip upload completes, console errors `[]`.
  Image inspected: initial camera is inside the dark house. This does NOT
  validate outdoor appearance, geographic orientation or seam quality.
- Background tab reported about1fps; not a meaningful foreground FPS acceptance.
  No performance or no-regression claim from that value.
- Logs: `.air-agents/planet-imagery-{tests,build,native,assets}.log`.

## Required Next Work

1. Replace the single active photographic rectangle with neighboring resident
   tiles/parent fallback. Current 2% border blend erases detail near a tile edge;
   spawn longitude0 lies exactly at such an edge. A loaded status alone is NOT
   evidence of usable surface detail there.
2. Activate global elevation as a bounded spherical LOD surface (including
   poles/date line), not a tangent quad and not normal-map coloring. Reuse the
   same world height/triangle contract for visible hits, secondary rays and
   Jolt; transition to detailed resident terrain without an invisible sphere.
3. Reconcile EGM2008 orthometric and GPS ellipsoidal heights explicitly.
4. Share source/residency contracts across browser/native; native photo upload
   and global terrain are still absent.
5. Verify several continents, southern hemisphere, poles, date line and
   near/orbit transitions with images, GPU errors and actual foreground frame
   times. Only then promote a stable release and verify public revision.

Unrelated completed Cursor indirect-filter candidate remains isolated in
`.air-agents/worktrees/indirect-filter-shader-20261026-v1-a434f181`; it is NOT
integrated or accepted. The completed Codex source-addressing worker was reviewed
and closed; do not restart it. Full platform-parity goal remains ACTIVE.
