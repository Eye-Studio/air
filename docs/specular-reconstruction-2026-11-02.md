# Completion-Gated Reflection Reconstruction

## Status And Material Delta

New component, not installed in the game or a performance fix. Based on main
documentation78d8f733/public runtime8570b3d6, without the closed aerial research.
Previous goal turn completed full-field source/HDR/cost rejectionb1046460.
This changes the secondary-radiance sample budget/reconstruction architecture,
not the rejected sky LUT, source cohort, SSR marching or root-interval methods.

shaders/webgpu/specular-reconstruction.mjs is a small, shared pure WGSL factory
and64B parameter packer. No game/world/physics/browser dependencies or scene-sized
ray helper closure. It reconstructs ONLY current-frame UNMIXED linear HDR
secondary radiance; full-resolution primary visibility, material/base color,
own-pixel Fresnel/mixing, atmosphere, exposure and optics remain outside.
Radiance alpha is VALIDITY, never astronaut opacity or final-scene alpha.

## ABI And Safety

One64B uniform: view origin/size u32x4, normal/roughness/depth thresholds f32x4,
material tolerances/reserved f32x4, nonzero nonce/reserved u32x4.
Bindings:0uniform;1coarseRGBA32F radiance;2fullRGBA32F normal/metric-depth;
3fullcolor/reflectivity;4fullroughness/emission/flags/authoritative sphere ID;
5R32Uint sample completion;6R32Uint cell admission;7RGBA32F reconstructed signal;
8R32Uint native-rate repair mask. Float inputs use unfilterable textureLoad,
no float32-filtering feature. No scene SSBOs or history bindings.

Even view-local pixels are native anchors and may copy their OWN current ray.
Followers may interpolate only admitted opaque spheres, with exact identity,
depth/normal/material coherence and valid nonzero-weight taps inside the SAME
eye rectangle. Character/sharp/unknown/ring/water/rigid followers request native
repair. Odd/partial right/bottom edges never clamp into another eye or invent
missing rays. Primary color RGB is not filtered into the reflected signal.

Sample completion and CELL ADMISSION are deliberately separate. Both must equal
the current nonce; zero/stale tags reject. Missing/invalid radiance or guides
emit alpha-1 and repair1, not black-as-complete or a previous-frame substitute.
No-reflection/miss pixels emit a valid zero contribution, not a scene color.

## Required Producer/Frame Integration, NOT Implemented

The low-rate producer, trustworthy cell-admission algorithm, native-rate repair
dispatch and full-resolution final compositor are NOT implemented by this module.
Until an actual producer certifies secondary visibility/material/light continuity,
cell admission MUST remain zero and followers MUST use canonical native-rate
traces. Primary guide agreement alone does NOT prove secondary continuity or
prevent thin reflected geometry disappearing. Synthetic admitted fields in the
fixture are authored known signals, not a real scene certificate.

Completion/admission tags must be GPU-written only after matching producer work.
Host must own unique nonces per frame/view/source allocation; on wrap, invalidate
or replace both tag fields before reuse. Snapshot uniforms per encoded view.
End producer/certificate writes before reading them, retain resources through
submission, never alias input/output, and drain before disposal. Do not advance
tags on an unsubmitted/skipped frame. No temporal reuse is implemented here.

Repair1 is an outstanding workload, not a ready frame: execute the full-rate
reference for those pixels before composition. Keep reference-quality and budget
modes explicit; don't downscale primary geometry or enlarge final screen pixels.
Native/Vulkan/Metal may consume the same WGSL source later; no native host or
hardware/headset parity is claimed.

## Verification

Focused packing/source/Naga tests and authored GPU fixture are under
tests/specular-reconstruction.test.mjs, tools/specular-reconstruction-fixture.mjs,
tests/specular-reconstruction-gpu.html. Stage only into the existing HTTPS root:
node tools/stage-specular-reconstruction.mjs EXISTING_DIST/tests.
This validates signal math and repair requirements, not real reflections,
secondary certification, scene images, startup/FPS or default acceptance.

Actual browser WebGPU execution: all 30 authored cases passed, zero validation
or console errors, device destroyed after readback. Raw report and screenshot:
docs/evidence/specular-reconstruction-2026-11-02/. Includes constant/linear HDR,
valid black, stale/missing tags, invalid epoch, odd/offset eye boundaries,
native character/glass/sharp anchors and explicit follower repair masks.
Independent output/readback poison and an omitted-dispatch negative control
reject missing work. Execution/readback failures are NOT caught as successful
negative controls. Structural coverage requires exactly 30 unique known cases;
empty/missing/duplicate/sparse/malformed fixtures fail before device creation.
12 focused Node tests pass, including actual Naga validation. Pipeline creation
is recorded, but cache/order are uncontrolled: it is not a cold-start speedup.
Final full Node suite: 2886 tests, 2855 passed, 31 skipped, zero failed,
53.483 seconds. Final browser pipeline creation 27ms (uncontrolled cache).

Independent Popper review found and corrected vacuous empty-case acceptance and
overbroad negative-control exception handling. No production imports/defaults
changed. Do not publish this component as a scene-performance improvement.

## Opt-In WebGPU Encoder Adapter

rhi/specular-reconstruction-pass.mjs now owns explicit layout/pipeline creation
from that SAME shared source, immutable 64B per-encode uniforms and bind groups.
It does not create a device, targets, admission certificates, nonces or scene
dependencies. Callers supply textures, view rectangles, thresholds and nonce;
output/input aliases and malformed arguments reject before command encoding.
No renderer/menu imports it yet, so no automatic compilation or new default.

encode records a compute pass. Callers submit ALL preceding encodes before
retireSubmitted(); its queue fence only retires snapshots captured at that call.
Later encodes survive that fence. dispose closes further encoding immediately,
then drains the submitted queue; callers must first submit or discard pending
commands and never submit discarded commands afterward. Failed encode commands
also require caller discard/submission; failed fences do not prematurely free
possibly live resources. Targets/device always remain caller-owned.

Actual host GPU gate: 28 legal fixtures use this adapter and match independent
expected outputs/masks. Two deliberately invalid epoch fixtures retain direct
shader dispatch to test shader-side defensive behavior, not host acceptance.
The same test creates two different view rectangles: submit first, capture its
retirement fence, encode second WITHOUT submission, retire/read first, then
submit/retire/read second. Both numeric checks pass, zero GPU/console errors,
adapter drained and device destroyed. Evidence: host-gpu-report.json and
host-gpu-page.png in the existing evidence directory. Eight mock lifecycle tests
cover overlapping/rejected fences, encode failures, reentry and disposal.
This is NOT actual game frame-graph integration or native-host execution.
Final host full Node suite: 2894 total, 2863 passed, 31 skipped, zero failed,
45.835 seconds.20 focused source/packing/Naga/adapter tests passed. Independent
Cicero implemented the adapter and reviewed the coordinator GPU harness; no
actionable finding remained in the actual pending-view retirement scenario.
