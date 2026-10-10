# GPU Refit On Current Release Base

Latest bc1 Lab stereo/actual Space/W input/free-return and profiler gate:
docs/render-validation-routing-2026-10-10.md. No fault-injection/M4/default enable.

## Ordinary Lake Animated Views, Clean06b

Actual same IAB2 replacement tab19 runs clean06b/app54dbb8bcfc and
character2d1e839b04 at localhost4188 with characterGpuRefit=1 (no QA).
Old tab18 was authoritatively absent; one replacement was created. Full
glass/specular/glossy/indirect/atmosphere ready14:47:01.328Z; errors[].
Pro/analytic shadows/reflections/reflected shadows enabled, mono/third-person;
Jolt terrain active with waits0. FOV55 Running above shows exterior suit/black
visor and long posed shadow. FOV90 Running jump wide shows separated moving
arms/body silhouette including projection onto a sphere; lower view shows
opaque exterior limbs and character reflection. These are animation previews,
NOT gameplay movement/jump/collision tests or matched image comparisons.
Rolling120 saved Running above CPU6.60/GPU9.31 p959.70ms; wide jump
CPU6.60/GPU11.67 p9512.12; lower CPU6.60/GPU11.86 p9512.26.
Different views/poses are not causal performance comparisons or M4/100Hz proof.
Evidence main .air-agents/evidence/cpu-refit-fused-20261010:
normal-06b-running-above.png/txt, -running-jump-wide.png/txt,
-running-jump-lower.png/txt, -errors.json and -ready.json.
Water horizon banding and shader cold-start minutes remain. Default GPU enable,
actual movement/scene/failure/stereo/native/M4 and complete water gates open.
New privatebc1 profiler-row correction does not alter geometry; focused16/
full956/build pass, runtime toggle verification pending. Served dist now
appd5c08fd390 but live tab still app54db: do not confuse rebuild with reload.


## Scope And Method

Selected perf-web-release base8e33d41, not primary WIP/public b7. Ported the
full-mesh refit foundation/owner/game wiring from c6b850e8/c422e2d8/ded0f66b.
No discarded newer shader optimizations or replaced CPU refit. Opt in through
characterGpuRefit=1; default remains CPU. Core paths:
engine/character/index.js getShadowGpuInput; shadow-gpu-plan/input.mjs;
shaders/webgpu/character-shadow-refit.js; rhi/character-shadow-refit-pass.mjs;
rhi/webgpu.js same-encoder production before every ray consumer, scalar admission
and fenced retirement; webgpu-scene-buffers.js keeps the negative-node-count ABI.
Full94800 triangles remain. Positions/UV/model are snapshotted; no CPU readback.
GPU topology ownership invalidates on CPU packet uploads and reseeds on GPU reuse.

CPU fused refit had removed leafTri. Port tests caught a ReferenceError; retain
private node-to-triangle ids once from owned nodes alongside existing inverse
triangleLeafOff CPU offsets. All original packet/alias/rejection oracles PASS.
Opt-in A/B keeps admission active in both arms. CPU/GPU-input subset clocks are
separate and cleared on mode change, never added twice to packet/total. GPU pass
rows retain inactive history: CPU-arm character-shadow-refit row is stale,
not currently dispatched work. Wait120 fresh frames in each arm.

## Source, Build And Independent Review

51 initial affected tests PASS, assembly11/build PASS. Later full954 PASS after
fixture/closure tests. App57377b31e2/character2d1e839b04 is dirty8e candidate.
Codex Turing4 reviewed old owner's lifecycle/retirement/CPU-toggle invalidation,
no actionable finding in that scope, CLOSED; no tests/GPU execution by worker.
Coordinator owns port/adaptation/runtime acceptance. No Cursor retry.

## Actual Numerical GPU

First archive character-refit-release-port-20261010 passed small then FAILED:
authored fixture depended on absent tools/character-cook.mjs in the old candidate.
Keep failed evidence. Fixture now directly loads the three required FBX sources,
restores window/document and closes its offline DOM; a local-import closure
regression prevents silently reintroducing missing development modules.

V2 tools/validate-character-refit.mjs with existing native character-refit-probe.exe
executed selected shared WGSL/fixtures: small/authored PASS and five actually
executed mutants rejected (UV corruption/clamping/signedzero, reset, reduction).
Authored94800tris/189599nodes, five poses x2 rounds x2 bases, finite/poison/UV and
containment checked. Max delta1.4551915e-11 local identity,3.0517578e-5 rotated.
Not general CPU/raster bit parity. Binary SHA256
c1ff214f6c7f64f64996531c07b9fba3c34872c222515039d74416c3ba93884f;
existing executable, not a new native build/production physics validation.
Archive primary .air-agents/evidence/character-refit-release-port-20261010-v2,
completed2026-10-10T14:25:17.215Z.

## Actual Browser GPU CPU GPU

SAME IAB2/tab18/device/world/fixed lake-surface QA, exact573/2d1e scripts.
All groups READY14:24:47.158Z/errors[], Jolt active. Vulkan probe completed before
accepted arm captures. Each arm120 rolling samples, many more120 fresh frames:
GPU before scene12276 CPU6.40/p957.41ms, packet0.30, GPU10.09/p9510.42;
CPU scene16694 CPU9.10/p959.81, packet4.30/BVH4.00, GPU9.57/p959.83;
GPU after scene24136 CPU6.40/p958.01, packet0.30, GPU10.09/p9510.49.
GPU refit0.66ms. CPU present encode-submit2.10->3.40ms: actual CPU saving2.70ms,
not the whole4ms packet saving. GPU total increases0.52ms, presented median
10.40->10.30ms: do not claim an FPS win or100Hz/M4 acceptance.

Evidence refit-573-gpu-before/cpu/gpu-after.png/txt and -errors.json under primary
.air-agents/evidence/cpu-refit-fused-20261010. Independent fullPNG physical slice
x480:1100/y200:620:781200 RGB channels EXACT CPU versus both GPU arms.
Not whole-frame equality; far character in this view is not a close animated
silhouette witness. Output1280x720; browser adapter identity not exposed.

## Open Gates

Default/ordinary lab/lake/Earth/orbit, front/above/lower character, movement/jump,
long real shadow, frame rejection/recovery and latest native/M4 integration.
No default enable or public deployment from this evidence alone. Preserve the
full goal, optics/AA/waves and original public release quality.
