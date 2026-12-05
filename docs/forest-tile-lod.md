# Forest multi-tile shared-geometry command planner (CPU)

Opt-in shared-geometry planner plus loopback-only browser QA adapter. Canonical
forest mode is unchanged. No deploy, commit, Chrome-tab, MetalFX, or GPU image /
FPS acceptance in this batch.

## Contract

| Item | Value |
| --- | --- |
| Module | `engine/render/forest-tile-lod.mjs` |
| Browser adapter | `env/browser/forest-world.mjs` + `engine/render/static-world-layer.mjs` |
| Shared version | `forest-tile-shared-geometry-v1` |
| Plan version | `forest-tile-global-range-plan-v1` |
| Default | OFF (`FOREST_TILE_LOD_ENABLED_DEFAULT=false`) |
| Loopback QA | `?forestTiles=1\|4\|16` via `EngineForest.resolveTileLodQa` |
| Full-detail plan (default OFF) | loopback `?forestTiles=16&forestTilePlan=full` only (`authored-full`; no root coarse fallback) |
| Global indexed-range budget | `FOREST_TILE_LOD_HOST_MAX_RANGES=32` (host cap; not raised) |
| Max tile placements | `FOREST_TILE_LOD_MAX_TILES=16` (4×4) |
| Selector | Current fixed-cell `selectForestLodRanges` (SAT voxels, one-shot root fallback) |

## Method

1. `createForestTileSharedGeometry` builds **one** hierarchy over the authored
   tile mesh and holds immutable references to mesh / simplified / voxel /
   aggregate atlas maps. Resident bytes are counted once.
2. `createForestTileGridPlacements` emits translated F64 anchors on a square
   pitch grid (1 / 4 / 16). No per-tile mesh or atlas copy.
3. `planForestTileLodCommands` converts each anchor to a camera-relative F32
   model (`X≈east`, `Y≈up`, `Z≈−north`), sorts tiles near→far (then index/id),
   reserves each farther tile’s minimum root-high(+grass) run count, and selects
   each tile **once** under the remaining allowance. Per-tile `previous` /
   `byTileId` history preserves hysteresis.
4. If all admitted visible tiles cannot fit under 32 runs, the planner returns
   `ok:false` / `reason:'range-budget'` — it does not omit tiles or raise the
   budget. No iterative reselect loop.

## Browser QA adapter (loopback-only)

`resolveForestTileLodQa({hostname,search})` enables only on loopback with a
single `forestTiles=1|4|16` query. It requests LOD representations and returns
`forestLod` + `forestTileLod` for `createForestWorld`. Default / non-loopback
callers omit `forestTileLod`; canonical single-anchor `meshLod` path is
unchanged.

### Matched far-pose camera QA (LOD-agnostic, default OFF)

`env/browser/forest-lod-qa.mjs` exposes `EngineForestLodQa.resolveFarPose`.
Opt-in only on loopback when **all** are present: `scene=forest`,
`forestFarPoseQa=1`, `framePerf=1`, and fixed
`worldTime=2026-11-14T13:00:00.000Z` (diagnostic clock). Recommended
`autoIso=0`. Does **not** enable `forestTiles` or `forestLod`; ordinary boot
without the flag is unchanged.

Named presets (loopback, optional single `forestFarPosePreset`; omitted ⇒ far
boot witness; invalid/duplicate param ⇒ QA off):

| Preset id | Role | ENU source |
| --- | --- | --- |
| `forest-matched-far-pose-v1` (default) | 2.51 km far witness (dark fog band; unchanged boot) | `FOREST_MATCHED_FAR_POSE_ENU` |
| `forest-matched-mid-pose-v1` | ~500 m oblique mid over 16× centroid | `FOREST_MATCHED_MID_POSE_ENU` (`pitch` 197 m, grid mid 295.5 m, FOV 70°) |
| `forest-matched-km-nadir-pose-v1` | ~1 km nadir over 16× centroid (equal-coverage arm) | `FOREST_MATCHED_KM_NADIR_POSE_ENU` (grid mid eye @ 1000 m; anchored aim @ grid mid; FOV 70°) |

