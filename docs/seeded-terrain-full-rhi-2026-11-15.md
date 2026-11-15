# Seeded terrain full-RHI qualification

Status: isolated QA integration, not ordinary game activation or deployment.
The original broad goal remains active. This document records the exact test
contract; runtime acceptance must come from the owned process result, images
and timing cohorts, not source or mock tests alone.

## Test Contract

`AIR_SEEDED_TERRAIN_RHI=1` in `tools/rocket-rhi-frame-gpu.mjs` requires actual
camera residency and excludes all other experimental flags except pipeline
timing. It prepares the guarded-frustum adaptive tile against the actual
fixture packet before compiling GPU pipelines. Caps and13+3 probes remain.

`tools/helpers/seeded-primary-rhi-capture.mjs` observes the successful real
traceMain shader and explicit scene/output layouts; it also captures the real
scene's ground sampler and day texture view. It never transforms descriptors,
owns GPU objects or reads GPU contents. Incompatible second trace capture or
missing prerequisites refuse a snapshot. The actual module is fed to the same
shared covered/fallback generator, not a synthetic substitute.

One canonical frame establishes the actual packed camera words. The seeded
view checks camera, body frame, origin, FOV and basis before each encode. The
source packet is uploaded once and never swapped in this isolated test;
source generation1 is not a production streaming authority. A separate blank
scene-depth texture prevents sampling a writable seed target.

The ordinary Rocket mesh, real day/night assets, direct lighting, reflections,
canonical atmosphere, secondary rays and postprocessing remain in the same
RHI. View/source/objects are frozen. The test selects ABBAAB in one renderer,
8 warm frames and16 recorded frames per cohort, preserving per-frame GPU and
CPU samples and final PNG/RGBA output. No renderer rebuild between cohorts.

Success of this harness alone cannot certify ordinary browser RAF, mobile,
native runtime parity, dynamic streaming, moving cameras, continuous terrain
error or physics. Scalar first-root discrepancy remains a separate gate.

## Verification Scope

Nine capture mock tests and two early-admission tests cover pass-through,
successful/failed pipeline observation, descriptor snapshots, incompatible
source/layouts, missing materials and experiment isolation before network/GPU.
Actual full-RHI execution is separately bounded by the existing480second
owner timeout; no automatic timeout expansion or unchanged rerun is allowed.

Initial child20560 is terminal exit1 after283688.6683ms, no deadline expiry.
Core and reflection preparation completed, but the QA observer rejected the
material snapshot before paired cohorts. Pipeline cache creates structurally
compatible duplicate scene layouts; object identity alone was insufficient.
Observer matching now uses captured structural descriptors (ignoring labels),
with a dedicated compatible-duplicate/incompatible-layout regression test.
This does not change any GPU descriptor or relax validation. Failed receipt:
`docs/evidence/seeded-terrain-observer-20261115.zip`. A subsequent test uses the
corrected observer, not an unchanged rerun or a production rendering fix.

Second child18492 is terminal exit1 after290544.0893ms, no deadline expiry.
The actual shader/layout/material capture now succeeded and canonical cohort0
rendered, but the strict seed owner refused a VM-realm Float32Array before any
seed raster callback. The original canonical path remained active; the harness
correctly refused to call that a candidate frame. QA now explicitly copies the
borrowed uniform words into its own realm. Strict engine admission is unchanged;
an additional mock test reproduces rejection before the copy and acceptance
after it. Two accidentally JSON-encoded .bin diagnostic writes were also fixed
to explicit Buffer bytes; old files are not treated as binary evidence.
Receipt: `docs/evidence/seeded-terrain-vm-boundary-20261115.zip`.

Third child26992 exited1 after289315.2601ms, no deadline expiry: copying the
uniform words alone was insufficient. The renderer bridge's `frame` property
is game settings, while the low-level owner interprets `frame` as its seed DTO.
The new `encodeCapturedSeedPrimary` adapter explicitly assembles the seed DTO,
instead of spreading the renderer's game frame into the owner options. A mock
integration test now combines the real owner, foreign-realm words and actual
game-frame-shaped metadata, and requires the seed callback to execute.
Receipt: `docs/evidence/seeded-terrain-dto-boundary-20261115.zip`. This is a test
boundary correction; no false-return frame is counted as accelerated rendering.

This run keeps the diagnostic RHI atmosphere budget0 in BOTH variants, not the
browser's delivered dry-relief1e-4 admission. Any resulting cost comparison is
limited to these recorded settings and cannot be called current-production FPS.

## Completed Full-RHI Result

Fourth child29884 exited0 in288151.771ms whole-process time, no timeout/kill/
GPU errors. Six ABBAAB cohorts each retain8warm+16measured frames in the SAME
renderer. Actual shader/ground material/real Rocket and all downstream passes
executed. Candidate writes two extra buffers/640bytes per frame (metadata224B
and raster frame416B), with zero recurring buffer/texture allocation or image
upload in either variant. All six final PNG/RGBA frames were retained.

Final images are byte-identical within each variant across the six cohorts.
Between variants1309of655360displaypixels differ; mean RGB channel difference
.005220/255, max37/255. Canonical and candidate PNGs were visually inspected;
no obvious floating terrain rectangle or lost Rocket was seen in this frozen
view. This is NOT a continuous/silhouette/texture/physics certificate.

GPU cohort medians (ms): reference10.027, candidate9.503, candidate9.503,
reference8.913, reference8.913, candidate8.454. Pooled medians reference8.913
and candidate9.503; chronological drift is substantial and per-pair direction
is inconsistent. **Performance not accepted; do not ship this as an FPS fix.**
GPU clocks were not observed. Unlabelled combined seed compute timing does not
separate covered-object and canonical-fallback cost; coverage counts cannot
identify the expensive part of the remaining primary work.

Next: attribute the two primary dispatches and remaining distant/uncovered
work before choosing a performance redesign. Do not repeat this same full
ABBAAB unchanged, waive depth gates, remove fallback or increase the deadline.
Ordinary browser regression, moving views, worker publication and native remain
open. No default activation or deployment follows this result.

Archive `docs/evidence/seeded-terrain-full-rhi-20261115.zip`, SHA256
`d84c6d9f1c47c5ffbb332b4c18ae2dfa403c0ea9c7dd4389c7ef79ccf6b7f921`.
Three raw/source/image/timing replay tests retain successes AND non-acceptance.
