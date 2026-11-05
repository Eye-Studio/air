# Resident Terrain Primary Hit Pass

SUCCESSOR COST-CLOSED: terrain-primary-cost-2026-11-05.md. Combined analytic
bbox producer+Trace~6x baseline at768x432/131072tri. Historical NEXT integration
guidance superseded; component correctness is not game/FPS acceptance.

## Implemented GPU Pass

`rhi/terrain-mesh-hit-pass.mjs:createTerrainMeshHitPass` compiles the existing
clipped/resident analytic WGSL with the canonical primary camera. It draws six
bbox vertices per resident triangle, performs analytic triangle membership in
the fragment stage, writes normal + metric distance into rgba32float, and uses
depth32float reverse-Z (Greater, clear0). Misses are zero in this SEPARATE
candidate texture, not the primary G-buffer's negative-distance miss contract.
There is no new approximation or replacement triangle-intersection formula.

Input is the actual runtime-source publication owner, projection options and
the matching canonical camera uniform bytes. These must describe one primary
pinhole view: opaque camera ABI consistency is a host responsibility. This pass
does not implement lens/DOF samples or secondary/reflection/path queries.

Targets and per-view uniform pairs use a bounded completion-gated pool. Defaults
are3 frame slots/2 disjoint views/128MiB total target+uniform GPU budget. Geometry
has its separate resident-owner budget. Completed slots reuse targets/buffers;
pending or failed-completion slots cannot be reused. Frame uniforms have distinct
slots per view, so queue writes cannot overwrite earlier views in one encoder.
Source frame leases are acquired before encoding and released only against the
device queue completion captured after the caller submits that encoder.

`readTerrainMeshHitOutput` accepts only the issuing device AND still-encoding
encoder/publication generation. All output consumers must use that SAME encoder.
After submit, abort, pool reuse or disposal, the publication is stale. Abort is
only for commands the caller discards, never for already submitted work. An
encoding failure aborts the frame; caller must discard its entire encoder.
Disposal rejects still-unsubmitted encoders rather than freeing their resources.
Failed queue completion quarantines target bytes/source resources, reports an
error through whenIdle/stats and does not falsely advertise clean retirement.

Independent review identified overlapping camera rectangles retaining old
depth/misses. The pass now rejects overlaps and invalidates the whole encoder;
only disjoint view rectangles can load a shared target. Multiple source meshes
for the same viewport are NOT an implemented collection mode here.

## Actual Browser GPU Evidence

The existing Chrome QA tab and existing HTTPS server ran
`tests/terrain-mesh-hit-pass-gpu.html`; adapter reported nvidia/ampere. No second
tab/window/server. Independent worker fixture uses decoded global DEM and an
actual geographic runtime patch (8x8 cells/2m spacing,23deg latitude), with two
views of the same source: full32x24 and one-metre-moved right-eye16x24/phase2.
The oracle independently transforms ORIGINAL f64 runtime triangles, not GPU
packing output, and uses exact dyadic nearest sets. Fixed1e-4m/2e-4normal gates.

Sequence full/right/restored:1600 expected hits and704 expected empty pixels,
zero mismatches, maximum distance error4.116132e-6m andnormal3.746271e-7.
Restored output words exact. Right-eye outside pixels cleared. Wrong-frame
publication rejected. One geometry allocation/three cache hits, ONE target and
ONE uniform pair reused across completed frames. Final pass/source bytes,
resources, leases and jobs zero; captured/uncaptured validation errors zero.

Repeated actual GPU execution after the overlap guard; raw words retained in
compressed input/report files and SHA pins under docs/evidence/terrain-hit-pass*.
The browser download event timed out, but the expected local report file existed
and passed input/hash/oracle checks; no rerun was inferred from that timeout.
Twelve packaged sources were byte-compared against research; normalized-LF source
pins are retained. Existing server uses no-store. A Node analyzer independently
rechecks raw words, pooling/drain state and input identity. Tests poison common-
mode hits AND restored words, misses/normals, input binding, pooling and cleanup.

Six pass lifecycle tests +three fixture tests +two retained evidence tests PASS.
Full Node suite3711PASS24skip0fail65.621s; source-manifest assertions additionally
rerun after receipt generation. Worker implemented fixture/review and is closed.
All owned jobs terminal. QA tab returned to its prior game menu; original native
window and HTTPS server unchanged. No paid Cursor retry/security change.

## Remaining Consumer Contract

The actual current `ray-primary-entry.js` traces `traceScene(camPos,rd)`;
`ray-scene.js:traceOpaqueSceneResult` separately retains raw planet bodyDistance,
compares spheres/boxes/lamps/character/rings against the body hit, and then
`traceSceneResult` compares water while preserving opaque.bodyDistance. Material
reconstruction is shared `shadeGravityBodyHit` / material body, not this pass.

This new output is ONLY a local candidate. A miss is not a global-world miss;
a local hit cannot authorize skipping earlier global roots or closer objects.
Global/object competition, raw bodyDistance, materials and canonical F32 edge
ownership must be validated before installing a consumer. The game does NOT
install this pass yet. No full-scene image/GPU-time/startup/native/Metal/VR/FPS
acceptance, no settings/default changes and no deployment. Do not reopen the
cost-closed local-query-first/global-prefix elimination method under this name.