Each preset keeps a fixed ENU. The **eye** is off the authored
±`FOREST_AUTHORED_TERRAIN_HALF_EXTENT_M` (120 m) microterrain patch for both
witnesses, so QA places the eye with `patch.localToWorld` from the forest anchor
frame using origin-patch height + ENU `up` — **no** `localSurfacePoint` /
`sampleHeight` at off-patch east/north. The **aim** stays on-patch and is the
only terrain sample used to build forward/right/up. Host install fails closed
(`ok:false` + console warn) if pose construction fails; scene boot continues.
Control vs candidate pairs differ only by LOD query knobs, not pose. Mid preset
**expected** CPU 16-tile planner totals (17408 trees / 22 runs / 32-range cap)
match `tools/forest-lod-scale-gate.mjs` `preparedMidAltitude500m`; browser
WebGPU submission is a separate gate.

| Arm | Example loopback URL |
| --- | --- |
| Control (full mesh, no tile LOD) | `/?scene=forest&forestFarPoseQa=1&framePerf=1&gpuPassPerf=1&worldTime=2026-11-14T13:00:00.000Z&autoIso=0` |
| Far witness (default preset) | same |
| Mid oblique ~500 m | same + `&forestFarPosePreset=forest-matched-mid-pose-v1` |
| 1 km nadir grid centroid | same + `&forestFarPosePreset=forest-matched-km-nadir-pose-v1` |
| Candidate (16-tile adaptive QA) | add `&forestTiles=16` on any preset row |
| Full-detail control (16-tile only) | 16-tile row + `&forestTilePlan=full` (authored leaf high indices; `forestTilePlan=full` default OFF; compare adaptive vs full at same preset) |
| Optional tier caps | add `&forestLod=tierCap`; camera unchanged |

Forest scene uses the authored microterrain patch only (no planetary global
relief requirement for this QA). No arbitrary camera coordinates via URL beyond
the named preset ids. The km nadir preset keeps **eye** and **aim** ENU at the
grid centroid (295.5 m); both lie outside ±120 m, so install uses anchored
`patchLocalToWorld` for eye and aim without `localSurfacePoint` off-patch.
Camera basis falls back when forward ∥ body up to avoid degenerate nadir.

The in-page `#forestFarPoseQA` panel exposes **Capture accepted tile draws
(snapshot)** — one `EngineFramePerf.snapshotActive` per click (no per-frame
logging). It summarizes same-commit
`accepted-forest-tile-draws` zipped on `forestTileCoverage`: bounded grid
**string** placement ids from `createForestTileGridPlacements` (e.g. `tile-0-0`,
not numeric indices), covered trees, per-tier accepted index/range counts, total
runs / distinct models, and render/display size plus optional rendered free-camera
vectors. `EngineFramePerf` and the QA summarizer reject legacy numeric `tileId`
payloads. Status `missing` / `invalid` / `rejected` are distinct from numeric zero.

After GPU timestamps settle, call `captureForestFarPoseEvidence()` in-page (or
`page.evaluate` with host `getRenderedCamera`). Evidence records **rendered**
`eye` / `forward` / `right` / `up` / `fovDeg` plus `EngineFramePerf`
`gpuFrame` / `gpuPasses` / `copyActiveGpuFrameSamples` and, when present,
`forestTileCoverage` with accepted draw-range zip from `app.js` — never a tier
inferred from pose name or query alone. CDP hosts may use
`window.__airForestFarPoseQaInjectFreeEye`.

CPU: `node --test tests/forest-lod-qa.test.mjs`.

### CPU nadir seed 42 sweep (not browser data)

Prepared 16-tile planner, `maxPixelError=2` unchanged, 632×352 @ 70°, scene seed
42, grid centroid origin. **Selected index totals** (adaptive vs
`forestTilePlan=full`):

| Eye height | Adaptive indices | Full indices | Covered trees |
| --- | ---: | ---: | ---: |
| 500 m nadir | 3,821,760 | 3,822,336 | 17,408 |
| 1,000 m nadir | 1,942,272 | 3,822,336 | 17,408 |

At 1 km and **632×352**, adaptive selects **49.2%** fewer indices than
authored-full while admitting the same 16 tiles and tree count
(1,942,272 vs 3,822,336 selected indices). Constants:
`FOREST_MATCHED_KM_NADIR_POSE_TILE_PLAN_EXPECT` in `env/browser/forest-lod-qa.mjs`.

**1097×570 CPU fixture** (same seed / caps / FOV 70°, grid-centroid nadir):
adaptive index totals match authored-full at **1 km** (no reduction); at
**2.5 km** adaptive is **65.6%** below full. These viewport-specific planner
receipts are CPU-only — not warmed browser FPS or GPU submission proof.

### Equal-coverage live WebGPU witness (QA manual; not shipped)

