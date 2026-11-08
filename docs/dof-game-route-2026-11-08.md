# Optical Game Route

## Admission And Ownership

The browser app has an explicit localhost-only `opticalDof=1` QA route.
Example: `/ground/?qa=lab-front&opticalDof=1&framePerf=1&gpuPassPerf=1`.
It is not a default, production or Earth activation. The dry Lab, visible
character, mono view, enabled aperture and ray solver must be supported;
stereo/compare/frame generation/cloud/water/rigid/forced transport rejects.
Unsupported/preparing states preserve the ordinary raster path. Preparation
failures latch for that specification rather than retrying each frame.

`env/browser/optical-game.mjs` requests RHI preparation before character update,
then enables `prepareOpticalGeometry` before that update. The app snapshots only
after foreground and slot-admission gates, before CPU/GPU full-BVH preparation.
Full geometry is requested even with shadows Off. Optical ownership bypasses
both the legacy ray subset and raster-character preparation; ordinary Off
retains its existing paths. The presenter consumes the resulting opticalFrame.
Private character pose and planner metadata commit only after successful scene
submission; failures discard both. Menu teardown closes the controller.

The controller preserves monotonic generations and fresh 64-sample aperture
cycles, changing seed between cycles. Changing F32 optics or authored physical
transport cuts the appropriate epoch; exposure does not cut unexposed history.
Lab's world basis remains fixed: previous camera position is rebased through
F64 world coordinates into the current render origin instead of cutting every
camera-relative origin change. App transport identity uses authored world data,
not rebased box/light coordinates. It includes material and light policy changes.

`canPresent` currently matches the production RHI's default three-slot graph and
input owners. Busy/pending owners skip presentation before pose snapshot without
a GPU wait. If the RHI exposes configurable slot counts, propagate that admission
contract rather than retaining this fixed limit.

## Physical Support

### Packed Membership And History

The browser producer includes the actual selected sphere indices, authored
box/line indices and debug-hitbox world geometry in its transport identity. Hashing
only authored objects missed camera-distance culling: two packets could have
equal counts but different lamps or occluders, while incorrectly preserving
history. Membership is captured at the successful packing branches, including
capacity limits. It excludes rebased coordinates, so an ordinary render-origin
translation does not by itself invalidate accumulation. Authored light/material
changes retain their existing identity inputs. Debug hitbox position/radius
also participate because this generated sphere has no authored scene entry.

`tests/optical-app-route.test.mjs` executes the real packing/key fragments:
equal-count membership replacement cuts the key; a sub-threshold camera rebase
changes packed positions but not the key; debug-hitbox insertion cuts the key;
ordinary optical-Off creates no membership collection. This is CPU/VM evidence,
not an executed moving-Lab GPU acceptance. Independent review identified the
original defect before promotion.

The complete membership run passed 5,060 tests with 38 skips and no failures.
The final debug-position/radius extension passed all five app-route tests.
Shared shader assembly still passes; no shader source changed in this repair.
Implementation commit `32966e8b0` is pushed to `codex/packed-light-shadow-release`.
Its final web build passed in 149.3 seconds (`app.b1d782e68d.js`, unchanged
`character.def09f29ec.js`). This is a working-branch checkpoint, not a main
deployment or acceptance of the user's Earth/water bokeh image.
Trusted localhost HTTPS returned the new page and both bundles exactly matching
their disk SHA-256 hashes; the existing port-4173 listener still belongs to
PID 5772. No new server, browser window or terminal window was opened.

`engine/render/optical-scene-support.mjs` derives full posed-mesh current/prior
bounds in the current origin. It compares every F32 position word: equal AABBs
do not prove an unchanged pose. It reads actual packed sphere/OBB/line geometry,
emitter extents and clearance bounds. Every OBB face participates; exact
unoriented duplicates are removed. Too many distinct planes explicitly report
incompleteness. More than 16 finite emitters rejects, never silently truncates.
This CPU/F64 enclosure is NOT a portable shader-rounding certificate.

The existing reactive planner consumes those bounds and the previous submitted
camera. Unknown clearance, incomplete plane coverage and light-height overlap
remain explicit conservative FULL fallbacks. A character plus 32 moving spheres
also produces FULL with `dynamic-caster-work-limit`, not a missing caster or
exception. Dynamic directional shadows use explicit FULL until their bounded
support is qualified. FULL diagnostics and GPU packet agree. These conservative
fallbacks can still prevent useful accumulation during motion; dynamic quality
and performance remain open, not solved by this controller.

