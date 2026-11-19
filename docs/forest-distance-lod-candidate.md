# Forest Distance LOD Candidate (Projected Size / Hysteresis)

## Status

Isolated first milestone only. CPU selection contract + regression tests.
Proxies/voxels/impostors do **not** draw. No frame-admission or host-default
change. CPU tests do **not** prove FPS or GPU cost.

## Inspected Paths

| Path | Actual behavior |
| --- | --- |
| `engine/game/forest-scene.mjs` | ~1088 trees merged into **one** static indexed mesh; per-tree metadata `east/north/height/radius/groundHeight/indexStart/indexCount/parts`. Not GPU instancing. |
| `env/browser/forest-world.mjs` + `engine/render/static-world-layer.mjs` | Uploads ground + full forest mesh; per-view transform history only. No tree LOD split. |
| `engine/render/forest-sun-shadow-focus.mjs` / static sun shadows | Focuses receiver window; still submits **all** original indexed casters. |
| `engine/render/forest-grass-instances.mjs` | Grass tile distance/rank LOD only; not tree/city mesh LOD. |
| `engine/character/ray-lod.js` | Character projected-size triangle budget; not forest units. |

No existing selectable contract already covers near-mesh / proxy / far-group for
forest trees, so this module is new rather than a duplicate.

## Contract

`engine/render/forest-distance-lod.mjs`

- Builds mesh-local AABBs from authored tree metadata (east/up/south frame:
  `z = -north`).
- Projected height (px) = `(heightM / distM) / (2 tan(fovY/2)) * renderHeight`.
- Bands: `near-mesh`, `proxy`, `far-group` with enter/exit hysteresis.
- Far units group into `cellMeters` cells as `impostor` or `voxel` slots
  (slots are labels only; no GPU representation yet).
- Selector state is **per `viewId`**. Stereo/Compare cannot inherit another
  camera’s bands or far-cell kinds. Explicit `previous` must match `viewId`.
- Near/proxy units are never absorbed into far groups (near coverage preserved
  in the classification sense).

Candidate policy constants live on `FOREST_DISTANCE_LOD_POLICY`. They are not
render defaults and are not consulted by presenters/RHI today.

## Integration Point (not wired)

Future opt-in call site: after `createForestScene` yields `forest.trees`, before
any draw split — e.g. beside `createForestWorld` / a future rigid subrange
uploader. Shadow path must keep full caster submission until a separate shadow
LOD gate exists. Do not hang this off grass selection or character ray-lod.

## Tradeoffs

- Metadata AABB ignores lean/crown silhouette detail; conservative pad uses
  `radius * sqrt(2)`.
- Projected **height** (not diagonal) matches character ray-lod; wide canopies
  may under-estimate width.
- Far cell size (`24m`) groups ~a few 6m-spacing trees; too large merges
  different depths, too small reduces batching.
- Contract does not cull; callers must not treat missing proxy draws as
  intentional invisibility.

## Next measurable GPU A/B

1. Keep current full-mesh rigid pass as control at fixed forest camera(s),
   1280×720, warm GPU, timestamps around the rigid forest draw only.
2. Experiment: draw **near** index ranges only (from this selector) vs full
   mesh; record pass µs, console/GPU errors, and near-field color/depth diff.
3. Do not claim whole-frame FPS; measure the isolated rigid (and later proxy)
   passes. Native/Vulkan/MetalFX remain unproven by this milestone.

## Checks

```text
node --test tests/forest-distance-lod.test.mjs
```

Unresolved runtime gates: actual proxy/voxel/impostor draw paths, shadow LOD,
frame admission wiring, image acceptance, native parity, FPS.