Independent validator receipt on **raw repository index** at git `8c59c361c`,
Chrome loopback **site root** (not staged `/ground` or a production build),
default far preset `forest-matched-far-pose-v1`
(`FOREST_MATCHED_FAR_POSE_ENU`, eye **~2512 m**), fixed
`worldTime=2026-11-14T13:00:00.000Z`, manual exposure / **ISO 100** (`autoIso=0`),
render
**1097×570** / display **2195×1140** (`pixelScale=2`). Both arms:
`forestTiles=16`; full-detail arm adds loopback-only `forestTilePlan=full`
(`authored-full`; default **OFF** in product).

| Evidence class | Adaptive 16-tile | Full `forestTilePlan=full` |
| --- | --- | --- |
| Placement / trees (accepted snapshot) | same **16** tile placement ids, **17 408** trees | same |
| Accepted high indices | **480 000** high + **835 584** simplified ⇒ **1 315 584** total index count (−**65.58%** vs full at this viewport), **32** indexed **ranges** | **3 822 336** high indices, **16** ranges |
| GPU frame timestamp med/p95 (samples **n=23** / **n=6**) | **41.88** / **132.49** ms | **43.68** / **97.81** ms |
| Rigid surface med/p95 | **0.79** / **4.31** ms | **1.28** / **1.31** ms |
| Specular med/p95 | **17.43** / **66.24** ms | **18.81** / **51.76** ms |

**Why it matters:** equal tile and tree coverage proves adaptive selection
reduces **accepted index count** (−65.58%) while using **more** indexed ranges
(**16→32**) under the fixed host cap — not “fewer ranges” and not an FPS claim.
Pass-level GPU timestamps localize cost (specular tails remain large) but are
**not** additive proof of whole-frame causality and differ from grouped
`gpuPassPerf` stage labels.

**Capture contract (source):** `env/browser/forest-lod-qa.mjs` far pose install;
`engine/render/forest-tile-lod.mjs` planner; loopback
`EngineForest.resolveTileLodQa` + `createForestWorld` /
`static-world-layer.mjs` upload path; accepted ranges zipped on
`forestTileCoverage` with `source:'accepted-forest-tile-draws'` from
`forestTileSubmittedCommands()` (see Matched far-pose panel /
`captureForestFarPoseEvidence()`). Use `framePerf=1` +
`gpuPassPerf=1` on the **existing** session; optional raw arrays via
`copyActiveGpuFrameSamples()` (not `snapshotActive()` alone).

**Not qualified in this milestone:** exposure / local fog / RGB parity, HUD or
presentation FPS win, native `wgpu`, or default-on / production activation.
Browser cadence observed ~**1 s** on both arms (presentation pacing, not a
performance certificate). Earlier coordinated run reported **27/27** focused
forest CPU tests; this docs batch ran **no** build, browser, or GPU job.

**Specular stage split profile (same adaptive arm, QA manual):** add
`gpuStagePerf=specular` to the equal-coverage query (`rhi/webgpu.js` raises
timed-pass capacity for the specular stage only). After warmup, frozen GPU
timestamp samples **n=24**: whole-frame med/p95 **43.29** / **124.88** ms;
per-label med/p95 — Prepare **6.98** / **28.10**, Expand **1.31** / **7.33**,
Lighting **1.15** / **5.26**, Solar **1.02** / **5.79**, Compose **6.52** /
**17.06** ms; rigid surface **1.05** / **2.55** ms; cadence ~**1 Hz**; same
accepted indices as the paired table. Labels are **profiling-only** split
scheduling inside specular, not a second grouped-timing certificate. **Do not**
retry shader-side `reflectionMixFactor` moves past existing guards (prior small
samples ~7.08 vs ~6.95 ms were inconclusive).

**Bounded next hypothesis (not a new candidate):** specular cost may be dominated
by compact vs full-frame **record bandwidth** or repeated reconstruction, not by
indexed-range count alone — requires new evidence; no blanket FPS or native win.

**Raw-source browser recipe (coordinator-owned WebGPU; not run in this worktree)**

1. Serve the repository **index** at loopback (same raw tree as git `8c59c361c`);
   no staged `/ground` bundle and no `npm run build` requirement for this witness.
2. New tab/session: choose **Forest** from the scene menu first, then navigate
   **the same tab** to the QA query (do not cold-load only the query URL).
3. Loopback URL: base rows above; mid arm adds
   `forestFarPosePreset=forest-matched-mid-pose-v1`; 16-tile candidate adds
   `forestTiles=16`; full arm adds `forestTilePlan=full`; optional stage split adds
   `gpuStagePerf=specular`; keep `forestLod` / `forestTiles` independent of preset.
