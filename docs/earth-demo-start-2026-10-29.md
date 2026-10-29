# Earth Demo Start

## Finding And Fix
The shared scene placed the house AND actor at the same east/north constants.
The default ready-character follow rig consequently sat at the front doorway,
looking indoors. This explains the unhelpful composition; the observed139.4m
camera versus139.5m anchor datum does NOT prove terrain penetration.

`engine/scene.js` now separates immutable house centre(5.5,-6)m from the actor
start(5.5,-2)m. House geometry stays in place; the actor starts1.5m in front of
the doorway, with the existing camera behind it outside. No solver, terrain,
camera clamp, rig or shader change. Ring interior and Lake's own spawn policy
remain separate. Both hosts consume the shared scene export.

## Evidence And Limits
`node --test tests/earth-start-composition.test.mjs tests/scene-qa-seed.test.mjs tests/geographic-scene-surface.test.mjs tests/native-scene-profile-export.test.mjs`:6 PASS.

New test constructs the actual scene, player profile and follow rig at default,
Moscow and southern latitudes; checks unchanged roof/door placement, outside
actor/camera/anchor, and initial camera sphere against every authored house OBB.
Existing real global-height placement and native export checks also pass.
This proves authored initial geometry, NOT final GPU image, terrain-follow
clearance, arbitrary yaw clipping or native gameplay acceptance.

The separate size-based follow-blocker inference still excludes some small
opaque wall segments. Do not call that broader clipping issue fixed here.
Bounded read-only Codex physics review identified this distinction; worker
closed. Published/GPU acceptance must be recorded after its own release.

## Published Checkpoint
Full npm test2315PASS/21skip/2336total50.550s; build PASS99.5s fromaad506b5
with documented unrelated local WIP. Selective main6450a771 contains exactly
four scene/test/knowledge files atop4543ef29; tested engine/scene.js bytes match
the release. No shader/RHI/private files were promoted.
CI40806480779 completed SUCCESS; exact public HTTPS revision/bundles and
world-data ready gate verified. Ordinary same-tab Moscow first-frame check
started~02:33Z, still compiling at this checkpoint. No actual new-start image,
NVIDIA compilation-time fix, foreground FPS or native gameplay claim yet.

## Actual Published Image
Subsequent ordinary6450a771/app.ee321965f1.js inspection in the SAME Chrome tab
shows the actor outside the house, visible terrain/horizon and three prepared
WorldCover layers. Atmosphere and demanded reflections reached ready; error
log empty, then normal return to menu completed. Captures:
evidence/earth-demo-start-2026-10-29/public-full-ready.{txt,jpg}, errors.json.
Sun elevation85deg was retained from the explicit prior UI inspection; do not
claim untouched default lighting. Character drift and arbitrary camera yaw
clipping are not resolved by this authored start fix. RAF~1Hz/variable clocks
are not a foreground FPS benchmark; minute-long NVIDIA compilation remains.
