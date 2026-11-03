# Primary seed daylight and same-pipeline control

Successor to89d44f5ac; candidate only, not public/native admission.

## Actual daylight seed probe

Existing Chrome3/tab1570324723, app2b20faf994, same HTTPS4173 server/private path.
Added planetPrimary1/planetInterpolation1 to previous geographic daylight query:
geoLat0/geoLon.05/geoHeight4000/geoSun1/transmissionCameraQA1 plus framePerf1 and
gpuPassPerf1. No camera-mode toggle needed: geographic view is already Free.
One plan/source1/view1 installed141chunks. GPU seed pass executed; canonical
core completed and HDR meter.0731, matching the prior no-seed control's rounded
meter at this pose. Actual seed timestamp median.46ms; primary trace median2.23ms
versus prior control7.14ms, UNPAIRED. This is not matched whole-frame/FPS benefit,
pixel/HDR equality, or canonical root agreement. Point source HTTP502 remains.
Evidence: seed-daylight-before-control.{txt,png} under matching evidence folder.

## Same-pipeline A/B mechanism

`rhi/primary-planet-seed-resource.mjs`: setEnabled(boolean), idle-only, default
true. Disabled encodeView still validates view/targets and clears UNKNOWN, so
the existing seeded trace takes the canonical query fallback. It does not
destroy/upload/replace geometry or compile another pipeline. Re-enable admits
the same complete cover and revision; per-view target ownership is unchanged.
`rhi/webgpu.js` forwards the guarded method. Existing selection key change resets
temporal history on effective seed admission transitions.

`env/browser/primary-planet-seed-qa.mjs` is an explicit loopback-only DOM control:
planetPrimary1/primaryMeshControlQA1/framePerf1, no qa parameter, unique flags.
Ordinary/public scenes cannot mount it. Checkbox shows actual enabled state,
errors restore actual backend state, scene abort removes UI/listeners. Host
attachment uses scene-owned primaryPlanetScheduler, not initRHI lexical locals.
No WGSL, ordinary feature defaults, camera/source/time or simulation changes.

## Verification boundary

Independent Codex Pauli owns resource regression tests: default/invalid flags,
disabled UNKNOWN, re-enable without uploads/new pass, input validation, idle and
closed guards. Focused resource25PASS. Coordinator UI/lifecycle/gating tests and
source boot guard: combined29PASS. Source assertion does not execute boot.
Full pre-boot-fix3772/3740PASS32skip0fail44.138s is not final runtime acceptance.

Actual first UI stage app5c4501901f failed boot: primaryPlanetRequested lexical
local unavailable in boot. Fixed to primaryPlanetScheduler and added regression.
Restaged app6e4ad05cb5/character a1b1139871/workerb98aa7eba3, reused same tab.
Final full suite:3773total/3741PASS/32skip/0fail47.366s with existing Naga.
Final focused29PASS. Runtime app6e4ad05cb5 booted and displayed the control.
Actual ON/OFF/ON on the SAME loaded scene retains planet-mesh-1/source1/view1/
plan1/141chunks; rounded unexposed HDR meter stays.0731 in all three captures.
OFF capture has no planet-mesh-seed timing label; ON-after has62new seed samples
median.46ms/p95.46ms. No route change, recompilation or geometry installation
between the three modes. Display PNG colors differ due ongoing camera exposure;
do not call them pixel-identical or a full HDR oracle. Raw snapshots/images and
source-stage hashes in docs/evidence/primary-seed-daylight-ab-2026-11-03/.

Saved console errors contain the first failed app5c450 stage and its disposal
errors (progressive core disposed). These precede the successful app6e4ad stage;
no newer error seen during its mode switches. Do not claim the tab's entire
historical error log is empty, or hide the failed stage from the evidence.

Timing UI still contains mixed rolling samples and optional pipeline publication;
it is NOT an epoch-tagged paired performance collector. Add/reset/drain a bounded
GPU timing epoch before accepting whole-frame results. UI lifecycle and mode
switch acceptance is separate from performance acceptance.

Land follow-up in the same scene: geographic camera UI23/0/4000m (Sun unchanged
from initial equatorial daylight). Plan2/view2/source1 installed258chunks, six
prepared imagery layers. Seed ON and canonical OFF both show rounded HDR.375;
no shader compilation or cover replacement when toggling. Land captures are
separate from initial ocean141 capture. This does not cover mountains, grazing
rays, actors, movement or numeric field/root equality.
Land re-enable captured71new seed samples median.59ms/p95.59ms, same258cover,
HDR.375. Existing tab returned to menu; no scene/GPU-burst/test left running.

Next: extend the existing manual bounded GPU-burst gate to this PRIMARY-only
mode (currently the ordinary mesh gate demands planetMesh/planetMeshExclusive).
Do not activate the old aggregate mode merely to get timing. Keep the baseline
and seed in the same pipeline and reset/drain timing epochs between modes.
Measure controlled whole-encoder cost independently of asynchronous RAF scheduling.
Then qualify canonical field/root error and bounded moving-view cover reuse.