4. Require `framePerf=1`, fixed `worldTime=2026-11-14T13:00:00.000Z`, `autoIso=0`;
   reuse one FramePerf session (no second owner).
5. After pose install, call `captureForestFarPoseEvidence()` once GPU timestamps
   settle; compare **rendered** camera vs href tier, not preset name alone.
6. Forest scene uses authored microterrain only — **no** planetary global relief
   packs. Jolt: locally verified compatibility JS + existing WASM
   (`node --test tests/forest-physics.test.mjs`, `jolt-physics` 1.1.0). Native
   capacity/contacts: Native forest collision gate below (`cargo test` filters
   `capacity_budget`, `real_shared_forest_player_keeps_trunks`, `--features native-jolt`,
   `--offline`).

**Unresolved live WebGPU gates:** mid oblique tree readability, warmed FPS,
multi-tile lit/Sun parity, native parity, deploy, and visual/exposure parity
for the equal-coverage far witness above — far equal-coverage geometry/GPU
timestamp receipt is QA manual only, not shipped behavior.

`createForestWorld` keeps **one** upload set (high / simplified / voxel /
aggregate). When `forestTileLod.enabled`, ownership stays in
`createStaticWorldLayer({meshTileLod})`, which plans under the global 32-range
budget and emits per-tile draw frames (axes ∘ local translation). Coverage is
exposed via `layer.forestTileLodStatus()`.

Independent hooks (no Dawn / no image claim):

```text
node tools/forest-scene-gpu.mjs <ignored-dawn> <abs-output> tile-lod-coverage
```

### Sun caster / lit acceptance boundary

Host contract: `rhi/webgpu.js::prepareStaticSunShadows` admits **one**
`{anchor,axes,bounds}` caster (`FOREST_TILE_SUN_CASTER_HOST_BOUNDARY`). This
batch does **not** invent a second shadow renderer. Multi-tile (`4` / `16`)
**withholds lit acceptance** and documents the missing per-tile caster-instance
contract. Tile count `1` may keep single-anchor lit only when that tile matches
the prepared caster. Camera LOD ranges are never substituted as casters.

The browser app uses `EngineForest.resolveTileLodQa` for loopback
`?scene=forest&forestTiles=1|4|16`; outside loopback it retains normal boot.

## Checks

```text
node --test tests/forest-tile-lod.test.mjs tests/forest-runtime.test.mjs
node tools/forest-lod-scale-gate.mjs
node tools/forest-scene-gpu.mjs unused <abs-out> tile-lod-coverage
```

Focused tests: default OFF / shared atlas identity / F64 camera-relative model /
coverage / overflow fail-closed / mixed+far near-first packing / loopback
`forestTiles` selector / per-tile models under 32 runs / lit withhold /
canonical path unchanged.

Scale gate keeps explicit single-hierarchy `MAX_TREES` rejection for unified
4x/16x meshes and adds an independent `sharedTileScales` path that plans 4/16
translated copies against one shared atlas, comparing geometry, command counts,
and resident bytes (shared vs duplicated counterfactual only).

## Unresolved runtime gates

- Live browser GPU submission / visual LOD witness (adapter wired; no GPU run here)
- Multi-tile Sun caster instances under `prepareStaticSunShadows` (lit withheld)
- Native/wgpu parity; MetalFX unimplemented
- FPS / upload / frame-time (CPU planner, scale gate, and coverage hooks only)
# Coordinator CPU acceptance

The local planner and fixture are not wired to browser/native passes.
The 16-placement fixture covers 17,408 trees in 32 far tierCap ranges:
178,048 selected triangles vs 1,274,112 canonical, including grass.
The shared residency estimate is 11.508 MB, not measured GPU memory.
Five in-process fixture repeats put near selection medians at
13.377 ms (default) and 10.675 ms (tierCap); far tierCap about 0.614 ms.
The fixture admits every placement without frustum rejection. Preserve
this all-admitted reference when adding a conservative visibility stage.

The isolated visibility job `3cd6348b` timed out and was not integrated.
Its narrow camera admitted 3 of 16 placements and reduced warmed plan
time from 5.67 to 2.09 ms. Its broad-far fixture was invalid: the old nadir
view duplicated the camera-relative transform. A temporary corrected
camera (zero eye translation, target [0,-1,0], up [0,0,1], 85 degree FOV)
retained all 16 and cost 1.99 vs 1.84 ms. The committed gate must require
all 16 for this control, not merely a nonempty admitted set.

