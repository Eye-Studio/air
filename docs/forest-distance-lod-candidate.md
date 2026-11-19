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
| `engine/render/forest-visible-ranges.mjs` | **NEW** packed static index ranges + conservative frustum select (OFF). |
| `tools/forest-distance-proxy-gpu.mjs` | Isolated Dawn A/B; pass `timestampWrites`; interleaved batched timing + pose silhouettes; `--packed-visible` full-vs-ranges SHA + GPU/host cost. |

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

## Packed visible ranges (NEW physical candidate)

`engine/render/forest-visible-ranges.mjs` — **not** a density-harness retry and
**not** sparse voxel LOD.

- Builds ordered units from authored `indexStart`/`indexCount` (optional grass).
- Bounds: true F32 vertex AABBs (`boundsMode:'authored'`) or conservative
  metadata pad `radius * sqrt(2)` (`'conservative'`).
- Per-view WebGPU clip AABB test (same inequalities as mesh-clusters). Touching
  / uncertain / F32-overflow boxes stay visible. **No view history.**
- Contiguous survivors pack into `{firstIndex,indexCount}` runs; source order
  preserved for depth ties. `maxRanges` default **256**; overflow falls back to
  **one contiguous span** covering every retained unit (may include culled gaps;
  never drops visibles).
- Shadow casters: **out of scope** — callers must keep the full mesh for sun
  shadows. This module does not emit a caster cull list.

`rhi/rigid-pro-pass.mjs` optional `drawRanges` (alias `indexRanges`): same upload
+ **one** render pass/slot; multiple `drawIndexed` with `firstIndex`. Omitted
ranges keep the legacy full `drawIndexed(mesh.count)`. Empty ranges early-return
with no slot. Default host path unchanged.

### Rejected sparse-voxel evidence (known, do not retry unchanged)

From `docs/forest-hierarchical-lod-candidate.md` (main-tree OFF LOD history):

| Candidate | Evidence | Verdict |
| --- | --- | --- |
| Default voxel nadir | Luma SD **0.105** vs baseline **6.656**; near-uniform coverage | **REJECT** appearance |
| Intermediate sparse AABB `709ccb22` | Emitted vertex lower-bound distance **12.728 m** vs certified **1.732 m** | **REJECT** error bound |
| Triangle-SAT `10dbd67f` | CPU fixture OK; nadir luma SD **0.640** vs **6.607**, corr **-0.119** | **REJECT** nadir quality |
| Density / atlas residency notes | Resident atlas triangles ≠ submitted; selector can pick **zero** voxel ranges under coarsened roots | Not a visibility packing substitute |

This packed-ranges candidate submits **authored** triangles only. It does not
reintroduce voxel bricks, density atlases, or projected-size proxy meshes.

## Integration Point (not wired)

Future opt-in call site: after `createForestScene` yields `forest.trees`, before
any draw split — e.g. beside `createForestWorld` / rigid subrange upload via
`buildForestVisibleUnits` + `selectForestVisibleRanges` → `drawRanges`.
Shadow path must keep full caster submission until a separate shadow LOD gate
exists. Do not hang this off grass selection or character ray-lod.

## Tradeoffs

- Metadata AABB ignores lean/crown silhouette detail; conservative pad uses
  `radius * sqrt(2)`.
- Projected **height** (not diagonal) matches character ray-lod; wide canopies
  may under-estimate width.
- Far cell size (`24m`) groups ~a few 6m-spacing trees; too large merges
  different depths, too small reduces batching.
- Distance-LOD contract does not cull; callers must not treat missing proxy
  draws as intentional invisibility.
- Packed ranges cull wholly outside AABBs only; fallback spans can re-include
  culled gaps when `maxRanges` overflows.

## QA harness — interleaved duration + pose quality (actual 2026-11-19)

**Proxy under test:** revision `7f19249d68da08569ffe14d7feaed491f85c0d5a`
(forest distance proxy at `7f19249d6`). Prior single matched draws were both
**65536ns** (one timer quantum); an independent candidate sample quantized to
**0** — harness must **not** assert single samples `>0`.

**Timing protocol (GPU, not FPS):** warm 4 each role; measured balanced
`ABBAAB` × 8 (=24 samples/role); each sample is a **batch of 16** rigid draws
with `clearDepth:true` so repeats are not depth-rejected; timestampWrites
begin@first / end@last of the batch; resolve offset 0 / 256B; serialized fence +
`MAP_READ`. Quantum **65536ns**; zero bins retained in histograms.

**Command:**

```text
node tools/forest-distance-proxy-gpu.mjs <abs-out> C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/dawn-node-062/node_modules/webgpu/index.js
node tools/forest-distance-proxy-gpu.mjs <abs-out> <abs-dawn-webgpu-index.js> --packed-visible
```

**Evidence archive:**
`.air-agents/forest-proxy-duration-quality-20261119/` (`report.json`,
`gpu-report.json`, `timing-series.json`, per-pose `*-canonical/candidate.png`
+ color/hit bins + timestamp bins).

