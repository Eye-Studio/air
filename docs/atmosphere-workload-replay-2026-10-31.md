# Complete Atmosphere Resource Replay

Tools-only successor to the incomplete AIRSLF01 body-resource capture. No game
shader, ordinary RHI ABI, default setting or public runtime changed.

## Implementation

Workbench tools/candidates/atmosphere-workload.mjs defines AIRATM01: unchanged
hashed AIRSLF01 nested packet plus independently hashed full binding16 terrain
capacity. Own-data JSON and nine byte sections are snapshotted synchronously;
accessors/shared storage, invalid extents/generations and budgets fail closed.
transport-workload-owner.mjs copies terrain on the same encoder after Lighting;
transport-workload-host.mjs tracks actual queue writes and rejects generation
or source changes before submission. Borrowed resources are never destroyed.

stage-solar-leaf-qa.mjs accepts optional fourth argument atmosphere. This creates
a separate loopback diagnostic overlay, not a replacement production bundle.
stage-atmosphere-replay.mjs accepts a new AIRATM01 capture and fresh fixture
directory. Old packets cannot silently substitute disabled terrain.

atmosphere-workload-replay.mjs selects captured SKY directions, preserves raw
direction bits/pixel identity, matches camera-origin outward body bias, and
retains canonical integrateAtmosphereSegment plus complete terrain/body closure.
Pinned caller/integrator functions reject source drift. Actual FrameUniforms
layout determines the atmosphere enable flag; disabled/nonfinite flags reject.
Scope excludes remaining Solar surface lighting, stars/glare/clouds, primary
full-frame execution and FPS. Controlled fixtures are not authentic captures.

## Verification And Limits

Run node --test tests/atmosphere-workload.test.mjs
tests/atmosphere-workload-replay.test.mjs tests/transport-workload-owner.test.mjs
tests/transport-workload-host.test.mjs with AIR_WGSL_VALIDATOR pointing to the
actual native wgsl-validate executable: 32 PASS, zero failures/skips, 495.3ms.
Canonical replay closure validates in Naga. Browser esbuild overlay: 47930 bytes
(163840 limit), write:false. Both staging CLIs pass node --check.

At this initial gate there was no authentic game capture. The actual-input
successor below supersedes that resource limitation; GPU cost, browser-output
equivalence, full-frame image and foreground FPS acceptance remain OPEN.

### Controlled End-To-End Successor

tests/atmosphere-replay-cli.test.mjs creates explicitly CONTROLLED daylight
sphere inputs with disabled terrain/global relief. It invokes the real binary
codec and staging CLI, checks exact full input bytes, and confirms invalid frame
identity creates no output directory. With AIR_GPU_BUFFER_FIXTURE set to the
existing native gpu-buffer-fixture executable, it dispatches the generated
fixture on real Vulkan, requiring four completion markers, finite/nonzero RGB,
valid opacity and independent sphere-hit/segment semantic checks.

Actual RTX3060Ti/NVIDIA617.42 Vulkan run: PASS/errors[], four completed records,
pipeline wall17300.8723ms (cache uncontrolled, NOT startup or GPU cost).
Up RGBA:0.0164761394/0.0168446470/0.0174844470/0.124215305;
down RGBA:0.000120539873/0.000261871581/0.000559976732/0.0172803998,
bodyHit1002m. Both horizontal directions match RGBA
0.00671205856/0.00819839817/0.00833414309/0.977095306, bodyMiss-1.
Raw GPU report was temporary and cleaned after assertions; tool session23608
retains console result, not a permanent complete provenance archive. No claim
of full captured-terrain numerics or field/scene cost follows from this test.