The candidate bounds union omitted actual voxel and aggregate extents.
Before adopting culling, union finite bounds for every selectable atlas
entry with full-detail and grass bounds; when geometry bounds are missing
or uncertified, admit rather than cull. Add a regression where only the
proxy protrudes into the visible volume. Current numbers do not establish
conservative admission or GPU performance.

# Conservative view admission

The CPU tile planner can optionally reject offscreen tiles before allocating
the shared 32-range budget. Its conservative bounds include the source mesh
and certified voxel/aggregate geometry; unknown bounds keep the tile admitted.
The default remains off. Run `node --test tests/forest-tile-lod.test.mjs`
and `node tools/forest-lod-scale-gate.mjs`: the 16-tile narrow test admitted
3 tiles (5.74 to 2.08 ms median CPU); the broad control retained all 16
(1.89 to 2.00 ms). Browser adapter is opt-in loopback QA only; these checks
do not establish frame-rate or visual acceptance.
## Submitted browser witness

Same staged bundle, 632x352, sequential local WebGPU smoke: baseline GPU
median/p95 2.23/16.49 ms (77 samples); 16-tile QA 2.42/20.64 ms (61).
Committed runtime telemetry reported 16 distinct models and 17,408 covered
trees in 20 of 32 ranges. Both runs had zero console errors and exceptions.
This is one startup-inclusive smoke comparison, not an FPS or lit acceptance.
The earlier **1-tile vs 16-tile GPU median deltas** from startup smokes are
diagnostic receipts only (coverage/submission shape); they are **not** warmed
FPS, equal-workload performance evidence, or proof that authored-full fits the
host 32-range cap (CPU `forestTilePlan=full` fails closed when
`authoredForestTileFullRunCount × 16` exceeds 32; seed-42 mid-500 m may pack
at the cap with distinct `geometryPlan` / range labels vs adaptive).
Artifacts: `TEMP/air-forest-submitted-live-{baseline,16}/results/`.

Loopback `forestTileCull=1` enables conservative admission for a matched
16-tile QA comparison. The startup ground view submitted 16/2 tile models,
20/2 ranges, and 17,408/2,176 covered trees (off/on). GPU median/p95
2.425/20.185 ms vs 2.228/18.458 ms (81/62 samples); rigid surface
0.197/3.080 ms vs 0.066/0.980 ms. No console errors or exceptions.
Artifacts: `TEMP/air-forest-ab-tiles-16[-cull]/results/`. This is a single
view and does not establish visual equivalence, warmed FPS, or caster parity.

Repeated at fixed UTC `2026-11-14T13:00:00.000Z`: submitted 16/2 tiles,
20/2 ranges; GPU median/p95 2.818/24.445 vs 2.621/8.739 ms (61/82 samples).
Both runs reported zero exceptions and console errors. An overlay-free
246,150-pixel ground-view crop differed by 1.68/255 mean absolute RGB channel
error, with 0.17% of pixels above 16/255 mean-channel difference. Exposure
and animation were not locked; this is not an exact image or traversal gate.
Artifacts: `TEMP/air-forest-day-tiles-16[-cull]/results/`.

Eight fixed-UTC nadir poses (50 m to 5 km and back), current LOD with only
camera injection: cull submitted 1/4/12/16/16/16/4/1 tiles versus all 16.
Both paths returned OK at every pose and stayed within 32 ranges. Both runs
had zero browser exceptions/errors. Left scene crop RGB MAE ranged from
0.19 to 7.01/255; auto exposure was not fixed, and this is not exact visual
equivalence or a continuous-motion test. Local artifacts:
`TEMP/air-forest-route-tiles-16[-cull]/results/route.json` and pose PNGs.

Repeat with fixed UTC and auto ISO disabled in staging only: all eight
paired 246,150-pixel scene crops matched exactly in RGB, with mean RGB
26.8 to 46.3/255 (not black). Both runs had zero browser errors. This covers
sampled poses, not continuous motion or multi-tile Sun shadows.
Artifacts: `TEMP/air-forest-fixed-route-tiles-16[-cull]/results/`.

### Offline lit-route pair receipt checker (CPU)

