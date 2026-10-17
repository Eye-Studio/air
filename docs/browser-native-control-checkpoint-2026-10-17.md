# Browser/native camera integration checkpoint

This source change extends the clean camera-release branch, not the dirty
primary browser app. It retains menu teardown, the feature-driven Pro renderer,
existing input signs, free flight and source/shader contracts from main25ab7c99.
No legacy standard/monolithic renderer path is restored.

EngineCamera.orbitFrameDt admits finite positive elapsed time through250ms.
The browser samples it before the actor50ms clamp. Only orbit yaw/pitch use this
clock; free flight, FOV and physics keep their existing delta. Suspended/QA frames
discard orbit angular momentum. Existing exact orbit-axis/pitch contact solvers
and current-frame camera position/basis ordering remain intact.

Tests replay the actual browser clock/control blocks, including slow frames,
QA freeze, pitch contact and frame partition. Complete clean web suite:
1084PASS/0FAIL/1skip,12.22s. Production web build PASS3.9s. In the primary
workspace the exact native integration candidate face7cab92587c94ccc6e6adf9abf64878b1c5f3
using these controls and restored test-time dependency closure passes all325
active default-Jolt+XR Rust tests,21ignored,24.84s (compile32.83s). This closes
the prior six native reference failures without modifying their assertions.

Evidence logs in coordinator .air-agents/:
camera-clean-release-tests-20261017.log,
camera-clean-release-build-20261017.log,
native-git-candidate-20261017-v2/candidate-native-tests.log.
CPU/source/build evidence is NOT visual smoothness or foreground FPS acceptance.
Native source candidate still includes unrelated shader integration regressions
and is not ready for main. This checkpoint changes no shader or physics source.