| Check | Result |
| --- | --- |
| Source / CPU assemble | PASS — `7f19249d6…`; 1088 trees; control 69632 tri; spawn-wide candidate 31440 (near 9984 / middle 21168 / farHull 288) |
| Dawn ESM load | PASS — absolute `dawn-node-062/.../webgpu/index.js` |
| GPU backend | PASS — D3D12 driver `32.0.16.2114` (non-fallback) |
| Validation / cleanup | PASS — empty uncaptured errors; popErrorScope null; fence + destroy |
| Timestamp method | PASS — batched `timestampWrites` begin/end + resolve 0 / 256B |
| Interleaved batch times | canonical n=24 median **327680ns** (bins 5q×19, 6q×5); candidate n=24 median **327680ns** (bins 4q×6, 5q×18); zeros **0/0** retained; p95 393216 / 327680; **not FPS**; `performanceAccepted=false` |
| Pose silhouettes (color+hit) | spawn-wide preserve **99.81%** / falseFill **2366** / lost **406**; near-trunk **99.88%** / **5830** / **260**; mid-aisle **99.99%** / **13812** / **25**; SHA differ as expected; **not** image-acceptance |

Group-hull **falseFill** (candidate hit ∩ canonical miss) grows from aisle/far
views; foreground silhouette preservation stays ≥99.8% of canonical hits across
named poses. Quality/performance/ordinary/native/MetalFX/FPS flags remain
**false**.

## Packed-visible full vs ranges cost (actual 2026-11-19)

**Under test:** revision `3ec0f3120ce3c0bf0c5566261c71f8d99d565146` (packed visible
forest ranges). QA-only; **not** a new geometry experiment. No production /
deploy change.

**Protocol:** same `--packed-visible` path; require exact color+hit SHA equality
full draw vs same-upload `drawRanges`; warm 4 each role; measured ABBAAB×8
(=24 samples/role) of **16** clearDepth rigid batches; `timestampWrites`
begin@first/end@last; resolve 0/256B; zero bins retained. Host CPU:
`performance.now()` around `selectForestVisibleRanges` + `rigid.encode` only
(encoder finish, **no** submit/fence); 8 warm + 48 samples. Ordinary timing
pose = `spawn-wide`. Optional `dense-cells` stress pose records work counts
only (no second GPU timer series).

**Exact command:**

```text
node tools/forest-distance-proxy-gpu.mjs C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/forest-distance-stage/.air-agents/worktrees/forest-packed-ranges-cpu-gpu-cost-20261119-ec463381/.air-agents/forest-packed-visible-cost-20261119 C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/dawn-node-062/node_modules/webgpu/index.js --packed-visible
```

**Evidence archive:** `.air-agents/forest-packed-visible-cost-20261119/`
(`report.json`, `gpu-report.json`, `timing-series.json`, per-pose
`*-full/ranges/compact-color/hit.bin`, timestamp bins).

| Check | Result |
| --- | --- |
| Source / CPU units | PASS — `3ec0f3120…`; 1088 trees/units; full **69632** indexed tri / 1 draw |
| Dawn ESM / backend | PASS — absolute `dawn-node-062/.../webgpu/index.js`; D3D12 `32.0.16.2114` |
| Exact image equality | PASS — plumbing full-span + spawn-wide / near-trunk / mid-aisle / dense-cells: full color+hit SHA == ranges; ranges == compacted selected |
| Ordinary work (spawn-wide) | full 1 draw / 69632 tri; ranges **16** draws / **13568** tri (212 units, fallback false) |
| GPU batch timestamps | full n=24 median **327680ns** p95 **393216** (bins 5q×21, 6q×3); ranges n=24 median **327680ns** p95 **327680** (bins 4q×7, 5q×17); zeros **0/0**; quantum 65536ns |
| Host CPU (isolated) | select med **3.030ms** p95 **4.257ms**; encodeFull med **0.0995ms** p95 **0.136ms**; encodeRanges med **0.0557ms** p95 **0.0954ms** |
| dense-cells stress | 24 ranges / 295 units / 18880 tri; fullEqualRanges true; **no** separate GPU timer series |
| Acceptance flags | `performanceAccepted=false`; `qualityAccepted=false`; not FPS / ordinary / native / MetalFX |

Median GPU batch times sit on the same quantum; observed bins/work/host encode
are recorded facts only — **no performance claim** beyond this fixture scope.

## Checks

```text
node --test tests/forest-visible-ranges.test.mjs
node --test tests/forest-distance-lod.test.mjs
node tools/forest-distance-proxy-gpu.mjs <abs-out> <abs-dawn-webgpu-index.js> --packed-visible
```

Unresolved runtime gates: image acceptance (host/default), isolated draw-time
acceptance, shadow LOD, frame admission / host wiring, native/Vulkan/MetalFX
parity, FPS. Packed-visible Dawn color+hit SHA equality + cost archive are
fixture evidence only; `performanceAccepted` remains false.
