# Follow Camera Release

## Runtime Scope

Published e7cffe995b8deb0811114d30b268ebd6cd01ade5 is a clean camera-only
successor to0524dd039. Seven changed paths: browser host, game player controller,
native build/camera/player-shape, shared-controller exporter and tests. Diff of
`shaders/` and `rhi/` against0524 is EMPTY. The private point-depth producer and
fixed-point relief experiment are NOT included.

Browser previously placed the follow boom before integrating yaw/pitch, then
rendered with the later angle. Integrate/clamp once before boom, view interest
and autofocus; remove late basis replacement. Same acceleration, damping and
speed caps; free-mode integration order retained. Native already used the correct
update order. No minimum-distance forcing through walls or altered sweep policy.

Framing now targets half the model height above its FEET. The caller starts
from body centre, so heightOffset=height*.5-radius, not radius+height*.42.
Boom=max(height*1.7,2.45) provides margin at the actual half-NDC projection.
Native no longer duplicates rig/dimension literals: export-player-camera.mjs
executes the real EnginePlayer controller, build.rs emits an OUT_DIR Rust
contract, and scene/player_shape.rs/camera.rs consume it. Browser measured
height remains different from native authored1.76m; full model/runtime parity
is NOT established by common formula provenance.

The earlier helmet-filling image alone did not prove collision contraction.
Actual private telemetry found a clear2.471m boom, with a1.701657m character.
After framing correction the actual clear boom is2.895..2.901m. Earth props
can later occlude the actor; this change does not remove objects or solve all
obstructed poses. Supporting candidate evidence is on b4c0028ff, not public
shader-performance acceptance.

## Verification

Clean release Node suite2906total/2878PASS28skip0fail36.689s; skips include
missing permanent local imagery packs and unavailable optional local validators.
Assembly PASS. Offline cargo check gl-native PASS12.19s/52 existing warnings,
including actual generated rig and active WGSL/Naga validation. Candidate had
2950total/2942PASS8skip0fail45.948s plus13 native camera tests and14 focused
Node tests; do not conflate those counts with the clean release suite.

Local npm prebuild was intentionally stopped because this clean checkout lacks
the generated global ETOPO pack; do not fetch/cook another copy for a camera fix.
The existing CI performed the clean production build: dist94.7s, exact e7cffe995
revision. Actual build log shows terrain preparation stage17 CACHED. This is
build cache evidence, not shader-cache or frame-time evidence.

Deploy41608853871 SUCCESS: build/push, deploy, public HTTPS verification and
normal Telegram delivery succeeded. world-data-check explicitly SKIPPED for
this non-data change. No manual notification tests, duplicate run or retries.

Independent verify-web-release PASS: exact clean revision, landing/GROUND HTML,
five hashed bundles and four UI assets. Public app229a0e180e/characterad414e9e11,
built2026-11-03T09:13:46.951Z. Evidence under
`docs/evidence/follow-camera-release-2026-11-03/`: ci-run.json, public-release.json,
public-lab.json/public-lab.png.

Same Chrome3/tab1570324723 navigated to public GROUND; DOM script URLs match
those public hashes. Menu -> Lab completed; actor visible helmet-to-boots,
console errors[]. Actual persisted FOV120, pixelScale2, upscale/third-person/
handheld enabled, motionBlur35. Returned to menu afterward. The automated tab
runs near1Hz: screenshot/HUD is NOT foreground FPS or a matched timing result.
Native GUI/motion feel/all-scene image acceptance and the serious Earth
performance/startup regression remain OPEN. Full goal is still active.
