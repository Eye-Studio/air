# Ordinary Scene Reentry, 2026-10-29

## Method

Browser app setup is now a fresh `createSceneScope` closure for every ordinary
entry. `EngineBrowserHost.createSceneHost` serializes startup, waits for tracked
retirement and shares duplicate admission. Closing during boot tracks the boot
promise as well as existing RHI/physics cleanup; the next owner cannot race a
late old startup. The host retains only a plain closed/mode/ready record, not a
scene-query closure. App bootstrap remains idempotent inside one scope.

`scene-menu.js` updates the ordinary GROUND route in the same document only when
the scene factory exists. Repeated selections release their admission latch;
menu return during pending teardown cancels the requested entry. Existing URL,
GPS, QA cleanup and no-factory fallback semantics remain. Glass source/target
and landing deliberately retain full-document navigation: Glass still has its
own auto-starting host. This exclusion is explicit, not feature removal.

Frame metrics are scene-owned. `presenter.js` disposal removes only its own
panel/global sink, freezes a readable final snapshot and rejects late mutation;
retiring an old owner cannot disconnect a successor. Fresh menu creates neither
renderer nor metrics session. Actual scene rendering/default quality is unchanged.

## Verification And Limits

Coordinator implemented app/menu/host integration after Cursor job
scene-factory-ordinary-20261029-v1-874aaceb timed out241.601s with only an
incomplete isolated app draft. That draft was not integrated/retried. Earlier
Cursor decomposition dc19580f completed91.502s. Codex worker Lovelace implemented
only presenter disposal/tests; coordinator reviewed its diff and focused tests.

Executed28focused Node tests cover actual host scheduling, duplicate admission,
closed-during-boot reentry, cancellation, creation failure/retry, actual app menu
prefix with DOM already ready/no GPU or metrics, actual menu soft/fallback
navigation, existing GPS cleanup and actual metrics ownership. Full development
suite2436PASS/34skip/2470total53.257s before the final plain-record refinement;
focused rerun and clean/runtime acceptance remain pending.

This is a prerequisite, not GPU-device or pipeline-cache integration. The RHI
still creates/destroys a device per scene. No cold-compile improvement, cache hit,
FPS gain, native parity or public runtime acceptance is claimed by these tests.
