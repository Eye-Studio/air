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
Later execution and clean delivery are recorded in
`docs/camera-motion-qa-2026-11-04.md`: the GPU basis remains consistently oriented
through the turn and clean release3abd25272 is verified on public HTTPS.
This is not a final-HDR or game-FPS acceptance claim.

Keep this fix separable from the experimental primary-point accelerator and
loopback input-driver work; neither is required to apply the correction.
