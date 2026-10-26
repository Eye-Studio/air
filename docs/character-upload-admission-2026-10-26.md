# Staging Availability Admission Experiment

## Method

`rhi/mapped-upload-pool.js::probeBatch` predicts the same first-fit choices as
upload for the whole requested batch, including possible bounded allocations.
It does not allocate, reserve or wait. Returns ready/busy/bypass: unavailable
pending mappings are busy; disposed/disabled, oversized and idle-incompatible
pools bypass. Never interpret available=0 as busy when allocation headroom
exists. Idle fragmentation must not permanently starve a resized mesh.

`character-pass.js::canStageFrame` supplies actual authored stream byte lengths,
omitting already resident static UVs. RHI forwards admission only when explicitly
enabled. App tests it AFTER live sim/character/audio/exposure/HUD and existing
background policy, BEFORE terrain/GPU packets, BVH upload and presented camera/
pose/motion/PT histories. No scene encoder exists on a deferred tick. A probe is
NOT an atomic reservation: the current mono host remains one synchronous JS
turn from probe through uploads; multiview/frame-gen are explicitly excluded.
Other callers must not treat this probe as a cross-task ownership guarantee.

Admission requires framePerf=1&characterMappedUploads=1&characterUploadAdmission=1.
All defaults stay OFF; actorless/missing adapters, stereo, comparison and frame
generation bypass this diagnostic. The later mono pool fallback still handles
allocation failure/unexpected UV demand; no actor is dropped from an accepted
scene. Simulation/pose animation still run on deferred ticks; accepted history
does not commit. Deferred ticks have a separate bounded CPU ring and busy count,
not false scene/FPS samples. No onSubmittedWorkDone, empty submit or frame wait.

Live QA A/B checkbox changes only RHI admission policy without recreating device,
graph, camera, physics or shaders. It resets sample rings/counters, not gameplay
or optical history. Async GPU samples already pending at switch can still arrive;
discard at least a full fresh120-sample window plus the prior eight-slot timing
capacity before attributing a steady comparison. Do not benchmark the initial
low-cost core frame before optional passes are ready.

## Verification

Pool tests execute cold headroom, complete-batch prediction without mutation,
pending busy, remap readiness, disabled/disposed/oversized bypass and resized
idle fragmentation. Actual host guard tests cover early return/history boundary,
actorless/stereo/compare/frame-gen bypass, URL gate, deferred statistics and live
policy validation. Existing source-extraction frame-demand fixture now declares
its actorless state explicitly. No shader/native source or ABI changed.

Cursor a1a3569b completed113.48s, exact60452ba7 snapshot/read-only/no violations.
It reviewed the planned guard site (not the later implementation): flagged cold
capacity, disabled/idle starvation, actorless/gate locals, prior failed completion
budget and terrain streaming below the boundary. Coordinator addressed the
source risks above. Its review is NOT a runtime or performance acceptance.

Initial actual Chrome lab-turn pilot, app325e1cc382, fixed55FOV/time12.5/seed:
at280RAFs275scenes/uploadBusy4, complete120GPU samples, scene interval1005.40ms,
GPU84.02ms, CPU17.95ms/present2.40ms. Existing tab reports visibility/focustrue,
yet RAF1005.05ms. Admission hardly triggered in that window and cannot explain
its1Hz RAF. Later active-RAF burst reached654RAFs380scenes273busy; deferred CPU
7.40ms, scene interval1003.40ms persists. No useful FPS improvement established.
At120submitted frames pool reports360staged/0fallback/0failures/9459504B and
unsubmitted0. This is bounded operation evidence, NOT a passed speed gate.

Native3828 remains MENU/minimized; no process/server/tab proliferation. Public
Rocket4372 preserved; approval requested before exiting that potentially competing
renderer. Do not use document.hasFocus() as evidence of exclusive GPU ownership.
User's full game/platform/water/world/rocket/XR objective remains ACTIVE.

Full Node1463total/1448pass15skip0fail, production web build PASS; logs
.air-agents/upload-admission-final-js.log and upload-admission-build.log.
Actual appc4c9469b29 checkbox toggled ON->OFF->ON without device recreation;
sample counters reset to0 while actor turn clock continued5.35->12.69s. OFF
window123RAFs122scenes/120GPU samples: RAF1004.70ms, scene1004.60ms,
GPU83.76ms, CPU18.20ms/present2.40ms, uploadBusy0. Thus1Hz scheduling also
exists with admission OFF; this experiment is NOT its sole cause or a cure.
Do not promote on the low accepted-present CPU number. Fresh errors[].

Returned to menu; found diagnostic checkbox retained by the initial build.
Added normal scene-close removal alongside the existing shadow A/B label;
targeted teardown/host tests8PASS. This final teardown-only edit is after the
runtime bundle above; do not claim its live cleanup was verified there.
Production remains4b9c02f3; branch-only candidate stays OFF. Next useful GPU
measurement requires controlled foreground/other-renderer state, not another
series of the same low-rate reloads. Independent native/game parity work can
continue while waiting for that optional user decision; full goal is not blocked.
