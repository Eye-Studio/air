# Full-RHI Character Shadow Costs

**New shadow graph remains OFF: character cost gate fails.** The separate
fallback-texture ownership repair is valid and can ship independently. Neither
change establishes a fix for the reported ordinary browser Rocket/Earth3FPS.
Latest isolated renderer source is `5d244e5f5` on `codex/specular-local-shadow-queries`.

## Workload

`tools/lab-character-specular-rhi-gpu.mjs` uses the complete selected WebGPU RHI:
real seeded lab geometry/lamps, parquet and suit maps, full94800triangle raster
astronaut, its full189599node shadow BVH, post/output/upscale and readback.
There are two fixed animation poses and four shadow modes (3/0/2/2.5).
One explicitly documented QA mirror sphere ensures real reflection receivers;
this is an authored control, not a capture of an ordinary browser game state.

Both official retained QA owners share one physical device and immutable
pipeline cache. Six ABBAAB cohorts,40frames per state (12warm/28measured), yield
84measured samples per role/state. Targets are512x320/display1024x640. Raster
posed streams are captured before timing; gameplay skinning/physics/RAF are not
included. CPU actor lighting is a fixed authoring policy, not the app's lighting
estimator. Full BVH shadows are present; traced actor surfaces/reflections are
NOT tested (`characterTriCount=0`, ordinary late raster composition).

Local PNG/JPEG adaptation preserves real decoded bytes/flipY and rejects network,
outside-root paths, unsupported formats and oversized bitmaps. No placeholder
assets, model redownload, browser/tab control, URL-policy or TLS bypass occurred.
Lab requests no planet day/night textures or terrain field.

## Actual Findings

Initial owner10392 terminal1/no deadline15.227s failed its positive-query check:
reading a reused tile arena AFTER the final tile is not a full-frame witness.
It also proved four live8B textures after two owners disposed (32B total).
`rhi/character-pass.js` created fallback scene/focus textures but retained only
their views, losing ownership of the textures. This was a real resource leak,
NOT an explanation for severe FPS loss.

The pass now owns both fallback textures, reuses them across null/reupload,
retains them while borrowed views replace bindings, and destroys them only on
owner disposal. Borrowed textures are never destroyed. Unit tests cover that
lifetime and repeated disposal. Original vertex-stream mocks lacked a real
GPUTexture.destroy method; eight initial full-suite failures were preserved and
the fixture API was corrected, not the rendering assertions weakened.

Repaired owner21492 terminal0/no deadline30.706s: all212resources destroyed,
zero live/errors/warnings. All48images exactly match canonical/repeated frames.
But Z-per-sample batching adds52-105% to full-frame GPU median. The earlier
no-character world capture did NOT qualify this expensive character workload.

Receiver-loop owner12800 terminal0/no deadline27.951s keeps one invocation per
receiver, loads its leaf/position once, skips disabled headlamp and unused sample
lanes, and loops canonical sample counts. Headlamp counts are1/4/1 at <.5/<2.5/
otherwise; line counts are5/3/1 at >2.5/>1.5/otherwise. Float/NaN comparisons,
planner/ray math, cached indexing and four canonical stage sources are retained.
The explicit contract/marker is `external-f32-v3/384+180/receiver-loop`; defaultOFF.

| Mode / Pose | Canonical ms | Receiver Loop ms | Median Ratio | P95 Ratio |
| --- | --- | --- | --- | --- |
|3 / 0|4.063232|4.325376|1.064516|1.072464|
|3 / 1|4.128768|4.390912|1.063492|1.030303|
|0 / 0|2.359296|2.555904|1.083333|1.054054|
|0 / 1|2.359296|2.555904|1.083333|1.000000|
|2 / 0|3.538944|3.801088|1.074074|0.966667|
|2 / 1|3.604480|3.801088|1.054545|0.936508|
|2.5 / 0|3.538944|3.801088|1.074074|0.920635|
|2.5 / 1|3.604480|3.801088|1.054545|0.921875|

All48images remain exact, but ALL eight median gates still fail5%; two P95 gates
fail too. Do not round away5.45% or waive the gate because overhead is only
.197-.262ms. Separate runs are not a controlled old-batch-vs-receiver benchmark.
The receiver source is structurally different; do not rerun unchanged for better
tails. It reduces the previously measured penalty but is not accepted for default
activation.

## Positive Witness And Cleanup

After timings, a separate256x160 SINGLE-TILE full-RHI frame prevents later tiles
overwriting the evidence. It writes671positive character flags in the expected
two line-emitter slots; this reduced diagnostic view is never used for timings.
Actor-on/off RGB controls differ107969pixels, shadow-on/off135401pixels. These
are total image differences, not segmentation masks or exclusive actor occupancy.
Actual images were inspected. The timed raster scene is visibly populated.

All212tracked resources are explicitly destroyed/0live, logical peak333781168B
(NOT VRAM). The candidate flag arena has COPY_SRC added for untimed readback;
no diagnostic dispatch is inserted into timed frames. Compiled module bytes are
recorded in the receiver-loop run and independently authenticated. The original
repaired run predates this module recorder and has source hashes instead.
Focused regression82PASS/0skip/0fail; isolated renderer full3668total/3588PASS/
80environment skips/0FAIL after the incomplete texture mocks were repaired.
All24query WGSL variants pass Naga. Logs/hashes are in the check receipt.

## Evidence And Next Work

Pinned CAS cases under `docs/evidence/lab-character-specular-rhi-20261111/` retain
the initial rejection, repaired Z-batch, and receiver-loop runs. Independent
`validateLabCharacterSpecularRhi` recomputes all timings,48frame equalities,
actual uniforms/BVH tags, allocations, limits, witnesses and cleanup. Its result
separates valid images from FAILED performance, with promotionAccepted:false.
No native/backend parity, cold-cache compiler CPU or ordinary game FPS claim.

Next priority is the real near-ground WORLD workload with terrain/photo data,
matching scale and actor placement, not another unchanged lab trial. Baseline
lab RHI is fast; its cost cannot diagnose the browser3FPS report. The ownership
fix is independently selected for release without enabling rejected shadow
graphs or copying unrelated research RHI/optics into production.
