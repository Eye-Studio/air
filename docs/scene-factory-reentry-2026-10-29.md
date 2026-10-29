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
focused rerun passes, including the plain record and tracked boot barrier.

Clean selective V3 candidate604b3b6629dc8523f56ce0d7dcab50a73f32c93e,
parentbb420869, verifies1995nonasset blobs/11paths with normal index preserved.
Node2328PASS/21skip/2349total48.042s; build95.9s/app.85ac20b696/dirty=false.
Initial clean tests exposed two fixture assumptions (old app locals and a
development-only sky-producer delimiter); both were corrected and rerun. A V2
runtime exposed stale cancellation status; V3 fixes/tests it. Neither earlier
candidate was pushed to main. No experimental shader/runtime source is included.

Actual local V3 uses the existing HTTPS4173 server/tab1570324723. Fresh menu has
no metrics panel; Lab creates one, exit removes it (DOM count0), Orbit was
observed at17% texture loading then closed, and Lab reentry starts with fresh
zero counters. Reentry renders the astronaut, settings preview running/auto
works, and explicit reflections OFF->ON completes all five Specular stages;
original OFF setting was restored. Final menu has no stale transition status,
metrics panel or errors. V3 evidence is prefixed `v3-` under
docs/evidence/scene-factory-reentry-2026-10-29/. Other captures there belong to
the superseded V2 and must not substitute for V3 evidence.

Main fast-forward604b3b66 succeeded2026-10-29T16:26Z. Deploy40911626977 then
succeeded; independent public HTTPS revision/bundles/UI verification passes.
Existing PUBLIC tab1570324720 was reloaded once to acquire the release, then
ordinary Lab/menu/Lab/menu passed with ready-stage logs, actual image and
errors[]. Public evidence is prefixed `public-` in the same evidence folder.
This accepts repeatable scene lifecycle, not Earth FPS or native parity.

This is a prerequisite, not GPU-device or pipeline-cache integration. The RHI
still creates/destroys a device per scene. No cold-compile improvement, cache hit,
FPS gain or native parity is claimed by these tests. Browser RAF was intermittently
around1Hz; timing windows mix focus/warmup and are not an A/B benchmark. Native
code/shaders are unchanged and no native gameplay gate was run for this slice.
The Node HTTPS verifier failed to fetch the local endpoint without diagnostic
detail; browser DOM confirms the actual app.85ac20b696 bundle and local manifest
records the candidate revision. No certificate/security setting was changed.