`tools/forest-lit-route-pair.mjs` + `tests/forest-lit-route-pair.test.mjs`
consume the retained fixed-route result layout (`meta.json`, `route.json`,
pose PNGs) read-only under OS `TEMP/air-forest-fixed-route-tiles-16` when
present. Pair admission requires two distinct revision-tagged captures, the
same route poses/camera mode/UTC/manual exposure/resolution, HUD-excluded
lit scene crops (450×547 = 246,150 px, mean RGB ≥ 8/255), matching
`forestTileCoverage` (and commands when recorded), and explicit GPU timing
(`gpuFrame`/`gpuPasses`; raw samples must match in presence and length).
Fail closed on old artifacts labelled `current` with the wrong revision,
near-black crops, missing fields, or incomparable FPS ledgers. This is an
offline receipt gate only: no renderer edits, browser launch, or FPS/deploy
acceptance. Check: `node --test tests/forest-lit-route-pair.test.mjs`.

Raw GPU timestamp samples are a separate QA producer request, not part of
`EngineFramePerf.snapshotActive()` (quantiles only; no per-frame sample copy).
Route capture must call `EngineFramePerf.copyActiveGpuFrameSamples()` on the
existing `framePerf=1` session after GPU timestamps settle, then store the
returned frozen `samples` array on the pose entry (`samples` or
`frame.samples`) beside the snapshot `gpuFrame`/`gpuPasses`/`gpuCapability`
fields. The export carries `source: 'gpu-timestamp-query'` and capability; it
never substitutes CPU/RAF rings when timestamps are unavailable (empty
`samples` + `available: false`). Absent session ⇒ `null`. Check:
`node --test tests/gpu-pass-timing.test.mjs`.

### Standalone lit-route capture producer (QA adapter)

`tools/forest-lit-route-capture.mjs` is the reusable browser-evaluation helper
for building pair-ready pose receipts. No renderer change and no browser launch
in this module.

**Exact integration**

1. Loopback URL must include `scene=forest&forestTiles=16&framePerf=1&gpuPassPerf=1&worldTime=2026-11-14T13:00:00.000Z&autoIso=0` (reuse the existing `framePerf=1` session; never create a second owner).
2. Host stabilizes each nadir pose (format reference heights in `FIXED_ROUTE_NADIR_HEIGHTS_M`), with `#autoISO` unchecked and the document visible+focused.
3. After GPU timestamps settle, evaluate `captureForestLitRoutePoseAtStablePose({pose})` in-page. That single callback atomically calls `EngineFramePerf.snapshotActive(document)` then `copyActiveGpuFrameSamples()` with no await between them.
4. Host attaches HUD-excluded lit crop `450×547` (`meanRgb255`, `rgbaSha256`) and `shot` PNG receipt; call `assertPairReadyPoseEntry` before writing.
5. Write `results/route.json` poses, `results/capture.json` via `buildCaptureEnvelope({revision,exposure})`, revision-tagged `meta.json`, and pose PNGs. Offline compare with `tools/forest-lit-route-pair.mjs`.
6. Contract dump: `node tools/forest-lit-route-capture.mjs integration-contract`.

**Fail closed** on missing session, empty/non-GPU samples, auto-ISO still on, hidden/unfocused document, missing `forestTileCoverage`, or near-black/absent lit crop. Retained TEMP fixed-route artifacts remain format-only until those fields qualify.

### Owned-browser lit-route runner adapter

`tools/forest-lit-route-runner.mjs` connects the read-only OS TEMP
`forest-lod-live-gate-tools/run-forest-lod-gate.mjs` owned-Chrome CDP pattern
(static loopback dist, dedicated `--user-data-dir`, `Page.captureScreenshot`,
evaluate) to the capture/pair APIs above. It is a compact host adapter: reuse
`host.stabilizePose` / optional page free-eye motion hooks, then
`captureForestLitRoutePoseAtStablePose` + HUD-excluded crop +
`writeRevisionTaggedCapture`. Sessions admit only a test-owned browser PID or
an explicitly flagged `isolatedSession` (injected host for tests). Attaching to
user Chrome is refused. Live owned spawn stays fail-closed until the coordinator
sets dist/run-root and `AIR_FOREST_LIT_ALLOW_OWNED_CHROME=1`; this worktree also
denies `taskkill` cleanup. Probe: `node tools/forest-lit-route-runner.mjs probe`.
Injected-host pair path: `node --test tests/forest-lit-route-pair.test.mjs`.
Not FPS / visual / deploy acceptance.

**Source limits (no synthetic fill)**

