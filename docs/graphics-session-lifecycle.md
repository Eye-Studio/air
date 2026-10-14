# Graphics session lifetime and profiling

## Verified source findings (2026-10-15)

`env/browser/scene-menu.js` pickScene always navigates/reloads, while ordinary
returnToMenu is in-page. `env/browser/app.js` is a one-shot scene host;
disposeSceneRhi schedules teardown and tracks it before navigation.
`rhi/webgpu.js` requests a fresh adapter/device for each renderer, drains
already-started compilation before destroying its device. Consequently its
pipeline objects cannot be reused for the next scene. These source facts do
not establish the driver's persistent shader-cache behavior or explain every
cold compiler bottleneck.

Bounded read-only Cursor job compile-lifecycle-review-20261015-5b4101df:
48.237s, exit0, no changes/violations. Snapshot reports f51cd14; its HEAD command
was blocked, so scope is confirmed through the coordinator's source reads,
not an executor claim of independent revision verification.

## Required ownership refactor (not implemented)

Document/host owns a lazy graphics session, first created only after selecting
a scene: adapter/device, source-keyed shader modules, layouts and pipelines.
Scene sessions own targets, scene buffers/textures/bind groups, canvas
configuration, character resources, frame loop and cancellation scope.
Ordinary scene/menu switches must remain in-page to retain GPU objects; simply
removing device.destroy is insufficient and would leak across navigation.

Cache identities must include device generation, exact WGSL, entrypoint,
constants, layout/ABI, formats and pipeline state. A cache must not retain
scene bind groups or stale signal/report callbacks. Device loss invalidates
the session; source/layout changes require new entries. Stop scene admission
without pretending WebGPU can cancel submitted compilation. Drain started work
before destroying its owner. Never initialize GPU on the initial menu.
Capability upgrades compile missing features on demand, not max glass on every
scene. True page exit releases the owner. Native adapter keeps the same semantic
contract; this document does not claim native pipeline cache implementation.

## CPU attribution added

Opt-in framePerf measures actual buildShadowBvh and buildRayMesh calls in
env/browser/app.js, with bounded rings in env/browser/presenter.js. They are
SUBSETS of packetMs, not additional frame cost. Zero means a measured empty
frame; absent fields from older hosts do not invent samples. Negative/nonfinite
subset durations are rejected. Panel is right-aligned, clear of menu buttons.
No normal-render path clock calls are added when framePerf is absent.

tests/cpu-character-timing.test.mjs checks bounded statistics, optional-host
compatibility and call-site wiring. Full959 tests:958PASS/0FAIL/1SKIP; web build
passed. Actual local app.95dec4018b.js reached all required pipeline readiness
at2026-10-14T23:37:28.587Z. Fixed lab-front at1280x720/internal640x360:
n120 CPU total20.05ms/p9537.92; character5.90/p9516.71; packet7.60/p9514.82;
BVH subset7.25/p9514.32; ray mesh0.20/p950.40; GPU13.01/p9536.40.
These are measured subsets, not proof of optimization or stable100Hz. BVH
dominates packet construction in this fixed scene; this is not an all-scenes
profile. Timing remains confounded by scheduler/focus, RAF p95 near1s.
Actual compilation specularLighting53.784s, glossyExpand30.122s, indirect6.236s,
atmosphere2.909s; current logs contain no errors. Normal Menu exit passed and
temporary viewport override was reset. Primary private evidence:
.air-agents/cpu-subsets-20261015.json/png. No shader algorithms changed.
