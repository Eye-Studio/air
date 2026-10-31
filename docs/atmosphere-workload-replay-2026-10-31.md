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

No fresh AIRATM01 capture, GPU dispatch/cost, image or foreground FPS acceptance
yet. User cannot foreground the existing browser now; no repeat request or
automation workaround. No new server/window or public deployment.

## Why This Scope

Historical fixed full-report whole GPU47.120384ms: trace6.914048,
direct4.980736, glass3.080192, Expand8.192, Solar10.878976,
atmosphere10.15808, output1.048576. These are saved whole-pass timestamps,
not a current foreground FPS measurement. Closed mixed-root trial was slower;
do not resume parameter churn. Historical sky LUT improved ground but regressed
space: no universal LUT default or unchanged repeat. Next gate is authentic
complete-resource atmosphere replay before any proposed numerical change.