- Submitted coverage: `snapshot.context.forestTileCoverage` from `forestTileSubmittedCoverage()` after commit (loopback `forestTiles` QA only in `app.js`).
- Accepted command witness (same commit): `forestTileSubmittedCommands()` zipped onto each coverage row as `.commands` with `source:'accepted-forest-tile-draws'` and bounded `{firstIndex,indexCount}` ranges per accepted tile. Rejected/desired `plan.commands` are never exported; failed views keep `commands:null` (no witness allocation). `EngineFramePerf` frame-context sanitization reuses the immutable frozen witness by reference when bounded stats match the coverage row; malformed, non-frozen, or stale witnesses are omitted (`commands` absent) while explicit `commands:null` on rejected rows is preserved.
- Capture helper: unavailable → coverage-only fallback note; stale stats/viewId mismatch → fail closed; `requireCommands:true` fails if witness absent. Differing accepted ranges fingerprint as different `commands` for the pair checker.
- Not on a browser-global surface: live `plan.commands`, `forestWorld`, `forestTileLodStatus()`. Prefer the FramePerf coverage zip; pass `args.commands` only when reading the same-frame witness from a privileged hook.
- Scene-diagnostics exposure is a CPU decision export, not used as the lit-route lock; the producer requires `#autoISO` off plus `autoIso=0` in the href.

Continuous camera-only stage, cull enabled: 40 distinct submitted frames
sampled during a 9-second ascent/descent, observed 50 to 4,834 m. All sampled
plans succeeded, submitted at least one tile, and used at most 32 ranges.
No browser errors. This samples submission coverage, not every GPU frame
or continuous visual equivalence. Artifact:
`TEMP/air-forest-continuous-cull/results/flight.json`.

## Next Sun caster contract

Keep the receiver anchor, axes, and light matrix in the original forest
frame. For the translated QA grid, pass bounded per-instance local metre
offsets `[east, up, -north]` to the depth vertex stage. Batch repeated full
tree geometry in one indexed instanced draw using the already-resident
vertex/index buffers. Union the translated tree bounds for the far
projection. Leave ground at the original anchor. Neither camera admission
nor visible LOD selection may remove a caster. This contract is for the
translated QA grid, not curved planetary tiles with varying tangent bases.

Preserve the existing no-instance path and its upload/lifetime contract.
Acceptance: exact one-tile control, translated off-camera caster shadow on
a visible receiver, consistent far/near cascade placement, frame discard
and disposal checks, and depth-pass timing at 1/4/16 placements.

Translated casters are integrated behind loopback multi-tile QA. Canonical
and one-tile scenes do not compile the instance pipeline. Independent D3D12
checks matched 4,096 sampled depth values per cascade against two explicit
draws (72/144 covered samples for one/two placements). 33 targeted CPU tests
passed; the separate historical host-source pin rejected the current RHI
before executing behavioral assertions and was not loosened.

Same staged bundle and fixed UTC browser smoke at 1/4/16 tiles had no
console errors. Median/p95 static shadow timings: 0.262/1.376,
0.459/2.228 and 0.721/6.062 ms (71/71/66 samples). These are single
startup-inclusive runs, not warmed FPS or full scene lighting acceptance.

Release-source isolation witness: browser classic/module bundles from HEAD
plus the seven-module forest overlay, three targeted common-host edits and
three Sun pass/shader sources. Reused existing local distribution assets;
not a clean release package. At fixed UTC, normal Forest and 16-tile QA
both booted without errors (GPU median 2.621/3.080 ms). QA submitted two
camera-visible tiles and kept instanced shadow casters; default remained off.
Artifacts: `TEMP/air-forest-release-overlay-{baseline,live}-01/results/`.

Pre-candidate GPU control: `tools/forest-cascade-gpu.mjs` passed on D3D12,
with far/near maps around 0.115/0.033-0.037 ms in the normalized repeated
map timing, 9,062 darkened surface pixels, and no GPU errors. The older
`tools/static-sun-shadow-gpu.mjs` control failed its separate fog-response
assertion (10,842 surface channel changes but zero fog channel changes).
Do not infer a working fog shadow from the cascade test's surface assertions.

The older fog control does compose fog (49,138 RGB channels changed
before/after), but enabling only its shadow receiver changed zero HDR
channels with identical surface input. The historical RHI host-pin error
also reproduces on the exact pre-caster worker index, independently of the
new instancing changes. Neither gate was weakened.

Density ablation on the same static Sun GPU control, without changing
receiver bindings or surface inputs, passes at 0.5x, 0.2x and 0.05x
production extinction. Full-density zero response therefore does not
demonstrate broken shadow bindings. It remains an open production-density
visibility/precision question; no runtime fog setting changed.

