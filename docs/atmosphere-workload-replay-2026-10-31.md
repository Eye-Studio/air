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

No authentic game AIRATM01 capture, captured-workload GPU cost, image or foreground FPS acceptance
yet. User cannot foreground the existing browser now; no repeat request or
automation workaround. No new server/window or public deployment.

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
space: no universal LUT default or unchanged repeat. Next gate is authentic
complete-resource atmosphere replay before any proposed numerical change.
