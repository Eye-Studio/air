# Same-Frame Follow Camera And Framing

## Corrected Diagnosis

The previous helmet-filling screenshot did not prove collision contraction.
Actual authored DEM/factory initial calculation found a clear2.553m boom with
a surrogate1.76m profile. Live app805f8b042c then recorded four real frames:
measured character height1.70165737858m, posed height approximately1.74m,
wanted/resolved distances2.471m, hitT equal to the full requested distance.
Thus those live frames were NOT clipped to0.02m by a blocker. Do not treat the
unused minDistance parameter alone as a cause or force it through geometry.
Evidence: `docs/evidence/follow-camera-frame-2026-11-03/before-framing-telemetry.json`
and `before-framing.png`. Source is already after angle-order repair, but before
framing repair; this is not an old/new FPS pair.

## Actual Changes

`env/browser/app.js` previously placed the boom with the earlier yaw/pitch,
then integrated rotation and replaced the render basis later in the SAME frame.
Independent Codex Harvey identified this sequencing error. At the capped0.05s
step and140deg/s it can produce7deg/approximately0.312m lateral boom mismatch.
Rotation now happens before placement, view interest and autofocus. Clamp pitch
before taking its view snapshot; remove the later basis replacement. Existing
angular acceleration/damping/caps, frozen dt behavior and free-camera order stay.

`engine/player.js::getThirdPersonRig` previously returned radius+height*.42 as
an offset added to the body centre, although its target should be measured from
the feet. For a1.70m actor and0.36m radius this aims around1.435m above the feet,
not the body midpoint. With the actual half-NDC ray projection, a70deg parameter
and the old1.45height boom, much of the body falls below the frame.
Use height*.5-radius and a1.7height boom (same2.45m floor), retaining head-height
obstruction anchor and ALL sweep/terrain/push-out rules. This deliberately
changes framing, not geometric detail, collision safety or FOV conventions.

Native no longer copies these rig formula literals. Build exporter
`native/tools/export-player-camera.mjs` executes the actual shared player
controller at the native authored dimensions; `native/build.rs` generates
`player-camera-contract.rs` under OUT_DIR. `scene/player_shape.rs` includes it,
and `camera.rs` consumes the generated dimensions/anchor/distance/height offset.
Finite/positive contract validation is fail-closed, not a fallback to old values.
Browser still uses the runtime measured model height; native currently uses
authored1.76m. This establishes common formula provenance, NOT full asset-height,
pixel, runtime-control or native feature parity. Anchor arithmetic is reassociated
in native local f64; no cross-host bit-exact world-position claim.

## Diagnostics And Checks

Explicit loopback-only framePerf=1/followCameraQA=1 emits at most four stringified
real snapshots: followed body/eye/basis, model/profile/posed bounds and the actual
resolver distances. Default/public behavior has no scan or log. Resolver's
optional onResolved callback defaults to null, keeping ordinary geometric and
native-source oracle calls independent of browser diagnostic globals.

`tests/follow-camera-frame-order.test.mjs`: actual integration block/order,
moving legacy negative witness, clamp/handheld/idle/free behavior, midpoint and
projected endpoint margin across heights1.5..2m/radii.2..5m, generated Rust values
and host guards. Existing seven prop/sphere sweep witnesses still pass unchanged.
Fourteen focused Node tests PASS; full2950/2942PASS8skip0fail45.948s with existing
Naga validator enabled. Final native camera tests13PASS, including the actual
browser-source obstruction oracle. Independent Harvey read-only review found no
concrete regression in angle order; final generated precision was NOT independently
reviewed by the worker. Coordinator owns final build/runtime/release acceptance.

## Final Private Runtime

Web buildPASS108.6s, appb3181a25a8/character83569e9f4c; existing HTTPS4173 and
Chrome3/tab1570324723 reused, no new server/window/tab. Final Earth first four
actual resolved distances2.895..2.901m equal requested distances. Core/aerial/
reflections ready, Jolt geographic terrain/NASA4/4, errors[]. Later moving props
occluded the lower body in the Earth image: NOT a full-body visibility or FPS
acceptance there. Save that limit, do not delete props to improve the screenshot.

Menu -> laboratory on the SAME final bundle completed. Actual astronaut is
visible from helmet to boots with framing margin, console errors[]. Preserved
`final-lab.png`/`final-lab.json` and `final-earth-telemetry.json`/
`final-earth-occluded.png` under the evidence directory above. Automated browser
cadence remains approximately1Hz; no foreground FPS or matched cost claim.
Returned to menu after capture. Shared shader sources are unchanged by this
camera patch; the private branch also contains earlier unaccepted experiments.

Publish camera runtime as its own commit onto clean public0524dd03, NOT by merging
the private branch. Public build/runtime/delivery must be checked separately;
never promote private point/fixed-point shaders alongside it. Broad Earth FPS,
NVIDIA compilation, terrain/world quality and full native parity remain open.

## Camera-Only Public Delivery

Runtime f3a043a5 was independently cherry-picked onto clean0524dd03 as e7cffe995,
NOT merged with this branch. Deploy41608853871 SUCCESS; exact public HTTPS
revision/bundles/UI verified, actual published Lab helmet-to-boots/errors[]
checked and returned to menu. Main docs987bd9b83 contain the release receipt,
skills and frame-generation requirement. Public app229a0e180e/characterad414e9e11,
actual FOV120/pixelScale2/upscale/third-person/handheld enabled/motionBlur35.
This differs from the private70deg setting; no matched FPS claim. Main receipt
is docs/follow-camera-release-2026-11-03.md in the camera release worktree/main.
No private point producer or fixed-point shader is public. Do not repeat this
completed deployment or call the Earth performance regression solved.