Near-map admission feasibility (not implemented): project all eight
corners of each translated full tile AABB into the focused light matrix.
Reject only boxes entirely outside one clip XY side, with conservative
F32/PCF guard; retain unknowns, leave far unchanged. On the 197 m pitch
16-tile fixture at four camera positions per Sun angle, a screening
calculation with 0.01 clip margin retained 1-4 at overhead, 3-4 at
oblique, and 3-6 at grazing Sun. Use exact before/after depth readback,
including a camera-offscreen caster, before enabling this optimization.
Near-map light-XY admission is opt-in on loopback with
`forestNearCasterAdmit=1`. It leaves the far map unchanged, uses a
scale-dependent F32/PCF margin, and reuses the original offset buffer
through contiguous `firstInstance` runs. Unknown geometry fails open.
On D3D12, all 1,048,576 near depth samples matched at six 16-tile poses;
1-6 tile instances survived. The browser A/B startup smoke reported
0.721/0.655 ms median static Sun passes and 3.080/3.015 ms GPU frames,
62/65 samples, no exceptions. Grazing Sun showed no consistent isolated
speedup. This is not warmed FPS or default-on acceptance.
## Prepared selector

An opaque certificate captures one generation of hierarchy and atlas
metadata without copying vertex or index buffers. Replace the certificate
with the geometry generation; the reference path reads supplied inputs.
The prepared path caches root overflow ranges and eligible voxel descendants.
It matched 384 cross-revision route plans and all nine warmed CPU A/B cases.
Same-bundle browser A/B with fixed UTC/manual ISO matched submitted coverage
and RGB in eight scene crops. Prior 500 m prepared median was 11.8 to 9.3 ms
(1 / 5 km: 1.6 to 0.8 ms). Projection-frame hoist below addresses that
mid-altitude CPU hotspot. No global FPS or native parity claim.

### Mid-altitude projection-frame hoist (CPU)

Stage isolate on prepared 16-tile / default caps / nadir 500 m: replayed
`projectForestLodError` was ~94% of per-tile select wall (~989 calls /
~446 visited nodes). Cause: each node projected the same AABB/model up to
three times (simplified / voxel / aggregate metres). Bounded fix: capture
distance/radius/pixel terms once per node (`captureForestLodProjectionFrame`)
and reuse across tier metres. No change to ranges, hierarchy, geometry,
culling, or hysteresis. Paired warmed alternating samples vs live
`b39d99c94` forest-lod (same fixture/runtime; not the in-process
`selectorPath:'reference'` lane): baseline median/p95 10.76/11.78 ms →
candidate 3.05/3.07 ms (~3.53×); exact route fingerprints equal
(`forest-lod-scale-gate` preparedMidAltitude500m). The gate materializes
`forest-lod.mjs`, `forest-tile-lod.mjs`, and `mesh-clusters.mjs` from that
same git revision into a uniquely owned TMP/TEMP/`os.tmpdir()` scratch and
unlinks only those owned files (then `rmdir`) in `finally` — no hard-coded
machine path and no broad recursive delete. The older 10.116 ms figure is
historical-only and is not used for computed speedup. Focused `forest-lod` /
`forest-tile-lod` tests + scale gate pass. Not FPS, GPU, lit, or native
acceptance.

## Native forest collision gate

The shared forest authors 3,264 trunk colliders. Native Jolt now reserves
3,275 bodies for this scene, including the player, terrain, tangent ground,
and headroom. Small scenes retain the 1,024-body baseline. The capacity is
chosen before creating the Jolt world, independently of render LOD.

With the native toolchain initialized, run these checks with `--offline
--manifest-path native/Cargo.toml --features native-jolt --lib`:

- `cargo test` with filter `capacity_budget` verifies the capacity policy.
- `cargo test` with filter `real_shared_forest_player_keeps_trunks` verifies
  authored contacts and player motion.
- Set `AIR_GPU_BACKEND=vulkan` and `AIR_FOREST_CAPTURE_OUT` to a fresh directory,
  then run `cargo test` with filter `native_forest_capture_gpu` and
  `-- --ignored --nocapture`. The run on 2026-11-19 recorded 3,264 colliders,
  3,275 capacity, 120 settle steps, and no GPU errors across fog-off, fog-on,
  and fog-off-return captures.

This is an offscreen execution check, not interactive visual acceptance,
an FPS measurement, or native render LOD parity.