## Executed Evidence

`tools/optical-game-gpu.mjs` ran the real controller, production pose-history
helper, GPU character input owner, shared optical view and presentation on
D3D12. It generated 64 fresh static frames at 512x320 using the authenticated
94,800-triangle actor, actual textures, three spheres, a floor and a point lamp.
Every original indexed posed vertex agrees with the captured full BVH. First
frame FULL, all 63 warm frames non-FULL; all 64 aperture sequence indices used.
Both GPU retirement hooks finish before pose/planner commit. No validation or
uncaptured GPU errors; graph/input owned bytes return to zero after disposal.

Evidence: `docs/evidence/optical-game-cancel-safe-20261108`. Its shared parent
`optical-game-view-20261108` preserves the earlier immutable capture. Frames 1/16/64 contain
linear HDR, scene/focus readbacks and actual GPU display-transfer PNGs. Receipt
tests authenticate artifacts/current sources, regenerate all physical transport
stages/output, check finite pixels, unchanged central focus/depth/motion and zero
second-DOF/history metadata. All 26 captured WGSL modules pass Naga. The 512x320
image was inspected: filled blur rather than separated copies, visible noise.
Neither this image nor compile/job duration is a game-FPS/quality acceptance.
After adding the close-before-preparation guard, a fresh 64-frame GPU run again
passes. 64 of 66 artifacts are byte-identical/shared, including all captured
shader and image/readback bytes; only executed controller source/report differ.
The close-before-microtask CPU regression proves no late preparation starts.

Broad Node run: 5,055 pass, 38 skip, zero failures. Final controller/GPU receipt
checks: 13 pass, including the cancellation guard and immutable GPU archive.
The cancel-safe web build completed in 146.9 seconds. Its app and character
bundle hashes matched the files served over trusted localhost HTTPS (HTTP 200).
That served build predates the subsequent packed-membership repair; see the
membership build/test logs for the new producer's verification.
Original ordinary producer/upload/background/scene-teardown tests remain;
their extracted VM contexts now include explicit optical-Off state. Shared pass
assembly and offline Cargo check pass; existing warnings remain. Owned GPU jobs
exited. One hidden HTTPS server (PID 5772 at verification) intentionally remains,
serving `dist` on port 4173. Trusted TLS GETs to localhost and 192.168.2.80 return
200; served bundle hashes are checked against disk. Recheck the actual live
listener/process before reusing it, not merely this recorded PID.

The GPU tool uses a controlled renderer wrapper, static archived pose and point
lighting, NOT the complete browser app/RHI, real Lab lights or live animation.
Camera translation and policy changes have CPU/VM controls only; the GPU moving
case is explicitly unexecuted. Default game output, Earth/water/indirect, three
method semantics, native/XR, full support efficiency and original goal gates are
still OPEN. Browser Use is unavailable; no ordinary Chrome image/FPS claim and
no public promotion/deployment. Preserve `docs/platform-parity-goal.md`.

## Next Moving-Lab Blocker

Independent source review found a deterministic conservative reset in the
authored Lab: the fixture underside is y=12.20, while the finite-radius line
emitter spans y=[12.165,12.215] (center 12.19, radius .025). Its support AABB
crosses that receiver plane, so a moving caster reaches the planner's
`light-crosses-receiver` FULL fallback even when entirely below the fixture.
This is not a GPU observation or proof that other FULL reasons are absent.

A candidate safe rejection is to test the caster height interval against
`hull(0, lightHeightInterval)` BEFORE the crossing fallback. All segments from
the light to that infinite receiver plane remain in this hull; a caster
strictly outside cannot occlude them. Qualify with independent segment tests
and enumerate all actual Lab pairs before changing production planning.
Lamp end planes also cross emitter support and can still require finite-face
receiver domains. Do not simply ignore crossing planes or retain invalid
history; no aperture reduction, tolerance weakening or FULL suppression is
accepted. The height-hull rejection is now implemented and requalified in
`docs/dof-shadow-height-hull-2026-11-08.md`. Finite-face support remains open;
the new authored-Lab test explicitly proves whole-Lab FULL still occurs.
