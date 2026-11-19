# Forest Distance LOD Candidate (Projected Size / Hysteresis)

## Status

Isolated milestone: CPU selection + drawable proxy mesh assembly + QA-only Dawn
rigid A/B harness + **default-off** ordinary browser color `drawRanges` wiring
+ opt-in native visibility companion bake/decode + **QA-only** native hierarchy
color `drawRanges` (offscreen forest rigid + **real Pro-frame forest color**
behind `AIR_FOREST_HIERARCHY_RANGES_QA=1`; full shadows retained) + matched
full-Pro fog+visibility A/B in `native_forest_capture_gpu` with **QA phase
stamps** (primary/direct/glass_intervening/specular/glossy_indirect_intervening/
atmosphere_base/rigid_character/fog/output; `direct_specular_combined` rollup;
source ready; coordinator GPU gate open). `b3acfe10b` showed index cull is
image-exact but not a whole-frame median win. `1b4617852` combined
`direct_specular` ~1.87 ms body / ~6 ms tails is the lighting-split baseline.
**Not** host-default, shadow LOD, MetalFX, or FPS acceptance. Far-hull is a
conservative AABB triangle box (not a voxel grid).

## Inspected Paths

| Path | Actual behavior |
| --- | --- |
| `engine/game/forest-scene.mjs` | ~1088 trees merged into **one** static indexed mesh; per-tree metadata `east/north/height/radius/groundHeight/indexStart/indexCount/parts`. Not GPU instancing. |
| `env/browser/forest-world.mjs` + `engine/render/static-world-layer.mjs` | Uploads ground + full forest mesh; per-view transform history. Opt-in QA (`forestHierarchyRanges=1` / inject / `__AIR_FOREST_HIERARCHY_RANGES_QA__`) bakes hierarchy once and attaches forest color `drawRanges`; ground/full-mesh shadows unchanged. |
| `engine/render/forest-sun-shadow-focus.mjs` / static sun shadows | Focuses receiver window; still submits **all** original indexed casters. |
| `engine/render/forest-grass-instances.mjs` | Grass tile distance/rank LOD only; not tree/city mesh LOD. |
| `engine/character/ray-lod.js` | Character projected-size triangle budget; not forest units. |
| `engine/render/forest-distance-lod.mjs` | Projected-height bands + hysteresis; far cell labels only. |
| `engine/render/forest-distance-proxy-mesh.mjs` | QA/drawable near/middle/far-hull assembly (committed proxies). |
| `engine/render/forest-visible-ranges.mjs` | Packed static index ranges + flat frustum oracle + **precomputed unit-AABB hierarchy** select (OFF). |
| `tools/forest-distance-proxy-gpu.mjs` | Isolated Dawn A/B; pass `timestampWrites`; interleaved batched timing + pose silhouettes; `--packed-visible` full-vs-ranges SHA + flat/hierarchy host CPU. |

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

### Precomputed frustum hierarchy (same authored bounds)

- `buildForestVisibleHierarchy(units)` — **once per units revision**: binary BVH
  over the **same** unit AABBs (authored mesh measure or conservative metadata).
  Not a drawable proxy / second mesh. Parent bounds are exact child unions.
- `selectForestVisibleRangesHierarchical` — stack traverse; skip wholly-outside
  nodes; re-test leaf unit bounds with the same clip predicate; mark then emit
  in **ascending source index order**; identical `maxRanges` fallback.
- Flat `selectForestVisibleRanges` remains the **oracle**. Hierarchy must match
  flat ranges (or a conservative covering superset via `forestVisibleRangesCover`).
- Allocation-light select: reuse `createForestVisibilityScratch` marks+stack.
- **Bake cost / limits:** bake is one-shot CPU (sort partitions + node arrays);
  rebuild when trees/indices/bounds change. Node budget
  `hierarchyMaxNodes=4096`; default `maxLeafUnits=8`. Bake is **not** a per-frame
  cost and is not GPU/native/MetalFX evidence. Hierarchy does not cull shadows.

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

## Integration Point (QA browser color, default-off)

Wired only behind explicit QA (never host-default):

1. `forestHierarchyRangesQaEnabled` in `env/browser/forest-world.mjs` —
   URL `?forestHierarchyRanges=1`, `createForestWorld({forestHierarchyRangesQa:true})`,
   or `globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__ === true`.
