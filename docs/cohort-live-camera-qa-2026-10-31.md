# Live Camera Cohort Acceptance

## Implementation

env/browser/geographic-camera-qa.mjs installs two visible click-only waypoints
only for loopback scene=earth, reliefSourceCohorts=1, cohortCameraQA=1 and NO qa
parameter. It requires explicit latitude/datum height, targets longitude.075
east and.05 actor-side, and reports camera residency/source/packet generation.
Abort removes timers, DOM and callbacks. It never manipulates input, actors,
renderer resources or shaders directly. Ordinary/public routes do not mount it.

env/browser/app.js shares the prior boot geographic-camera application with live
controls: f64 pose/basis copied, velocities cleared, angles/HUD synchronized and
history reset. Live waypoints preserve existing sunlight and schedule the normal
frame path. No actor teleport or RHI rebuild. Module registration is in
env/browser/modules.mjs. QA controls sit above, not over, the bottom menu.

tools/qa/relief-cohorts-observer.js promotes the previous ignored observer and
preserves all prepareGlobalRelief arguments, including AbortSignal options. It
also preserves transaction commit/rollback results and frozen receivers. Owner
IDs distinguish creation events; disposal is idempotent and owns its interval.
This repairs QA instrumentation, not a newly proven renderer cancellation bug.

Focused14tests PASS: UI route/lifecycle/errors, shared boot/live camera f64 pose
and no actor/RHI mutation, existing geographic authoring and observer argument/
result/receiver/abort behavior. Source/controller tests are NOT live acceptance.

Full Node suite: 2704 tests, 2703 pass, zero failures, one opt-in standalone
GPU skip (88.25s). Shader assembly validation and offline gl-native Cargo check
PASS; Cargo emitted existing warnings. These are source/build gates, not fresh
GPU execution, foreground FPS or native feature-parity acceptance.

## Required Live Gate

Load the clean staged cohort route with
?scene=earth&framePerf=1&reliefSourceCohorts=1&cohortCameraQA=1&geoLat=23&geoLon=0.062&geoHeight=1000&geoSun=1
(no precision qa profile). In ONE RHI lifetime observe actor-only packetv3,
east waypoint ->camera-point packetv4, actor waypoint ->packetv3. Hysteresis
requires returning to.05, not.062. Camera footprint must be point-eligible
(entry<=30m/pixel, retention<=36); do not infer this from pose alone.

Validate preparation/commit generations, real images/errors and unchanged RHI
owner. Source full may intentionally remain absorbing after return; packet and
source capability are different state. Do not rerun the already completed fixed
C/R/C cost gate. Actual moving/HDR/stereo/native/public and full original goal
remain OPEN until independently verified. No startup/FPS fix follows from UI.

## Actual Browser Gate

Clean revision3c87c567757e9581e3b967930a0655a6dac88fff built in138.8s,
dirty=false, staged into the existing HTTPS server/tab (no duplicate browser).
Observed one RHI owner1 throughout. Initial packetv3 committed at33984.3ms;
east.075 requested packetv4 at89716.1ms, prepared605413.6ms and committed
606653.3ms. Camera tile2881/1072 became resident/active, generation1, no errors.
Return.05 published packetv3 at666244.2ms (prepare666160.9ms), generation2,
camera point inactive; full source remained ready as intentionally absorbing.
This proves the live cohort packet/source transition, NOT continuous-flight,
HDR/history, stereo, native or full visual quality acceptance.

Startup/upgrade remain a FAILURE for fast use: initial RHI created33240ms,
reflections ready120240.4ms, full source upgrade took516937.2ms (~8.62min).
Logs show forward progress, including specularSolarLighting97011ms; do not
mislabel this as a tile download or a proven deadlock. No cache control or new
compile optimization is established. Most RAF intervals were~1s despite the
visibility/focus flags, so this run is NOT foreground FPS/performance evidence.
Images inspected: downward Sahara view is largely uniform at this pose; no
claim of detailed imagery quality or equality with another renderer arm.

Menu retirement at696179.2ms, disposed696184.2ms (~5ms),700 real frames,
zero generated frames/errors; current source cleared and QA panel count0.
Raw local receipts: .air-agents/cohort-live-{east-ready,return-ready,retired}.json
and matching PNGs; these are acceptance artifacts, not public deployment.
