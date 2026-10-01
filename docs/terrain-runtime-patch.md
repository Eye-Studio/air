# Terrain Runtime Patch (CPU)

Shared in-process consumer of a **cooked** local DEM patch. Not streaming,
not a renderer, not Jolt wiring, not MetalFX, not an Earth singleton.

## Sources

| Path | Role |
| --- | --- |
| `engine/terrain/runtime-patch.js` | Classic IIFE `EngineTerrainRuntimePatch` |
| `engine/terrain/height-grid.js` | `decodeMeshBinary` only (layout bounds) |
| Cooked pair | JSON manifest + little-endian mesh blob from `docs/terrain-mesh-foundation.md` |

## Method

`load(manifest, binary)` validates version `1`, axes `east/up/south`, sphere body,
Terrarium orthometric → authored radial-offset datum, finite f64 frame origin,
orthonormal right-handed ENU (`east×north=up`, `east×up=south=-north`), grid
`2*halfExtent/spacing=cells≤512`, vertex/triangle counts, and numeric
positions/normals/indices (regular X/Z, no NaN, \|xyz\|≤4096 m, index range).
Cell indices must match the cooker's exact upward winding and diagonal. A
valid index range alone cannot guarantee agreement of grid and mesh queries.

API is local-metre data: `localToWorld` / `worldToLocal` subtract origin in f64
then rotate. `queryLocal(x,z)` uses the cooker triangle split (`fu+fv≤1` →
00-10-01) for height and a unit face normal; **outside → `null`**, never `0`.
`queryWorld` projects to local x,z and returns world point+normal. `mesh` is
the decoded arrays unchanged; `transform` is east/up/`-north` for later
render/Jolt. `intersectRay(origin, unitDir, tMin, tMax)` converts by subtracting
the anchor, clips a padded AABB, and **XZ grid-walks cells** (two triangles
each) — Möller–Trumbore on the mesh, not the body sphere. Nearest finite `t`
is metric distance for a unit direction.

## Tests

```bash
node --test tests/terrain-runtime-patch.test.mjs
```

Synthetic slope/curvature, barycentric triangle consistency, edge/diagonal
hit/miss/up/down rays, translated vs 1 AU origins, NaN / out-of-range /
huge-grid / reversed-frame rejection.
Coordinator added topology rejection and 250 deterministic rays compared to
an independent exhaustive plane/barycentric triangle reference on corrugated
terrain. All seven runtime tests pass. Real downloaded z14 assets were cooked,
loaded through this consumer, ray-queried, and passed to actual Jolt WASM using
`tests/jolt-geographic-terrain.test.mjs`; both physics tests executed locally.

Cursor terrain-runtime-patch-20261002-a8de36db completed exit0/no violations
in297.775seconds. Reviewed and integrated; savings/token use are unmeasured.

## Limits (open)

- Local CPU only. No fetch, residency, game scene or GPU draw; Jolt MeshShape
  is verified only in component probes, not installed in the running game.
- Raster/ray/native consumers must still be wired separately.
- Zoom source spacing is still not survey resolution (`docs/terrain-mesh-foundation.md`).

## Integration Gates

`engine/scene.js` currently places props/player on the base sphere;
`engine/physics/jolt-body.js` emits planet-tangent ground and additionally calls
`correctPlanetPenetration`. Both must use terrain ownership when a patch is
resident, including below-base-sphere valleys and authored lake beds. The JS
fallback and player support queries also still use base-sphere helpers.

`shaders/webgpu/ray-scene.js` currently supplies the primary body hit through
`intersectGravityBody`; direct calls also exist in shadow, glass/reflection,
sky/atmosphere and cloud chunks. Near displaced terrain must replace covered
base-sphere hits consistently, while preserving distant globe fallback.
Do not install an invisible terrain collider before shared GPU intersection
and browser/native resource adapters exist. Check shared edges, residency
transitions, secondary-ray shadows/reflections and runtime frame time together.
