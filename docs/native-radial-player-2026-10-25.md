# Native Planet Player: Radial Jolt

Supersedes the Lab-only gameplay limit in native-jolt-player-2026-10-25.md.
This is ordinary native Planet integration, not full browser/native parity.

## Ownership And Methods

`native/src/physics/jolt.rs` owns `PlanetBodyDesc` and explicit radial configuration
before body creation. Default flat mode remains unchanged. Radial bodies have
GravityFactor0; `step` applies mass times inverse-square acceleration through
actual Jolt AddForce, after f64 world-minus-body-center subtraction. `step_scene`
calls that same step path, never a second gravity integrator. Invalid configuration
fails; changing gravity mode on a populated world is rejected rather than leaving
stale generated contacts. Live surface magnitude still comes from SceneDesc.

Near the surface, Jolt owns a generated tangent OBB with Ground role3. It is not
rendered and never modifies player pose after solving. Its descriptor is retained
for support classification. It is omitted above 1000 m; actual 200 km test has no
fake planetary floor. This release policy differs from the older browser adapter's
40 m cutoff and is not full cross-platform policy parity. Terrain/DEM and ring
shell contacts are NOT integrated by this change.

Radial rebase/tangent refresh uses live player coordinates at100m displacement;
flat remains180m. Earth tangent curvature at100m is below1mm. This geometric bound
applies near the tracked player, not every prop out to the400m box extent or every
possible smaller planet. Authored static boxes exclude generated Ground from role
count/indexing. One static-body factory handles both. UserData player1/authored
roles survive rebase and the existing owned no-bounce listener remains active.

`native/src/player/gameplay.rs` uses the same controller and animation pipeline
for Lab and Planet. Spawn is placed once at the authored surface, then Jolt owns
all motion. Radial up drives input, jump, support-normal checks, animation vertical
speed, facing and feet. Every dynamic body result is finite-checked before frame
publication, not only the player. GPU inputs remain snapshots, not solver objects.

`camera.rs::follow_player` positions the rig, THEN applies camera clearance from
the planet or Lab floor. Previously the main host overwrote the earlier clearance,
allowing +60degree pitch to go underground. This clamp affects camera only.
`scene/planet.rs` authors collider roles and removes the erroneous extra global-Y
house translation; the authored radial house bottom now meets the surface.

## Checks

Use the launcher/toolchain commands in native-jolt-player-2026-10-25.md.
Feature-on suite:54PASS/7GPU ignored. Feature-off:42PASS/7ignored.
Actual Jolt tests cover tilted35degree latitude/40degree longitude, translated
1e12 center, anti-radial fall, jump energy, rest and preserved roles/velocity on
rebase. Adapter rest tolerance8mm is explicit, not a universal accuracy claim.

The ordinary GamePlayer test independently runs default23degree-latitude gameplay
at zero and(1e12,-1e12,1e12) translation: settled center error<4mm, jump rise
0.35..0.55m/no double jump, >120m sprint with actual rebase and final center/feet
error<5mm. Follow-camera pitch extremes and authored house bottom have tests.
Lab real contacts/controller/browser animation reference regressions still pass.

Actual windowed Vulkan/RTX3060Ti Planet opens with opaque animated actor and Jolt
steps advancing2262->4228->7945. Feet appear supported, C round-trip and menu exit
work. HUD76..77FPS at1280x800/pixelScale2/FOV120/exposure1 is an observation, not
GPU timestamp performance proof. Textures6.41s warm observation. A Space input was
sent but the screenshot arrived after landing: do not claim a captured jump apex
or held walking UI acceptance. Solver tests verify those dynamics independently.
No ERROR/panic/device-lost log entries; missing Vulkan validation layer is an
environment warning, so do not claim external Vulkan validation-layer coverage.

## Open Gates And Next Action

Visual inspection found black sky/atmosphere mismatch and apparent clipped/elliptic
parts of nearby spheres in native Planet. The latter is not yet isolated from
FOV120 projection and house occlusion; do not call it a proven intersection bug.
Inspect native/shared precise planetary intersection and atmosphere packet inputs
next, with narrower FOV/independent views; do not move props to hide a render error.
Independent Codex review also found polar tangent-basis discontinuity. Heading
transport across poles remains OPEN; the default-latitude test does not cover it.

Orbit shell/scene, terrain imagery/DEM, all native scene/settings parity, restitution
multipliers, water, XR, rocket and performance stay in the full active objective.
Native scene authoring is still not unified with all production browser factories.

Cursor job native-radial-adapter-20261025-v1-f2293897 completed279.819s/exit0,
one allowed file/no scope violations. Coordinator reviewed/refined generated-ground
ownership, configuration rejection, force entry point and static factory, and
integrated gameplay/tests/UI. Codex Hypatia read-only review found the camera
clearance bug (fixed/tested) and pole issue (open), then was closed. No paid retry.

Final binary rebuilt after force-entry/static-factory refactoring. Ordinary Planet
opened again: actor supported, Jolt3211steps, HUD78/textures6.38s; menu exit passed.
PID27556/window131072662 left MENU, logs native-radial-final-stderr.log. Old23548
closed intentionally for relink, not a crash. No shader edits or new browser tabs.
