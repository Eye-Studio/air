# Geographic Camera First-Turn Mirroring

`createGeographicView` authored an ENU-derived optical basis with opposite
handedness to the existing `EngineCamera` controller. Its `right=+east` changed
sign when the first effective yaw/pitch/roll triggered orthonormalization.
Uniform packing and primary rays preserve that sign; there is no later
compensating reflection. Initial geographic images could therefore mirror at
the first turn, and their cached view changed discontinuously.

The localized correction is optical `right=-east`, matching the established
`forward cross right = up` convention. Geographic ENU frames, camera position,
forward/up, sunlight, global controls, shaders and native policy are unchanged.
The initial geographic horizontal orientation intentionally now matches the
post-turn convention. This does not change ordinary angle-authored cameras.

Regression test in `tests/geographic-view.test.mjs` executes actual world/camera
helpers over25latitude/pitch combinations and independent tiny yaw/pitch/roll.
It FAILS before the fix and PASSES afterward; all three axes stay continuous.
Focused geographic/idle/motion tests18PASS. Independent Fermat source review of
six scoped files found no specific blocker; not a GPU review or visual proof.
## Runtime And Release Scope

Actual Chrome WebGPU input sequence48ticks completed before/after the fix.
The final fixed candidate artifact app096ed6294c/character650be08ebd has the
same geographic helper as this clean release. Submitted before/after packets
give dot(cross(forward,right),up)=.9999999955/1.0000000159: orientation remains
consistent through the turn. Canonical geometry comparison has440492positive
seeds/0hit-or-category mismatches; this is not final-HDR image equality.
Both sequences used normal controller input, not geographic teleport cuts.
Evidence is retained on codex/primary-point-clean-port-20261103 under
docs/evidence/camera-motion-2026-11-04; that larger candidate is NOT merged here.
Flat desert screenshots do not prove photographic detail or artistic quality.

This clean release contains only the helper fix, regression test and knowledge.
Full tests2918total/2865PASS/53optional skips/0fail43.031s; initially two local
environment failures (missing Jolt path and prepared NASA tiles) were resolved
by reusing existing identical dependencies/data, not changing source tests.
Native offline check21.52s PASS/52existing warnings; assembly PASS only.
No clean local web build was run; CI must build and verify its own artifact.
Game FPS, native camera behavior and full goal remain OPEN. Public delivery is
recorded below; it is not evidence those other gates passed.

Keep this fix separable from the experimental primary-point accelerator and
loopback input-driver work; neither is required to apply the correction.

## Published

Deploy41725523316 SUCCESS for clean3abd252725b519ca06046cb12935806ed9a688b7.
Build-push/deploy ran onfsaint-vps-2; world-data-check explicitlySKIPPED for this
non-data change. Exact public trusted HTTPS verifierPASS: built
2026-11-03T21:54:24.729Z, app769946893e/charactere6e204e115/stylesbe87a848e6,
landing d91d546fd2/00c6d53919 and all four declared UI assets. Existing Chrome
tab reloaded those actual script URLs, menu/errors0. No extra deployment or
Telegram network-test cards were sent. Public receipt and screenshot:
`docs/evidence/geographic-camera-handedness-2026-11-04/`.

The larger candidate's source/basis evidence is pinned separately at
[335766be4](https://github.com/Eye-Studio/air/tree/335766be4/docs/evidence/camera-motion-2026-11-04).
It was not merged wholesale. This documentation-only follow-up does not change
the runtime revision or require another build/deploy. Do not repeat the closed
handedness regression or interpret this delivery as FPS/HDR/whole-goal success.

## Local Runtime Coherence

Normal HTTPS4173 now serves the SAME clean3abd runtime, not just the isolated
QA slots. The previous generated ROOT/dist revision6c48137cdirty (built14:31Z)
was preflight-checked and its index.html/ground/index.html/build-info.json backed
up under this release worktree's `.local-before-public-3abd-20261104/`.
Downloaded public bytes were fully verified BEFORE publication:12files, bounded
same-origin paths, immutable asset collisions rejected, no linked-parent writes.
Hashed assets were installed before entrypoints; source/geodata and the live
server16564 were untouched. Existing QA slots remain available separately.
Independent `verify-web-release` on trusted https://localhost:4173/ PASS for
exact3abd revision/bundle/UI hashes. Local promotion/verification receipts are
retained beside the public ones. This is artifact coherence, not local/Mac FPS.
