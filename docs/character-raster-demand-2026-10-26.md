# Conservative Character Raster Demand

## Implementation

`engine/visibility.js` retains existing light-source visibility and adds pure
`measurePositionBounds`/`boundsVisible`. Culling uses the actual posed mesh AABB,
the actual eye-relative model and view-projection matrices, not a capsule or
distance guess. Eight corners are tested against WebGPU homogeneous clip planes,
without dividing by w. Two framebuffer pixels cover coverage jitter; error bounds
propagate both f32 matrix products using sums of absolute intermediate terms.
Malformed/inverted/nonfinite/overflow/projective-model input fails open.

`engine/character/skinning.mjs::skinVertices` has optional captureBounds after the
unchanged weight-threshold argument. It returns bounds of stored f32 positions
while already traversing the pose. Default output/return semantics stay unchanged;
aliased output or nonfinite geometry returns null bounds. Frozen independent
skinning oracle confirms position/normal bits are unchanged with bounds enabled.
`engine/character/index.js` captures fresh bounds on every bake and supplies them
to `engine/game/motion-history.js::createCharacterViewMotion`.

The presenter skips only raster surface upload/draw for proven offscreen views.
Scene upload, ray BVH/shadows/reflections, simulation and pose updates continue.
Active projected-raster shadows bypass rejection because their caster can be
offscreen. Unsupported/missing visibility retains the original path. Geometry
close to a plane/camera is conservatively retained, not popped out of view.

Per-eye culled history is queued, not immediately applied. Only accepted frame
commit invalidates that eye's previous presented matrix. Re-entry gets invalid
motion for its first presented frame; other eyes keep valid history. All-culled
frames return no fake matrix commit. Frame-generation skips do not queue culls.
Existing failure reset clears pending changes. Diagnostic charRaster/charCulled
count admitted surface requests and rejected views, not GPU primitive counters.

## Checks And Worker Outcome

Cursor character-raster-visibility-20261026-v1-33ebac70 timed out240.759s/exit1,
one allowed source draft/no tests or report, no violations. No paid retry.
Coordinator reviewed the draft, retained the existing lighting API and rewrote
the matrix/error-bound portion: draft lacked inverted-bound rejection and used
post-cancellation magnitudes. Coordinator wrote/integrated tests and owns runtime
acceptance. Do not report worker completion or worker runtime acceptance.

Pure tests cover six planes/borders/near crossing/negative w, mirrored/sheared
models, eye-relative1e12 origins, overflow/malformed cases and input ownership.
1200 deterministic random affine cases use an independent f32 shader transform
with barycentric/coverage-offset visible witnesses; no visible witness rejected.
Integration tests exercise per-eye history/re-entry/accepted commit, projected
shadow bypass, continued ray-scene upload and skipped-frame isolation.

Initial separate posed-bounds scan was functional but increased CPU work; it was
replaced by fused skinning capture before promotion. Do not restore the scan as
the production pose path or cache mutable arrays by reference identity.

Native all-target Jolt CheckOnly and shared shader assembly passed; this is a
browser host optimization, not native raster-culling or Metal/XR acceptance.
Actual browser evidence and publication are recorded after validation below.

## Actual Browser Evidence

Existing Chrome3 QA4445, LAN HTTPS4173, fixed orbit-inside pose/time/FOV/settings,
all Glass/Specular/Atmosphere ready. Old production614e85ff54 performed raster
uploads even though the actor was behind the eye:120samples CPU present3.90ms,
views1.60ms, surface1.40ms/upload1.30ms; total CPU16.40ms/GPU105.91ms.
Initial candidate01df0d9cb5 skipped raster correctly but separate bounds scan
increased CPU work (72samples total18.65ms/character8.65ms). Not promoted.

Final fused candidate64d0601bb6/character49619c289a:120samples total15.25ms,
present2.30ms/views0.20ms/character surface encode0, charRaster0/charCulled126.
GPU106.23ms and RAF about1005ms remained bad. Images retain the same fading ribs,
stars and refracted atmospheric limb, errors[]. These are contested CPU/RAF
observations, not an isolated whole-engine FPS improvement or framebuffer diff.
Offscreen ray-scene geometry remains uploaded; no shadow/reflection culling was
introduced. Re-entry/per-eye history is covered by executable host tests, not a
live VR motion-quality certification.

Ordinary Orbit then rendered the visible astronaut with full effects, errors[],
and charRaster132/charCulled0 at120samples; image checked. Returned MENU via the
existing tab on continuation and AX verified. Native27704 remains MENU, existing
server15260 reused, public user Rocket4372 unchanged. Native-app inspection of the
Chrome window stopped Computer Use in the preceding turn because its URL could
not be established; no security bypass or repeated native inspection attempted.
URL-scoped existing-tab APIs resumed normally on continuation.

Final Node1424total/1409pass/15skip/0fail, shader assembly and native all-target
Jolt CheckOnly pass; web production build and diff check pass. Logs:
`.air-agents/character-raster-demand-final-js.log` and
`.air-agents/character-raster-demand-native-check.log`. Shared WGSL is unchanged.

## Publication

Runtime ba9cfd1b29e3ceb332ae66fe6d36bd07860e97d5 pushed main/release branch.
Clean local HTTPS4173 build-info confirms exact revision/dirty=false; server
reused. Deploy40243870747 completed success. Public HTTPS verifier passes the
same clean revision, landing/game references, bundle hashes and declared UI
assets (app6995fa5c9b/character49619c289a). This verifies delivery, not public
GPU/FPS. No browser security bypass, new window/server or user-flight reset.