2. On world create: `buildForestVisibleUnits` (trees + authored grassRange) →
   `buildForestVisibleHierarchy` **once** + scratch. Same uploaded forest mesh.
3. `createStaticWorldLayer({forestVisible})` selects per view with current
   vp/model (motion/stereo history unchanged in frame words); attaches
   `drawRanges` only on the forest mesh draw. Empty ranges skip color encode.
4. `presenter` forwards the draw list; `rhi/webgpu.js` `drawRigidSurfaces`
   passes `drawRanges` into rigid Pro color encode (one pass/slot). Shadows
   still `prepareStaticSunShadows([ground,mesh])` full casters — no caster
   filter. Other scenes omit `drawRanges` and keep legacy full draws.

### Matched ordinary-browser A/B (when verified access available)

Do **not** start/change user tabs or servers from this worktree if access is
unverified. Manual steps when an existing forest WebGPU tab is already owned:

1. Baseline OFF: `?scene=forest` (no `forestHierarchyRanges`) — full forest
   color drawIndexed; note console/GPU errors and optional framePerf.
2. ON: same origin + `forestHierarchyRanges=1` (or inject QA true before
   `createWorld`) — same mesh upload; color uses hierarchy ranges; shadows
   unchanged.
3. Compare console errors only; treat FPS/framePerf as separate from
   automated correctness tests below. No deploy / native parity claim.

Automated correctness (this worktree): flag off/full default, flag on encode
packet carries `drawRanges`, empty skip, overflow fallback span, shadow source
unchanged. Not image/FPS acceptance.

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
- Hierarchy bake memory scales with unit count / nodes; deep equal-key clumps
  still split but can skew trees. Hot-path frustum temps are module-local
  (single-threaded JS assume). Target host hierarchy select median **<0.3 ms**
  on the 1088-tree fixture is a QA measurement goal, not FPS acceptance.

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

## Hierarchy select vs flat oracle (actual 2026-11-19)

**Under test:** worktree HEAD `d5bc7fcf9a845741f4bfd77e0baf2fc22c4e0c02` + local
hierarchy edits (not committed). QA-only; host/shadow defaults untouched.

**Protocol:** bake hierarchy once from authored unit AABBs; per pose assert flat
ranges == hierarchy; GPU full vs hierarchy `drawRanges` color+hit SHA; host
flat vs hierarchy warm med/p95 at `spawn-wide` (target hierarchy median
**<0.3 ms**); `dense-cells` host+work; distinct synthetic **32×32** grid CPU
stress. Dawn ESM
`C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/dawn-node-062/node_modules/webgpu/index.js`.

**Evidence archive:**
`.air-agents/forest-hierarchy-packed-visible-20261119/` (`report.json`,
`gpu-report.json`, `timing-series.json`, pose bins).

| Check | Result |
| --- | --- |
| Unit tests | PASS — `tests/forest-visible-ranges.test.mjs` **12**/12 |
| Bake (1088) | once; bakeMs **~2.13**; nodes **383** / leaves **192** / maxLeaf **8** |
| Flat == hierarchy | PASS — all poses; ascending order + fallback preserved |
| spawn-wide work | 16 ranges / 212 units / 13568 tri; visitedNodes **137** / testedUnits **268** |
| Host CPU spawn-wide | flat med **2.872 ms** p95 **3.330**; hierarchy med **0.206 ms** p95 **0.243** (**<0.3 ms**) |
| GPU batch timestamps | full/ranges med **327680 ns**; zeros **0/0**; not FPS |
| Color+hit equality | PASS — plumbing + spawn-wide / near-trunk / mid-aisle / dense-cells |
| dense-cells | 24 ranges / 295 units / 18880 tri; hierarchy host med **0.244 ms**; flatEqual |
| dense-grid CPU (32×32) | 1024 units; flat med **2.495 ms**; hierarchy med **0.031 ms**; visited **27** / tested **16** |
| Acceptance flags | `performanceAccepted=false`; not FPS / ordinary / native / MetalFX / shadow |

Bake is one-shot over authored bounds only; rebuild on units revision. Module
hot-path frustum temps assume single-threaded JS. No host/default wiring.

## Native visibility companion (opt-in bake packet, no culling)

