# Authored Terrain Runtime

CPU consumer API for a **caller-supplied** local-meter regular triangle
heightfield. Same query/ray/transform runtime as cooked DEM load; not a
renderer, Jolt wiring, MetalFX, or fabricated Terrarium/GPS product.

## Sources

| Path | Role |
| --- | --- |
| `engine/terrain/runtime-patch.js` | `EngineTerrainRuntimePatch.createAuthored` + shared `load` runtime |
| `engine/water/basin.js` | Example authored mesh producer (no normals); planet basin wiring is separate |
| Cooked path | Unchanged `load(manifest, binary)` with strict Terrarium/Mercator validation |

## API

```js
EngineTerrainRuntimePatch.createAuthored({
  body,      // sphere center/radius (finite f64)
  anchor,    // lat[-90,90], lon (normalized), height — poles allowed
  frame,     // RH orthonormal ENU (east×north=up, east×up=south)
  grid: { halfExtent, spacing, cells },
  mesh: { positions /*Float64Array*/, indices /*Uint32Array*/, bounds, normals? },
}, opts?)
```

Returns the same shape as `load`: `queryLocal` / `queryWorld` / `intersectRay` /
`localToWorld` / `worldToLocal` / `transform` / `mesh` (positions, normals,
indices, bounds). Interpolation and XZ DDA are factored once in
`buildRuntimePatch`; authored does not duplicate them.

`verticalDatum` is honest authored provenance only:
`{ input: 'authored-local-meters', application: 'authored-local-heightfield' }`.
Never Terrarium orthometric or GPS ellipsoidal claims. No artificial cooked
binary/manifest is synthesized.

## Method

- Validate body/frame/grid limits identical to cooked (`halfExtent≤4096`,
  `cells≤512`, regular X/Z, exact upward cell winding `[a,c,b,b,c,d]`, bounds).
- Authored anchor allows polar latitudes; longitude is wrapped to [-180,180).
  Cooked `load` still rejects Web Mercator polar extrapolation.
- Mesh arrays are **copied**; external mutation cannot stale GPU/Jolt consumers.
- Missing normals → area-weighted finite vertex normals from triangles.
- `opts` reserved; unused today (no height-grid decode on this path).

## Tests

```bash
node --test tests/authored-terrain-runtime.test.mjs tests/terrain-runtime-patch.test.mjs
```

Basin mesh queries/rays, below-sphere lake bed, f64 origin `1e12`, polar lon
normalize, malformed geometry/frame, immutable source copies, and unchanged
strict cooked Mercator rejection.

## Limits (open)

- Local CPU only. No scene/planet masking, water render, or MeshShape install.
- Coordinator may consume this signature from `engine/water/planet-basin.js`
  separately; that adapter is out of this patch's file scope.
- Not rendered-water or browser/native DEM residency acceptance.
