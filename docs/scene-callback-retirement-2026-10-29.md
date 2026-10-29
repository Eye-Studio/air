# Scene Callback Retirement

Demo-hardening scope: `env/browser/app.js` owns its 87 scene event registrations
through `listenScene`, with the existing scene AbortController. Capture/passive
options remain intact; abort removes keyboard, mouse, touch, settings, resize,
language and diagnostic callbacks. Late registration after close is rejected.
The menu-only DOM bootstrap and document settings singleton are not disposed.

Ordinary RAF and diagnostic timer scheduling retain nullable handles, cancel
on menu exit, release ownership before callbacks and reject late delivery.
Handle zero is valid. GPU-fence rejection after close cannot update scene UI.
The renderer checks close before updating cloud status.

Tests: `tests/ground-scene-teardown.test.mjs` executes actual host lifecycle
and real EventTarget/AbortSignal removal, pending frame/timer cancellation,
late callback delivery and live rescheduling. Existing GPU-burst, rocket
camera, geography retry, shadow setting and restored-water controls retain
their behavioral assertions with the new scene registration seam.

Executed: full worktree suite 2399 PASS / 33 skipped / 2432 total / zero
failures, 49.733s. Focused 29 tests pass. An independent Codex source reviewer
found no concrete regression and requested an executable fence-rejection
after-close assertion; added it and reran the three GPU-burst tests successfully.
No new build or browser runtime acceptance has been executed for this patch.
The published runtime remains the separately verified `194d2eab` release.

This does not cancel GPU compilation already inside the driver, reduce first
cold shader compilation, improve measured scene FPS, implement soft scene
navigation or install the standalone pipeline cache. Runtime/public acceptance
is separate from Node tests. No shaders, simulation equations or quality
settings changed.
