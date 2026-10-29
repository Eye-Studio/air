# Glass Scene Menu Retirement, 2026-10-29

## Demo Risk And Change

`env/browser/scene-menu.js` special-cased Glass by calling `location.reload()`
before dispatching the ordinary scene teardown event. This could unload a device
while its asynchronous pipeline work was still pending. It also prevented the
existing in-page menu/serialized next-scene boundary from owning Glass exit.
Source evidence establishes an unsafe path, not the cause of every Chrome hang.

Glass now uses the same immediate menu presentation and `air:return-to-menu`
event as the other scenes. `env/browser/glass-liquid-lifetime.mjs` registers its
idempotent retirement promise synchronously with `EngineSceneMenu.trackTeardown`.
The next scene/landing navigation therefore waits for initialization, pending
work and mapping to settle before resources and the device retire. Already
running GPU compiler work is not cancelled or falsely declared complete.

`env/browser/glass-liquid.mjs` registers this owner before its first await,
removes its status/quality overlays on menu exit, and binds keyboard/pointer/blur
listeners to the host abort signal. Late adapter/device/runtime/view results
remain owned and retired by the existing lifetime. A queued animation callback
still uses the existing stopped guard and cannot submit again. Genuine startup
errors retain their visible diagnostic; UI cleanup is menu-specific.

No water equations, particles, render scale, shader source, native behavior or
scene quality settings change. Explicit R reset still requests a document reload;
this patch fixes menu exit, not every document-navigation path.

## Verification

Executed actual transformed host with mocked GPU endpoints in
`tests/glass-host-startup.test.mjs`: exit during pending device/view acquisition,
late owner retirement, UI removal, aborted input signals, outstanding draw drain,
and rejection of queued frame submissions. Existing pagehide/map/failure controls
remain passing. These are host lifecycle tests, NOT actual GPU driver execution.

`tests/ground-menu-design.test.mjs` exercises real menu DOM for both Orbit and
Glass. `tests/rocket-scene-menu.test.mjs` additionally wires the actual Glass
lifetime to the actual menu on a real EventTarget: immediate menu/no reload,
no next-scene navigation until the late device is retired, then one navigation.
Focused30 tests PASS. Full suite before the final integration-only test:
2412PASS/34skipped/2446total,51.821s; final integration test passes in focused run.

Clean release build, ordinary Glass GPU image/menu/next-scene verification and
public delivery of this patch are NOT yet accepted. Browser Chrome control was
unavailable at the previous public check; do not turn mock tests into runtime
acceptance or claim that NVIDIA compilation/Earth FPS is solved.
