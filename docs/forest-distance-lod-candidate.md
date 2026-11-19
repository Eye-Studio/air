# Forest Distance LOD Candidate (Projected Size / Hysteresis)

## Status

Isolated milestone: CPU selection + drawable proxy mesh assembly + QA-only Dawn
rigid A/B harness. **Not** host-default, frame-admission, shadow LOD, native, or
FPS acceptance. Far-hull is a conservative AABB triangle box (not a voxel grid).

## Inspected Paths

| Path | Actual behavior |
| --- | --- |
| `engine/game/forest-scene.mjs` | ~1088 trees merged into **one** static indexed mesh; per-tree metadata `east/north/height/radius/groundHeight/indexStart/indexCount/parts`. Not GPU instancing. |
| `env/browser/forest-world.mjs` + `engine/render/static-world-layer.mjs` | Uploads ground + full forest mesh; per-view transform history only. No tree LOD split. |
| `engine/render/forest-sun-shadow-focus.mjs` / static sun shadows | Focuses receiver window; still submits **all** original indexed casters. |
| `engine/render/forest-grass-instances.mjs` | Grass tile distance/rank LOD only; not tree/city mesh LOD. |
| `engine/character/ray-lod.js` | Character projected-size triangle budget; not forest units. |
| `engine/render/forest-distance-lod.mjs` | Projected-height bands + hysteresis; far cell labels only. |
| `engine/render/forest-distance-proxy-mesh.mjs` | QA/drawable near/middle/far-hull assembly (committed proxies). |
| `tools/forest-distance-proxy-gpu.mjs` | Isolated Dawn A/B; pass `timestampWrites` (not `writeTimestamp`). |

## Contract

`engine/render/forest-distance-lod.mjs`

- Builds mesh-local AABBs from authored tree metadata (east/up/south frame:
  `z = -north`).
- Projected height (px) = `(heightM / distM) / (2 tan(fovY/2)) * renderHeight`.
- Bands: `near-mesh`, `proxy`, `far-group` with enter/exit hysteresis.
- Far units group into `cellMeters` cells as `impostor` or `voxel` slots
  (slots are labels only; GPU far path here draws AABB hulls).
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

## QA harness repair (Dawn timestamps) — actual run 2026-11-19

**Cause of prior harness failure:** local Dawn 0.62 `webgpu` ESM loads, but
`encoder.writeTimestamp` throws unsupported. Repair is test-local only:
wrap `beginRenderPass` and inject `timestampWrites` on label
`rigid-pro-surface` around the actual rigid draw; resolve query set at **fixed
offset 0** into a **256-byte** `QUERY_RESOLVE` buffer; serialize fence +
`MAP_READ` per measured draw. Fail closed without `timestamp-query`, fallback
adapter, or validation/uncaptured errors.

**Command (this worktree):**

```text
node tools/forest-distance-proxy-gpu.mjs <abs-out> C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/dawn-node-062/node_modules/webgpu/index.js
```

**Evidence archive:**
`.air-agents/forest-proxy-dawn-ts-ab-20261119/` (`report.json`, `gpu-report.json`,
`canonical.png` / `candidate.png`, `*-timestamps.bin`, color/hit bins).

| Check | Result |
| --- | --- |
| Source / CPU assemble | PASS — revision `42aa21fd956aeff58318efd58d8cf22fb55ff400`; 1088 trees; control 69632 tri; spawn-wide candidate 31440 tri (near 9984 / middle 21168 / farHull 288) |
| Dawn ESM load | PASS — absolute `dawn-node-062/.../webgpu/index.js` |
| GPU backend | PASS — D3D12 driver `32.0.16.2114` (non-fallback) |
| Validation / cleanup | PASS — empty uncaptured errors; popErrorScope null; fence + destroy |
| Timestamp method | PASS — `beginRenderPass.timestampWrites` + resolve offset 0 / 256B buffer |
| Rigid draw times (ns) | canonical **65536**; candidate **65536** (u64 GPU timestamps; not FPS) |
| Imagery silhouette | non-vacuous PASS — canonical hits **213632**; candidate hits **215592**; hit/color SHA differ (expected LOD mesh change); **not** image-acceptance |

`qualityAccepted` / `performanceAccepted` / `ordinaryAccepted` / `nativeAccepted` /
`metalFxClaimed` / `fpsClaimed` all remain **false**.

## Checks

```text
node --test tests/forest-distance-lod.test.mjs
node tools/forest-distance-proxy-gpu.mjs <abs-out> <abs-dawn-webgpu-index.js>
```

Unresolved runtime gates: image acceptance, isolated draw-time acceptance,
shadow LOD, frame admission / host wiring, native/Vulkan/MetalFX parity, FPS.