Portable admission independent of browser tooling. Shared JS
`buildForestVisibleUnits` + `buildForestVisibleHierarchy` remain the **sole**
bake source; Rust does not rebuild trees or the BVH.

| Path | Role |
| --- | --- |
| `native/tools/export-forest-scene.mjs` | Default export unchanged. Opt-in `visibilityCompanion:true` returns a separate QA companion (ordered unit index spans + hierarchy SoA). CLI OUT_DIR `forest-scene.json` / mesh build inputs unchanged. |
| `native/src/scene/forest_authoring.rs` | `ForestVisibilityCompanion::parse`/`shared` plus runtime flat/hierarchy select (no BVH rebuild). Gate `forest_hierarchy_ranges_qa_enabled` (`AIR_FOREST_HIERARCHY_RANGES_QA=1`). `culling_active` stays false. |
| `native/src/gfx/rigid_pass.rs` | `encode` stays full-mesh. QA `encode_draw_ranges` mirrors browser: one pass, multiple `drawIndexed`, empty skip, ordered triangle runs, max 256. |
| `native/src/gfx/native_rigid.rs` | `qa_hierarchy_color_ranges` + `ForestHierarchyColorQa` (shared bake, scratch reuse); production `prepare_static` unchanged. |
| `native/src/gfx/pro_frame.rs` / `renderer.rs` | `RigidComposition.draw_ranges`; Pro encode uses `encode_draw_ranges`. Gate `AIR_FOREST_HIERARCHY_RANGES_QA=1` (default off). Forest color only. QA-only `QaEncodePhaseStamps` / `encode_scene_fog_phases` (production still `qa_phases=None`). |
| `native/build.rs` | Default `forest-scene.json`/`forest-mesh.bin` unchanged; also writes OUT_DIR `forest-visibility-companion.json` from shared JS bake. |
| `native/src/gfx/forest_capture_gpu_tests.rs` | Ignored offscreen rigid full-vs-ranges color+hit equality + flat/hierarchy cover. CPU Pro-frame admission observes selected RHI plan + flag-off/shadow. Ignored `native_forest_capture_gpu` preserves fog evidence and matched full-Pro visibility A/B with interleaved ABBAAB **lighting-split** stamps (primary/direct/glass_intervening/specular/glossy_indirect_intervening/atmosphere_base/rigid_character/fog/output), `direct_specular_combined` rollup vs `1b4617852`, stage admitted counts, reflection-off diagnosis, body vs ≥6ms tail partitions, work-reduction + exact color/hit/depth. |
| `tests/forest-native-export.test.mjs` | Default ABI key set unchanged; companion equals live shared hierarchy bake. |

Companion fields (schema 1): `source`, `bounds_mode`, `culling_active:false`,
`index_count`, `units[]` (`kind`/`first_index`/`index_count`/`bounds_*`),
`hierarchy` SoA (`order`/`min_*`/`max_*`/`left`/`right`/`first`/`count`).
Not embedded in schema 1/2 forest authoring JSON (`deny_unknown_fields`).

**Build inputs for this milestone:** shared `engine/render/forest-visible-ranges.mjs`
hierarchy bake; forest scene mesh/trees/grassRange from
`engine/game/forest-scene.mjs`; no root generated artifact change.

### Native QA color draw-ranges (2026-11-19)

- Default / production: full `drawIndexed`; shadows keep the full index buffer.
- QA offscreen: hierarchy select → `RigidDrawRange[]` → `encode_draw_ranges`.
- QA Pro-frame (this worktree): same companion + per-camera vp/model + scratch;
  `AIR_FOREST_HIERARCHY_RANGES_QA=1` wires forest color only into
  `RigidComposition.draw_ranges`. Flag off leaves `draw_ranges=None` (full mesh).
  Empty selection skips color encode; `maxRanges` overflow keeps fallback span.
- Selection: flat oracle vs hierarchy must be exact or conservative cover; source
  order + `maxRanges` fallback preserved (same contract as JS).
- Cargo artifacts: set `CARGO_TARGET_DIR` to a short absolute path under
  `%LOCALAPPDATA%/AirQA/f` (or prior `rust-forest-ranges`); coordinator also
  uses external `AirQA/ft`. Worktree path length caused prior `LNK1104`; do
  **not** write `native/target-short` or edit tracked generated assets. Use
  short checkout + `native/tools/native-toolchain.ps1` when matching the
  coordinator Vulkan rigid fixture at `879c7dbf0`.