The combined source/CLI suite passed33/0fail/0skip in504.3ms with Naga enabled
(separate from the18.15s actual-GPU CLI test); supply AIR_WGSL_VALIDATOR for Naga.
Without AIR_GPU_BUFFER_FIXTURE the CLI test checks staging only, not a GPU run.
Independent bounded Codex source review found no justified new redundant primary
atmosphere/Solar integration or scheduling bug. Resolved primary segments,
Direct/deferred atmosphere assignment and aerial substitution already avoid
double work; secondary SKY directions differ from primary rays. No new optimizer
or rejected LUT/cache experiment was introduced from this audit.

## Why This Scope

Historical fixed full-report whole GPU47.120384ms: trace6.914048,
direct4.980736, glass3.080192, Expand8.192, Solar10.878976,
atmosphere10.15808, output1.048576. These are saved whole-pass timestamps,
not a current foreground FPS measurement. Closed mixed-root trial was slower;
do not resume parameter churn. Historical sky LUT improved ground but regressed
space: no universal LUT default or unchanged repeat. Authentic complete-resource
replay now passes the successor below; this is not an optimization acceptance.

## Actual Captured Terrain Successor

Chrome extension access recovered on the existing browser3/tab1570325110. No
native GUI/focus workaround or new tab was used. Prior scene retired in32ms.
The unmodified03116 QA baseline was staged through its exact archived HTML
solar-leaf-base.833bdfe14928.html. The currently served cohort page had changed;
the old stager correctly REJECTED its hash. Optional fifth base-document filename
now permits explicit archived selection, still checks full HTML/bundle hashes,
rejects paths, and leaves root runtime/bundles unchanged. New CLI negative test
covers changed default HTML and traversal. Combined34tests/Naga PASS,0skip/0fail.

Actual baseline core ready118183.3ms/reflections490174.9ms: UNACCEPTABLE startup,
not an ordinary progressive-source startup or a newly introduced regression.
Browser runs near1Hz; timestamps/DOM FPS here are NOT a foreground FPS result.
No extra compilers, native windows or servers were started.

Frame75/tile5 captured38449916B AIRATM01 including1153432B COMPLETE terrain
capacity; uniformVersion75, reliefVersion76, terrainVersion76, ownerSession1,
resizeGeneration1. Actual tile has913SKY/4139shaded surface/60484disabled leaves.
Capture SHA256 e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820.
The download event timed out but exact file existed; no repeated download.

stage-atmosphere-replay.mjs validated all packet hashes and current source pins,
then built913 directions with full terrain/global-relief resources. Native
gpu-buffer-fixture session34101 TERMINAL/PASS on RTX3060Ti/Vulkan617.42:
913completion records/7304words, errors[], all finite, no negative RGB or invalid
opacity, no zero scattering, no positive camera body hits in this SKY tile.
RGBA ranges min[.027645154,.052096989,.100047067,.133342803],
max[.867076457,.866424978,.847119510,.983127773]. Pipeline creation17144.4298ms,
cache uncontrolled, NOT execution cost/startup improvement. No browser output
oracle was captured; do not claim exact cross-backend image/numerical equality.
Independent bounded Codex review found no blocking capture/replay acceptance
flaw. No terrain-omission sensitivity result exists for these913directions;
supplied resources and completion do not prove terrain changes their radiance.

Evidence directory docs/evidence/planet-regression-isolation-2026-10-30/:
atmosphere-body-frame75.airatm.gz (13398137B, preserves original packet),
atmosphere-body-stage.json, atmosphere-body-fixture-receipt.json,
atmosphere-body-gpu-report.json, atmosphere-body-gpu-summary.json and
atmosphere-body-retired.png. Reproduce by passing the gzip to
tools/stage-atmosphere-replay.mjs with a NEW directory, then run the existing
native gpu-buffer-fixture against its fixture.json. Do not rerun unchanged merely
to reconfirm this completed admission; reuse it for a material optimization.

After capture the scene retired637472.0->637616.8ms (144.8ms),167real frames,
errors[]. Existing QA tab remains at MENU, no scene/compiler left there. No
production deployment. Next gate must change measured work, not recapture or
repeat this diagnostic. Original platform/game/world acceptance remains intact.
