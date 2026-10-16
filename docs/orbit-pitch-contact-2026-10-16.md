# Orbit Pitch Contact And Reversal

## Defect And Method

Independent Codex Noether review reproduced two remaining control defects after
the earlier frame-order fix. Final pitch clamping retained outward140deg/s at
89degrees, delaying reversal about0.30..0.35s. Net-angle integration then final
clamping also discarded within-frame bound contact: a50ms reversing frame gave
88.900000deg versus88.800000deg split in two,88.795833deg split in twelve.

`engine/camera.js:stepOrbitPitch` now integrates contact events, not just a
clamped net displacement. Split constant-acceleration intervals at velocity
zero and the140deg/s cap to obtain monotonic segments. Solve first wall contact
with the rationalized quadratic root; discard outward speed there and integrate
remaining time. Outward input at a stationary wall stays pinned; inward motion
is never discarded. Release uses the existing exact exponential integral.
Native `native/src/camera.rs:step_orbit_pitch` mirrors these equations; the
browser/native production-loop replay is the agreement gate.

Unchanged: arrow signs, yaw, free-flight, mouse look, acceleration480deg/s^2,
release damping6/s, pitch limits89degrees, collision and all GPU work.
Do not replace event handling with a final velocity reset: that leaves the
within-frame contact/reversal partition defect.

## Reproducible Checks

`node --test tests/orbit-pitch-limits.test.mjs tests/orbit-camera-frame.test.mjs
tests/camera-basis.test.mjs tests/ring-camera.test.mjs tests/jump-camera-mode.test.mjs`
passes8tests. Contact tests cover both bounds, held input, release, immediate
reversal, near-wall contact, initially inward velocity,20/30/60/144/240FPS and
unequal11ms+489ms partitions at unchanged1e-9 tolerance. Away from walls,
bounded pitch agrees with the unbounded analytical axis. Production app replay
asserts outward velocity is absent at either pitch limit.

`./native/tools/run-jolt-probe.ps1 -NativeTestFilter 'camera::tests::'` freshly
builds default-Jolt tests:6PASS/0FAIL, compile15.97s/runtime0.16s. Includes bounded
contact tests and actual browser input-loop replay, free flight/FOV/handheld.
Log `.air-agents/glass-compact-dry-20261016/camera-pitch-limits-native.log`.

Clean existing release candidate at
`C:/Users/f-sai/.codex/worktrees/character-public-fix/gl` contains only the
scoped browser port plus tests/knowledge, not primary's unrelated shader work.
Full1082PASS/0FAIL/1SKIP9.43s, build3.5sPASS before checkpoint commit.
Log `.air-agents/glass-compact-dry-20261016/camera-pitch-clean-tests.log`.

## Independent Review And Final Checks

Noether independently reproduced both original defects, reviewed the fix and
the clean port without editing, then reran the four final pitch tests:4PASS.
No blocking findings in the final delta. Review identified a grazing-contact
arithmetic grouping difference; matching native's delta grouping to JS and
adding the same exact-result regression to both hosts removed that discrepancy.
At almost tangent contact,100way partitioning can still differ about1.6e-7deg
from a single step due to floating-point contact classification. This explicit
numerical limit is not a visible-jerk defect or a claim of exact real arithmetic.
Do not introduce a broad contact epsilon that discards genuine shallow impacts.

Final clean suite1083PASS/0FAIL/1SKIP9.61s. Fresh final native camera suite
6PASS/0FAIL after15.12s rebuild/runtime0.16s, including grazing result and the
production-browser replay. Final log camera-pitch-limits-native-final.log;
clean camera-pitch-clean-tests-final.log in the same primary evidence directory.
Primary full run initially4571PASS/1FAIL/48SKIP: added validation-skill routes
exceeded its100line entrypoint bound. Condensed those routes without changing
the test/archive; the focused disclosure tests now pass. Full final rerun is
tracked in camera-pitch-primary-tests-final.log, not inferred from clean tests.

## Limits

CPU/source verification is not live continuous-camera/frame-pacing acceptance.
Browser Use is unavailable; no safety bypass or alternate CDP/browser driver.
Public HTTPS manifest rechecked25ab7c99b896b2cb284174828316a79ddabfdf38,
built2026-10-15T14:52:57.868Z, dirtyfalse; it does not contain the camera fixes.
Existing50ms actor/frame clamp and GPU stalls remain separate constraints.
Native executable3A91C337 currently open predates this pitch follow-up; testing
the new native test binary does not update or certify that running application.
Independent follow-up review and actual publication recorded separately.