**Limits:** no host-default admission, no shadow caster cull, no MetalFX, no
FPS claim. Image equality is offscreen rigid color+hit for the default forest
camera pose when `AIR_GPU_BACKEND` is set; matched full-Pro visibility A/B is
the extended ignored capture below (GPU run is a coordinator gate).

### Matched full-Pro visibility A/B (extend `native_forest_capture_gpu`)

QA-only extension of the existing fog capture. Preserves fog-off / fog-on /
fog-off-return evidence, then runs a second matched cohort pair on the **same**
frozen camera/frame with fog off and **full shadows**:

1. Companion hierarchy select (same selected RHI plan as production QA).
2. `vis-full`: `RigidComposition.draw_ranges=None` (full mesh color).
3. `vis-ranges`: `draw_ranges=Some(selected)` (production `encode_draw_ranges`
   connection inside the full Pro graph).
4. Assert nonvacuous work reduction (`ranges_index_count < full_index_count`,
   non-empty, non-fallback) and, when flat==hierarchy (comparable), **exact**
   final HDR color + primary hit/depth + material equality.
5. CPU select + per-encode Instant distributions and GPU encoder timestamps
   (same 4 warm + 16 sample protocol as fog cohorts). Not FPS.

**Control baseline (pre-extension):** revision `d31ffa208`, Vulkan +
`native-jolt`, ~**17.5s**, **0** errors (fog cohorts only).

#### Fixture flags (exact meaning)

| Flag / input | Meaning |
| --- | --- |
| `AIR_GPU_BACKEND=vulkan` or `dx12` | Required actual GPU backend. Control used **vulkan**. |
| `AIR_FOREST_CAPTURE_OUT` | Required **fresh absolute** output directory for pins/`report.json`. |
| `AIR_FOREST_HIERARCHY_RANGES_QA=1` | Host/renderer opt-in that wires forest color ranges in the live app. **Default off.** This fixture passes `draw_ranges` explicitly and does **not** require the env. |
| `AIR_FOREST_VISIBILITY_COMPANION` | Optional absolute companion JSON; else `%LOCALAPPDATA%/AirQA/rust-forest-ranges/forest-visibility-companion.json` (bake via shared export if missing) / build `OUT_DIR`. |
| `--features native-jolt` | Required for `GamePlayer` settle (control path). |
| `CARGO_TARGET_DIR` → short `AirQA/f` (+ external `AirQA/ft`) | Path-length mitigation; coordinator owns the run. Do not start long-path builds here. |

```text
set AIR_GPU_BACKEND=vulkan
set AIR_FOREST_CAPTURE_OUT=<fresh-absolute-dir>
set CARGO_TARGET_DIR=%LOCALAPPDATA%\AirQA\f
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::pro_frame::forest_capture_gpu_tests::native_forest_capture_gpu -- --ignored --nocapture
```

**This worktree edit is source-only.** Matched Pro GPU/image/timing acceptance
remains an **unresolved runtime gate** until the coordinator executes the short
AirQA/f (+ external AirQA/ft) fixture. Offscreen rigid equality and CPU Pro
admission tests remain separate. `performance_accepted` / ordinary / MetalFX /
host-default stay **false**.

### Full-Pro stage attribution (QA phase stamps, 2026-11-19)

**Problem:** `b3acfe10b` (`%LOCALAPPDATA%/AirQA/full-forest-b3acfe10b-134015`)
validated exact HDR/hit/depth with **58% fewer color indices** (238896→100848)
but whole-graph medians **2.263 vs 2.264 ms** — tree color culling is **not**
the native full-Pro frame bottleneck. ~6 ms samples dominate p95 while the body
sits ~2.26 ms; both cohorts must stay in the report (no discard).

**Scope (this worktree):** test-only `QaEncodePhaseStamps` in
`native/src/gfx/pro_frame.rs` (`encode_scene_fog_phases`; production
`encode_scene_fog_profiled(..., profile)` still passes `qa_phases=None`).
`native_forest_capture_gpu` records intervals:

| Interval | Encode span |
| --- | --- |
| `primary` | primary/trace |
| `direct_specular` | Direct + Specular (+ glass/glossy/indirect when attached) |
| `atmosphere_base` | atmosphere compose |
| `rigid_character` | forest rigid color (+ character; includes character prep output) |
| `fog` | local fog (≈0 when fog off) |
| `output` | final output/DOF |

Rolled-up `primary_base = primary + atmosphere_base`. Whole-frame timing for
gates = **sum of phases** (excludes surface rebase). Visibility A/B uses
**ABBAAB interleave** of `vis-full`/`vis-ranges`. Distributions publish
`body_lt_6ms` and `tail_ge_6ms` partitions of the **same** samples.

**Most promising bottleneck intervention (hypothesis until phase GPU run):**
stop further tree-index cull optimization for full-Pro FPS. Prefer measuring
then cutting **ray/lighting** work (`primary` / `direct_specular` /
`atmosphere_base`) — the color-index path is already proven image-exact with
negligible whole-frame median change. Secondary: characterize ≥6 ms tails
(clock/power/submit bubbles) separately from body medians. Do **not** treat
rigid color `drawRanges` as the next performance lever for this fixture.

**GPU gate (coordinator):** short `CARGO_TARGET_DIR=%LOCALAPPDATA%\AirQA\f`
(+ external `AirQA/ft`); CLI shell was unavailable in this worker — coordinator
runs ignored `native_forest_capture_gpu`. Source/compile admission here only.

## Checks

```text
node --test tests/forest-visible-ranges.test.mjs
node --test tests/forest-runtime.test.mjs
node --test tests/forest-distance-lod.test.mjs
node --test tests/forest-native-export.test.mjs
set CARGO_TARGET_DIR=%LOCALAPPDATA%\AirQA\rust-forest-ranges
cargo test --offline --manifest-path native/Cargo.toml --lib scene::forest_authoring
cargo test --offline --manifest-path native/Cargo.toml --lib gfx::native_rigid::upload_tests
cargo test --offline --manifest-path native/Cargo.toml --lib gfx::pro_frame::reflection_demand_tests::forest_hierarchy_color_draw_plan_defaults_full_and_observes_selected_ranges
cargo test --offline --manifest-path native/Cargo.toml --lib gfx::pro_frame::forest_capture_gpu_tests::native_pro_frame_hierarchy_ranges_admission_observes_selected_rhi_and_flag_off_shadow
cargo test --offline --manifest-path native/Cargo.toml --lib gfx::pro_frame::forest_capture_gpu_tests::native_forest_hierarchy_color_ranges_gpu -- --ignored
set AIR_GPU_BACKEND=vulkan
cargo test --offline --manifest-path native/Cargo.toml --lib gfx::pro_frame::forest_capture_gpu_tests::native_forest_hierarchy_color_ranges_gpu -- --ignored --nocapture
set AIR_FOREST_CAPTURE_OUT=<fresh-absolute-dir>
set CARGO_TARGET_DIR=%LOCALAPPDATA%\AirQA\f
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::pro_frame::forest_capture_gpu_tests::native_forest_capture_gpu -- --ignored --nocapture
node tools/forest-distance-proxy-gpu.mjs <abs-out> <abs-dawn-webgpu-index.js> --packed-visible
```

Unresolved runtime gates: ordinary browser image/console acceptance (verified
tab access not assumed here), isolated draw-time acceptance, shadow LOD,
host-default admission, matched full-Pro visibility A/B **phase-attribution**
GPU execution (coordinator AirQA/f + AirQA/ft; source extended here, worker
CLI shell unavailable so not run), live `AIR_FOREST_HIERARCHY_RANGES_QA=1`
image/console, native/Vulkan/MetalFX parity, FPS. Prior `b3acfe10b` whole-graph
exact+no-median-gain is retained evidence that index cull ≠ full-Pro cost.
Packed-visible Dawn color+hit SHA equality + native offscreen rigid equality
are fixture evidence only; `performanceAccepted` remains false. Automated lib
tests cover companion parse/select + Pro-frame RHI plan admission; ignored GPU
tests need `AIR_GPU_BACKEND` (+ optional `AIR_FOREST_RANGES_OUT` / required
`AIR_FOREST_CAPTURE_OUT`).
