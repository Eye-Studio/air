# Terrain Mesh Foundation

Shared CPU foundation for decoding permanent Terrarium DEM tiles into a local
geographic mesh. This is **not** rendered terrain, browser/native parity,
Jolt integration, MetalFX, or a claim that zoom-6 source spacing equals the
local mesh spacing.

## Modules

| Path | Role |
| --- | --- |
| `engine/terrain/height-grid.js` | Classic IIFE `EngineTerrainHeightGrid`: Terrarium decode, Mercator bilinear sample, curved local patch |
| `tools/cook-terrain-patch.mjs` | Node CLI: lazy-read persistent tiles → atomic mesh + manifest (import does not cook) |

## Decode And Sampling

- Tile size **256×256**, numeric RGB/RGBA8 only (no gamma / colour transforms).
- Height metres: `(R*256 + G + B/256) - 32768`.
- Bilinear sample uses **half-pixel** centers. Longitude tile X wraps; latitude
  outside Web Mercator **±85.05112878°** throws (no silent polar extrapolation).
- Missing height samples **throw**; they never invent `0`.

## Local Patch Mesh

- Axes: **x=east, y=up, z=south** (right-handed).
- Anchor via `EngineWorld.geographicFrame` / `latLonToWorld` (f64). Body stays
  **sphere**; this foundation refuses `geodeticModel: 'wgs84'` mutation.
- Anchor height is the sampled DEM height, not zero. X/Z remain exactly on
  the regular grid; solve Y iteratively against the DEM on the sphere using
  the cancellation-resistant sag `h-anchorH-q/(r+sqrt(r*r-q))`.
  Radially projecting a flat grid would move X/Z and break height queries.
- Positions `Float64Array` xyz, normals `Float32Array`, indices `Uint32Array`.
- Budget: half-extent ≤ **4096 m**, cells ≤ **512**, e.g. halfExtent 256 /
  spacing 8. Planet curvature retained in local coords.
- Triangle split and height query match so render/collision can share one mesh
  (`sampleHeight` / `sampleMeshHeight`). Shape matches
  `engine/physics/water-terrain.js` positions/indices expectations; that factory
  is not modified here.

## Vertical Datum

Terrarium input is **orthometric / mixed open DEM**, not GPS ellipsoid height.
On the current spherical planet, heights are applied as a labelled
**authored radial offset** policy. Do not pretend DEM ≡ GPS ellipsoidal height.

## Binary Layout (little-endian)

Concatenated blob documented in the JSON manifest:

1. `float64` positions (`vertexCount * 3`)
2. `float32` normals (`vertexCount * 3`)
3. `uint32` indices (`triangleCount * 3`)

Avoid planet-sized f32 vertices; keep local-meter patches.
The decoder respects typed-array offsets and rejects unbounded/truncated or
noncontiguous layouts before allocation. This is not full hostile-asset validation.

## Cook CLI

```bash
node tools/cook-terrain-patch.mjs --lat 23 --lon 0 --zoom 6 \
  --half-extent 256 --spacing 8 \
  --source-dir assets/world/terrain \
  --out assets/world/terrain/patches
```

- Default source: `assets/world/terrain` (persistent Terrarium pack).
- Default out: `assets/world/terrain/patches`.
- Neighbor tiles loaded lazily for edge / date-line bilinear samples.
- Reuses `validatePngTile` from `tools/download-terrain.mjs`; decodes PNG
  filters **0..4** with Node zlib. Atomic `*.tmp` rename writes.
- Manifest records frame, body, bounds, per-source-tile SHA-256, datum, algorithm.

## Tests

```bash
node --test tests/terrain-height-grid.test.mjs tests/terrain-cook.test.mjs
```

Synthetic heights, invalid/missing inputs, date-line wrap, curvature/winding,
translated/1AU local agreement, triangle/mesh sample checks, PNG filters,
temp-dir CLI cooking. Optional real **23N 0E** z6 cook when tiles exist.

## Limits (open gates)

- z6 equatorial source spacing ≈ **2446 m/px** — local 8 m mesh is not survey detail.
- No game/render/physics wiring in this milestone.
- No browser or native terrain draw claim; original platform-parity gates remain.

## Reviewed Evidence, 2026-10-02

Cursor implemented the foundation; coordinator fixed grid/query agreement,
high-altitude anchors and binary subview bounds. All 16 mesh/cooker tests pass,
including high terrain, independent triangle interpolation and real z6 data.
The regional downloader has 8 passing tests after independent geo-agent review
of provenance, resume failures and byte budgets; the specialist was closed.

Actual z14 cook at 23N/0E: 4225 vertices, 8192 triangles, four source tiles.
Anchor height 340.99330677096214 m; local Y spans approximately -5.759 to
10.209 m. Stored in `assets/world/terrain/patches/earth-spawn-z14.*`.
Mesh SHA256: `0d9db5094acaae52702243d3c9ca0179c486e703ddab7255ed99a56784bd0431`.
These are offline geometry results, not GPU or gameplay acceptance.
Full working-tree `npm test`: 215 passed, zero failures/skips. Regional pack
resume and the z14 cook were rerun successfully after review.

`node --test tests/jolt-geographic-terrain.test.mjs` now executes actual Jolt
WASM against three points on a curved high-altitude synthetic DEM at a 1AU
translated body, and three points on the actual downloaded Earth-spawn z14 DEM.
Contact is checked against the selected triangle's normal plane, not merely
vertical height plus radius. Observed gaps were -0.20 to -0.63 mm, within the
8 mm test budget; both tests ran without skips in this workspace.
The real-data case explicitly skips when the permanent ignored assets are
absent. This proves the component mesh/collider contract, not scene integration,
native Jolt or browser rendering. Construction temporaries are checked and
bodies/terrain/world released after the probe.
