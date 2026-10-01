---
name: air-geospatial
description: "Implement Air world-layer geography, GPS/latitude/longitude, planetary terrain and imagery streaming, permanent geographic assets and celestial reference frames. Use for Earth/Sun/Moon domain data, not generic shading."
---

# Air Geospatial World

Read `docs/world-geospatial.md` for APIs, provider research, current limits and
future Sun/Moon contracts; follow `docs/engine-layer-contract.md` for dependency
direction. For significant bounded implementation/review, use the economical
delegation workflow in `docs/agent-workflow.md` (one Cursor worker at a time).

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
NOAA ETOPO60arcsecond GeoTIFF supplements Mercator polar gaps and bathymetry.
Downloaded data is not yet active terrain geometry; track transfer validation
separately from decode/datum/seam/collision/runtime acceptance.

Run `node --test tests/geographic-coordinates.test.mjs` for CPU coordinate changes.
For geometry changes also use `air-world-scenes`, `air-physics` and actual GPU
precision/runtime validation. Passing conversion tests is not rendered relief,
native parity or accepted orbital dynamics.
