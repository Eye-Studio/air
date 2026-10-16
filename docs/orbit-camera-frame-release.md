# Arrow Orbit Frame Ordering

## Checkpoint Review (2026-10-16)

Rechecked this clean release tree: full suite1079PASS/0FAIL/1SKIP (11.47s),
production buildPASS (3.8s). Independent Codex Hypatia verified this exact root
and reviewed the angular integration, actual caller ordering and regression
test; no actionable findings. Reviewer ran no tests or UI. Existing50ms frame
delta cap limits wall-clock invariance below20FPS; pitch-limit behavior and
continuous live visual smoothness are not new acceptance claims.

This is a source-tested feature-branch checkpoint, not main/site deployment.
No shader/resource/scene change is included. The release tree already omits
all glass transport in its ordinary Lab by authored primaryTransmission:false;
do not add primary's newer one-pass bypass to a zero-pass scene.

## Exact Angular Integration Follow-Up

EngineCamera.stepOrbitAxis in engine/camera.js integrates the acceleration ramp
and capped-speed portion separately. Release uses exponential damping and its
exact angular integral, not frame-dependent Euler damping. The browser app
uses the returned angle before deriving the follow position and basis. Keep
480degrees/s squared acceleration,140degrees/s cap and existing arrow signs.
Free integration, mouse look, pitch clamp and collision code are unchanged.

tests/orbit-camera-integration.test.mjs checks press/reversal/release traces at
20/30/60/144/240FPS, unequal split intervals and zero dt. Existing600frame
production-app replay still checks position/basis agreement. Full clean suite
1079PASS/0FAIL/1SKIP and production web build PASS. CPU/source evidence only;
current browser visual/frame-pacing acceptance remains open.

Primary native mirrors the equations in native/src/camera.rs and passed five
rebuilt camera tests including browser/native replay. Its default-Jolt release
build completed98s, exe4795C69ECB185D87B5E8502788D2530353EFF52A85C2E2F260F19A940AB1F1B5.
Old owned release closed normally using menu Exit. New native window4131178/
PID37756 opened, Lab fully rendered and inspected. CUA short Left/Right presses
changed the view; menu return worked. CUA supports short presses, not controlled
sustained holds/video; this does not prove continuous-motion smoothness.
Native HUD identifiesJolt. Ordinary Lab1720x720 observed26..27FPS,120frame CPU
med/p95 Prep4.24/4.55ms,Acquire29.66/30.45,Encode3.02/3.31,Interval37.41/38.26.
Not isolated GPU time or matched causalFPS improvement;100Hz is not achieved.

Cursor review28674078 ran181.041s then timed_out/exit1/no edits or final result;
not retried or counted as independent acceptance. Later Hypatia source review
is recorded above; it does not close live acceptance. This tree does
not include primary's broad native changes; native runtime checks do not prove
clean native parity. Sustained runtime checks remain open.

The clean release app previously placed the follow camera, audio listener and
autofocus ray using the old arrow angles, then refreshed only the rendered
direction. This gives a frame-dependent mismatch between orbit position and
view direction. Integrate the unchanged arrow/FOV block before placement,
clamp pitch before deriving the view, remove the late direction-only refresh.

No input sign, acceleration, damping, speed, collision query, shader, resource
or pass change. Mouse input and free-flight integration remain unchanged.
The complete rotAccel-through-framePacket block is byte-identical (ignoring
CRLF) to the previously independently reviewed coordinator implementation.
Prior native integration/reference checks belong to that coordinator tree;
this source checkpoint does not establish native/browser runtime parity.

tests/orbit-camera-frame.test.mjs executes the production block in a VM for600
frames with144/60/30Hz,50ms and zero dt, direction reversal, release, handheld
offsets and pitch limits. Every orbit position must agree with current-frame
forward at1e-10 tolerance. First-person remains at player position; free mode
retains its own position/basis and does not integrate orbit yaw. The old
fdf36c01 source fails the integration-before-placement ordering precondition.

Full1071tests/1070PASS/0FAIL/1SKIP passed after the first-person/free assertions.
Web build passed against the same application source. Source/VM evidence is
NOT live visual smoothness, a frame-time
benchmark or obstacle-transition acceptance. Browser Use unavailable in this
session; no browser safety bypass. Feature-branch push is not a site deployment.
