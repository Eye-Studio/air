# Obsolete Relief Preparation Cancellation

Previous continuation made partial progress: ordinary geographic free-camera
startup was observed, but real v3->v4 crossing did NOT occur before Computer Use
stopped on Windows browser-URL confidence. No UI/security workaround is permitted.
This milestone proceeds through source/tests only; it does not close that gate.

## Finding And Fix

Clean candidate `.air-agents/release-validation/single-point-cohorts-main`,
source7c0207cfed214a45cbafa63e91f6344799aa97f0, parentf869cbba.
Actor/camera residency already supplies prepareGpu(packet,{signal}) and aborts
stale generations. Browser app callbacks dropped that second argument. RHI and
source-bank preparation lacked request cancellation, so an obsolete full upgrade
could keep compiling every remaining family after the camera returned to actor
coverage. This is unnecessary preparation work, not the measured static44ms cost.

- `env/browser/app.js` now forwards options from actor/camera publication.
- `rhi/webgpu.js` forwards request signal into source preparation and rechecks it
  before any commit, including matching-source transactions that need no compile.
- `rhi/relief-preparation-lease.mjs` is a pure shared demand-lifetime helper,
  registered in browser modules. Abort/dispose releases once, promptly settles
  waits with the original reason (including0), and observes late shared results.
  Successful waits retain their demand until transaction disposal/abort.
- `rhi/webgpu-pro-pipelines.js` counts independent consumers per source capability.
  Guard checks run before transport-family/queued-leaf work, NEVER after a GPU
  compiler already started. A started leaf drains and stays cached; obsolete
  remaining stages do not start. One cancelled caller cannot cancel another.
  A fresh interest can rejoin a still-running leaf or resume completed cached work.
- Internal no-demand cancellation is NOT a cached compilation failure. Real
  failures, including falsey0, remain explicit and are not automatically retried.
  Source rollback still works after request abort: cancellation forbids new
  publication, not restoration after a coupled data-commit failure.

This does not claim WebGPU compilation is interruptible. Initial scene publication
still uses its scene lifetime, not an invented per-camera request. Native runtime
does not gain a new scheduler or visual parity from this browser-host change.

## Verification

Coordinator initial focused39tests:38PASS/1FAIL exposed a status regression:
failure cleanup cleared requested state and hid a real falsey compilation error.
Fixed by retaining requested error state for genuine failed capabilities; then
39PASS/0fail. Full suite with actual Naga/concurrency4:2691PASS/1skip/0fail in82.216s.
One additional post-full test joins new demand after the last prior consumer
aborted while a leaf remains started. Final affected36PASS/0skip/0fail. No physics
timeout or rendering oracle was weakened. WGSL/math/layouts unchanged.
Independent reused Codex worker implemented/tested only the lease helper (8tests)
and later reviewed coordinator integration read-only; no new concrete race found.
No Cursor paid retry, browser work, native window or new web server this turn.
Build16426 TERMINAL exit0/PASS121.4s, dirty:false, revision7c0207cf,
app.5ac9e67e1a.js/character.a82f604464.js/styles.be87a848e6.css. Native offline
gl-native check PASS7.84s/52warnings. Assembly validator PASS. No native executable
or real GPU pipelines were run for this host-only cancellation patch.
Web artifact/native checks and runtime cancellation remain separate gates.

## Interrupted Camera Gate

Actual default actor spawn is23deg latitude/0deg longitude, NOT Moscow. Existing
point key terrain/16/2880/1072 matches initial camera23/.062 at1000m datum altitude.
Documented geo view sets only the free camera, facing down/east-right. Hysteresis
changes to2881 east of longitude.06875. Surface-interest ray coordinates, not eye
coordinates or key-hold duration alone, decide actual admission.

The initial f869 scene selected single-point-v3 and reached reflections-ready
68362.6ms. Saved `single-point-camera-before.json/.jpg` shows115realframes/errors0,
actor v3/fine2332816/point2695220 and camera still using actor data. A documented
5500ms D input only produced about0.7km/h in the last observed UI, not a crossing:
automation idle RAF~1Hz advances clamped simulation dt too slowly. Do NOT call
that a successful v3->v4 test or repeat longer synthetic key holds blindly.
Native Chrome focus attempt then stopped Computer Use for insufficient URL
confidence. Last observed QA scene was not retired; current UI/resource state is
unverified. Do not kill Chrome or use another automation stack to bypass this.

Full original goal remains active. Current static GPU6% gain is unchanged;
100FPS, actual crossing, moving/HDR/stereo/native/public acceptance remain open.
