---
name: air-world-scenes
description: "Develop Air game scenes (lab, orbit, Earth), planet-scale coordinates, orbital glass torus/ribs, spawn placement, collision, and free/third-person camera controls."
---

Rocket lazy Glass candidate: ../../docs/rocket-lazy-transmission-2026-11-16.md.
Idle UI says not-requested; pending/error retain opaque-fallback warning.
3 EN/RU testsPASS, no negative-demand rendering certificate. Existing QA sky
sweep found no visible glass: positive gate OPEN, do not repeat blind sweep.
Dry mono Rocket inherits Earth demand policy;49testsPASS, no changed WGSL.
Not yet live accepted/deployed. Preserve water/VR/compare/precision/opt-out gates.

Menu HUD invariant: `styles.css` hides `terrainDebugHud` with other scene HUDs
under `body.menu-mode`; removing menu mode restores visibility, without clearing
network errors. `tests/ground-menu-design.test.mjs` checks computed visibility
in both states. This is UI lifecycle coverage, not browser/GPU acceptance.

Rocket startup: ../../docs/rocket-pair-bootstrap-2026-11-11.md. OrdinaryRocket
nowuses existingprogressivepreview, QA/optouts and adaptivefieldpolicy unchanged.
Actualspecializedv3/32word preview includesrealmesh beforecore; fullfeatures
remainpending. Pair-bankfromstart candidateREJECTED bycanonicalactorcost,
despiteexactimages. Do not re-enable it fromfirst-preview evidence alone.

Denser cover: ../../docs/forest-grass-density-2026-11-10.md. Matched browser
CPU/GPU profile36tufts/m2, taller/wider blades; same32768instance/65536triangle
cap, one world-fixed tile/frame across all views. Shader/standard bytes unchanged;
actual near-depth gain and root/selected GPU parity, not whole-game/native FPS.

Dense forest cover: ../../docs/forest-grass-integration-2026-11-09.md. Fixed
8m terrain tiles, bounded2tile/frame streaming, F64 view-local selection,
distance-ranked real geometry. Shared height-only queries preserve triangle
interpolation. RU/EN toggle affects near instancing only; legacy sparse mesh
remains. Actual GPU/fog controls pass, ordinary game FPS/native grass open.

Rounded bark candidate: ../../docs/rounded-bark-and-night-light-2026-11-09.md.
Indexed8-sided smooth trunks, shared bakedPNG, repeat sampler, unchanged spawn/
colliders;3.62MiBmesh but2.67MiBatlas+mips, not total VRAM halving. Actual close/
wide GPU and native decode units pass; browser image/FPS/release gates separate.

Native forest capture: docs/native-forest-capture-2026-11-08.md. Actual shared
planet/trees/astronaut/fog Vulkan image now retained and CPU checked. Ordinary
window/controls/post/FPS still not accepted; first timing baseline unstable.

Native forest runtime route: docs/native-forest-integration-2026-11-08.md.
Menu/scene/sharedstaticmesh/astronaut/fog now wired; all624 Jolt trunks stay
out of rayboxes. No Earthmap/relief/water/plume loading. Native Jolt spawn/support
and actual isolated Vulkan fog pass; ordinary native image/controls/FPS still
OPEN. Fog owner is mono only; tree secondary shadows/LOD remain missing.

Shared native forest admission: docs/forest-native-authoring-2026-11-08.md.
Cargo exports the actual JS factory/rigid packing and all624 colliders; strict
Rust admission preserves F64 frames and rejects F32 size underflow. Shared fog
WGSL passes Naga/128B ABI. That admission checkpoint alone was NOT runtime
acceptance; the subsequent route above adds integration. Keep colliders separate
from MAX_BOXES32 and rigid uploads independent of rocket plume ownership.

Forest prototype: docs/forest-prototype-2026-11-08.md. Browserregistration and
LANbuild now exist:624trees/one46000tri mergedmesh, sharedtrunkcolliders,
astronaut/free, localfog afterraster beforeoptics. No Earth imagery/detailIO.
ActualisolatedGPUimage is NOT ordinarybrowser/planet/native/FPS acceptance.
Secondarytreevisibility/shadows, realisticfoliage/LOD andfoglighting remainOPEN.
Atmosphere toggle disablesfog. Keep next ordinary/native acceptance explicit.
Scene defaults/contact follow-up: docs/forest-contacts-settings-2026-11-08.md.
Temporary Lab DOM overrides restoreonclose, except explicit userinput; don't
turn globallydisabled Atmosphere on merely to make fog visible. Actual installed
Jolt checks selected forest contacts/rebases with runtime.36m sphere proxy.

Geographic first-turn basis: docs/geographic-camera-handedness-2026-11-04.md.
ENU east is NOT the engine's authored optical right: geographic view now uses
-east to match forward cross right = up. Old basis mirrored on first effective
turn. Preserve world ENU/positions and global controls;25lat/pitch regressions
and actual before/after GPU basis witnesses cover this scoped fix, not HDR/FPS
or native parity. Published3abd25272: CI41725523316SUCCESS, independent HTTPS
revision/bundle/UI hashes and actual reloaded menu/errors0 verified. No new
world-data cook or public scene-FPS/optics acceptance; don't rerun this fix.
Normal local HTTPS4173 also verifies the same3abd runtime; prior dirty generated
entrypoints backed up, source/geodata/server untouched. See receipt, not a QA
slot alone, when checking LAN/public coherence.

Live cohort packet transition verified: docs/cohort-live-camera-qa-2026-10-31.md.
Actual one-owner v3->v4->v3 and retirement pass; full capability stays absorbing.
Upgrade still took516.9s: NOT fast startup/foreground FPS/continuous-flight or
visual quality acceptance. Do not rerun unchanged fixed C/R/C or this QA gate.

Live cohort camera QA: docs/cohort-live-camera-qa-2026-10-31.md. Explicit loopback
waypoint controls share normal geographic free-camera application, preserve actor/
RHI, zero velocity and reset history. Source tests14PASS; live packet3->4->3
and owner/error/retirement gate PASS, visual quality remains OPEN. Returnlon.05 crosses hysteresis;
sourcefull may remain absorbing. Canonical tools/qa observer forwards options.

# Air World Scenes

Forest scaling source inventory:
../../docs/forest-detail-scaling-baseline-2026-11-13.md. Existing grass tile
instancing/density LOD is distinct from missing tree hierarchy in the traced
selected path. Do not claim virtual geometry exists or rebuild grass blindly;
offscreen shadow/reflection contributors require separate visibility policies.

Fuller dense grass: ../../docs/rocket-smoke-fuller-grass-2026-11-10.md.
22..65cm height/4.5..9cm half-width at unchanged36tufts/m2,32768instance and
65536triangle caps; expand conservative tile bounds too. Standard profile RNG
and bytes unchanged. Actual forest fixture covers more near pixels; not game FPS.

Grass/ground integration: ../../docs/forest-ground-2026-11-09.md. Seeded authored
triangle field feeds rendering/Jolt/spawn/trunks/grass. Browser forest opts into
coverage-aware exterior planet support,24/30m interest and immutable revision;
native schema2 uses same terrain packet. Actual boundary walking tests pass,
not ordinary image/FPS or geometry tree shadows. No satellite data in this field.

Dry forest candidate: ../../docs/forest-dry-solar-2026-11-09.md. Shared1088 tall
bare trunks/52224tris/3264 physics bounds, fog2.5xdensity. Actual isolated
mesh/fog GPU+Jolt checks pass; tree shadows/grass/ground bumps and ordinary
image/FPS are OPEN. Historical624-tree captures are not new-scene acceptance.

Fog/forest anchor precision: `../../docs/local-fog-frame-precision-2026-11-09.md`.
Pack fog as (renderOrigin-center)+localCamera and static meshes as
(anchor-renderOrigin)-localCamera before F32. Never add a small camera offset
to a huge global anchor first. Pure fog packet validation precedes allocation;
host arithmetic tests are not new GPU/ordinary-image or FPS acceptance.
Fog owner resize retirement must follow actual submit/discard, never schedule
a queue fence while the encoder still holds unsubmitted texture references.

Forest boundary contract: local fog density fades smoothly from its core to
the ellipsoid edge; visibility is exp(-integrated extinction) along each ray,
not a global camera-inside switch. Leaving the forest clears open directions
gradually but still obscures views through the forest. The100m/1% target applies
to paths inside the dense core, not every edge path. See
`../../docs/local-fog-relief-deadline-2026-11-08.md` and
`../../docs/orbital-geometry-absence-2026-11-08.md` for first-frame admission.
`tests/local-fog-volume.test.mjs` also sweeps a fixed exterior target across the
boundary at25cm intervals, checks monotonic bounded changes, and confirms that
moving outside does not clear the inward view. This is CPU extinction coverage,
not full-scene lighting or visual/FPS acceptance.

Manual-focus demand: docs/disabled-feature-demand-2026-11-06.md. Only automatic
focus scans scene intersections; shared forward/character visibility preparation
must remain outside the guard. Preserve re-enable smoothing, cap/hidden player,
fallback and min distance. Actual block VM tests, not measured GPU/FPS evidence.

Shared native touch: docs/native-touch-main-2026-11-06.md. touch.rs pure
logical-point reducer -> input.rs frozen role/sequence ownership -> existing
GamePlayer/Jolt and camera paths; no separate mobile simulation. Admit before
egui, drain look once before simulation, preserve ownership across modal reset
but retire on focus loss. Actual Android emulator movement/look/jump/free
ascent/settings verified; simultaneous fingers, landscape, physical ARM64,
iOS, native menu design and performance remain separate open gates.

Published camera e7cffe995: docs/follow-camera-release-2026-11-03.md.
Rotate/clamp before boom/view/interest/autofocus; no late basis replacement.
Height offset is height*.5-radius from BODY centre. Native build exports rig/
dimensions from actual EnginePlayer, not copied formulas; asset-height parity
is still open. Never force a boom through blockers. Helmet-filling images alone
do not prove contraction: live prior boom was clear. Public Lab framing/errors
checked; Earth FPS, native GUI and obstructed-view quality remain separate.

Idle free-camera invariance: docs/free-camera-idle-release-2026-11-03.md.
Zero/subthreshold rotation must leave basis values/references untouched; real
turns still normalize at the existing1e-8threshold. Explicit orthonormalization
is the repair API. Do not hide drift with approximate renderer cache keys.
This release does not activate the private point-depth renderer or prove FPS.
Main2a092654/deploy41588488359 SUCCESS; exact public HTTPS revision, entrypoints,
bundles and UI assets verified. No unchanged redeploy/network-test notification.

Follow-camera prop sweep: docs/follow-camera-prop-sweep-2026-10-29.md. Browser
slot0 is the followed player; native export removes it, so native slot0 is a
prop. Sweep inflated nonplayer spheres only from outside anchors; enclosing
spheres must not pull a clear eye to their exit root. Preserve32-slot render
limits and actual-source cross-host oracle; runtime/image gates stay separate.

Scene URL ownership: docs/scene-menu-location-isolation-2026-10-29.md. Explicit
GROUND menu selection exits fixed QA; non-Earth targets discard spawnLat/Lon
and geoLat/Lon/Height/Sun, while Earth keeps its authored location. Preserve
strict parsing, unrelated flags/hash and teardown ordering. Public13b Earth ->
Lab Boot failed was actually reproduced; fixed-route GPU acceptance is separate.

Geographic free-view QA: `docs/planet-imagery-window-2026-10-26.md` and
`env/browser/geographic-view.mjs`. Explicit geoLat/geoLon/geoHeight sets f64
north-up camera, not actor teleport or collider activation. geoSun=1 controls
QA daylight; normal coordinates alone must preserve existing lighting.

Native follow OBB parity/public controls release:
docs/native-follow-obstruction-2026-10-26.md. camera/blockers.rs implements
browser radius0.18/pullback/push-out against local authored OBBs; desired rig
matches web.129nativePASS/128actual JS-source oracle cases, alltargets/DX12 pass.
Both hosts start in dark house: NOT fixed by OBB port. Keep indoor light,
short-wall blocker heuristic, native terrain sweep and shared-kernel work open.
Runtime91e64074 actually deployed/HTTPS+exact Rocket assets verified.

Shared Rocket controls/real DEM inputs: docs/rocket-controls-dem-2026-10-26.md.
W/S lever40%/s, min5%, E toggles remembered demand without pausing coast; original
authored-capacity debug refill retains pose/velocity/time and detached ownership.
Single E button replaces jargon cutoff; stages disabled with actual reason.
Native Earth/Rocket now share loaded DEM/factory/mission, not missing terrainPatch.
Initial363.82m parity closes the prior25m-site mismatch, NOT global world parity.
Native Planet initial view remains blocked in authored house; DEM data acceptance
does not prove camera wall clearance. Port actual obstruction policy, do not
move spawn or fake height. Runtime91e64074 main/CI40332793931 live; see handoff.

Rocket flame/smoke now connected in ordinary native and web via common Rust
visual state and same WGSL: docs/rocket-shared-plume-2026-10-26.md. Follow flight,
cutoff, images/errors and actual DX12/Vulkan gates pass; shader row rocketPlume.
Shared-site terrain discrepancy remains (web~364m vs native25m); do not claim
complete scene parity. Stages/payload/native rigid ray visibility/XR remain open.

Rocket browser controls now consume common Rust via actual WASM packet adapter:
docs/rocket-shared-attitude-wasm-2026-10-26.md. Production host injects the Rust
step explicitly, never silently falls back;1024command/reference1e-12 and real
session/Jolt/host tests pass. Current native compiler policy is covered by
docs/native-dxc-policy-2026-10-26.md, superseding the FXC-next notes below.
No fresh browser image/FPS or full Rocket parity claim for the controls bridge.

Ordinary native Rocket: docs/native-rocket-gameplay-2026-10-26.md. Menu ->
GameRocket120Hz/shared kernel/source Jolt pad -> exact rigid Pro model/atlas,
thrust/tilt/free/follow(C)/distance/status now connected. Actual DX12 launch to
110km and Vulkan model/C toggle/menu checked; final13324 Vulkan WINDOWED MENU.
111nativePASS22ignored/1488NodePASS15skip. Flame/smoke/staging/Rocket ray shadows/
reflections/XR and Rust controls consumption by web remain OPEN, not full parity.
Next fix ordinary DX12 FXC compiler bottleneck (30..47s vs Vulkan~0.1s rows).

Native actorless integration API: docs/native-actor-demand-2026-10-26.md.
load_scene_with_actors(SceneActors::None) excludes actual character work; complete
request is the worker/readiness key, not shader profile alone. Existing load_scene
keeps astronaut behavior. Actual background loader/Pro frame tests pass on both
backends; ordinary Rocket now uses SceneActors::Rocket, not a hidden loaded actor.

Native Rocket pad: docs/native-rocket-pad-contacts-2026-10-26.md. Actual Jolt5
source envelope + f64 pad/impulse adapter executes shared flight at120Hz in the
joint integration test; no manual floor clamp.106nativePASS/21ignored. Still
need ordinary native session/actorless warmup/menu/rigid rendering/controls/follow/
FX. Physics acceptance is not scene delivery; no native image/FPS claim here.

Shared Rocket authoring: docs/rocket-shared-authoring-2026-10-26.md. Web host
and native build import same mission data: body-relative f64 state/propulsion,
120Hz step, render/contact pivot/nozzles/assets/site/camera. Native strict import
uses existing RocketFlight; actual WASM/Jolt host tests pass. Ordinary native
menu/game/contacts/follow are now covered above; flame/smoke/stages remain open.

Shared Lab authoring: docs/native-lab-authoring-2026-10-26.md. Actual browser
factory -> local wrapper1/common geometry2 -> strict native import;8boxes,
2emitters,31prop slots and authored player spawn. Common Jolt metadata path
replaces Lab constants. Preserve dormant slots; activation is a separate contract.
Actual DX12 readiness/image/free toggle/menu checked; linear-light shadow
silhouette multiplicity remains visibly OPEN, not fixed by scene parity.

Authored Planet/Lake physics: docs/native-authored-prop-physics-2026-10-26.md.
Shared geometry schema2 adds parallel game-only contact/mass arrays; exclude
player with same index order, reject count mismatch before native zip. Orbit
empty; Lab is now covered by the newer shared-authoring milestone above.
Render primitive ABI remains unchanged; see actual Jolt gates.

Native Lake entry: docs/native-lake-gameplay-2026-10-26.md. Actual shared Lake
factory/packer export, authored dry spawn, WorldWater upload/per-view rebase,
Jolt packed triangle bottom, terrain-aware free/follow cameras and world weather.
87nativePASS; ordinary DX12 image/readiness checked, not full optical/FPS parity.

Shared native Planet authoring: docs/native-planet-authoring-2026-10-26.md.
Actual JS factory -> build-time local f64 JSON -> validated native geometry;
31nonplayer spheres/13house parts now replace hand-authored5props/solidbox.
Renderer/Jolt use same imported geometry, no silent truncation. Lake/terrain/
physical material values and Lab authoring parity remain open.

Native scene dependency gate: docs/native-scene-layering-2026-10-25.md. Authored
dimensions live in scene/player_shape.rs; pure third-person rig in camera.rs.
Scene/camera must not import live PlayerController/Jolt. CheckOnly now builds
all binary/test targets; game-only success previously hid three broken probes.

Native ordinary Orbit: docs/native-orbit-gameplay-2026-10-25.md. Build-exported
browser dimensions/spawn, actual hollow-shell Jolt contacts, radial player and
C free/follow now run from menu. Preserve browser spawn arithmetic ordering at
1e12m, not only algebraic equivalence. Distant-rib quality/FPS and three rotating
rings remain open; tests do not establish complete visual contact acceptance.

Native Planet gameplay: docs/native-radial-player-2026-10-25.md supersedes the
Lab-only limit below. Local radial up controls movement/animation/camera; apply
camera clearance AFTER rig placement. Polar heading and native atmosphere/prop
intersection defects remain explicit gates; no orbit-shell acceptance yet.

Native Lab gameplay: docs/native-jolt-player-2026-10-25.md. Actual fixed-step
Jolt player/animated snapshot, WASD/Shift/Space and C follow/free without rebuild.
No radial planet/orbit gameplay acceptance; never apply Lab +Y gravity there.

Rocket follow view: docs/rocket-follow-camera-2026-10-25.md. Pure ABI1 active-
vehicle f64 target/eye; use requested free-camera basis to orbit, not a lagging
velocity chase. Publish eye before audio/autofocus/view packing. No hidden free
velocity while following; retain eye on exit and reset temporal history on mode
switch. Ordinary web host tested; native rocket/staging/VR remain open.

Native orbital packing: docs/native-scene-profiles-2026-10-25.md. Zero orbital
basis caused false foreground ring hits in an actual world GPU fixture. Supply
radial basis/major-radius difference/axial/rib phase from f64 camera/body data
before f32 downcast;24 root iterations/3 nearby ribs. Keep coverage.w separate.
World witnesses went0->72; not an ordinary native window/parity acceptance.

Ordinary experimental Rocket menu port: docs/rocket-menu-release-port-2026-10-25.md.
Earth environment plus owned mission session, not a QA-only entry. Staging,
native mission and foreground FPS remain open; do not infer public delivery.

Rocket live session: docs/rocket-live-world-2026-10-25.md. Game owns clock/pause,
host owns abortable controls, captured particles use accepted state and eye-local
f64 rebasing. Primary world image exists; mission/native/public/FPS remain open.

Production orbital dimension release: docs/orbit-production-dimensions-2026-10-24.md.
Published0258133 had render25m vs spawn/Jolt125m; do not offset the actor.
Correct radius125m/diameter250m, rib midpoint R-0.16/depth0.32m, no0.9/0.92
shrink. Build-time guard ties renderer to actual spawn/physics exports and
rejects drift before Docker publication.1093tests PASS/1GPUskip/local orbit
image/errors0/menuPASS; public delivery must be verified, not inferred from push.

Reproducible Lake QA: docs/direct-prepare-owned-stores-2026-10-10.md.
engine/scene.js accepts optional unsigned32 sceneSeed with per-call LCG reset;
all nine random draws per sphere use it. Default gameplay still uses Math.random.
engine/game/lake-scene.js forwards seed; browser passes0x414952 for precisionQA
only. Lab previously had seed while Lake did not; never claim that older Lake
images/timings were matched. tests/scene-qa-seed.test.mjs covers complete scene
data, seeds0/max/different values, reset, malformed seeds/default draws/forwarding.

Repository entry points: `engine/ring.js`, `engine/world.js`, `engine/game/`,
`engine/physics/`, `env/browser/app.js`, `index.html`,
`shaders/webgpu/ray-intersections.js`, `ray-scene.js`, `ray-shading.js`, and
`native/src/scene/`. The latter two shader names are under `shaders/webgpu/`.

The browser has `lab-room`, `orbit`, and `earth` locations. Native now has
lab/Earth/orbit scene wiring, not full feature parity. See `skills/feature-map.md`.
Keep scene factories as the source for `native/tools/export-planet-scene.mjs`
and `native/tools/export-orbit-contract.mjs` instead
of independent native constants. For solver policy read `skills/air-physics/SKILL.md`.
Scenes, levels, mechanics and asset references belong to the authored game;
solver lifecycle and generic simulation belong to the gameplay engine, not
scene-specific host loops. Follow `docs/engine-layer-contract.md` for these
boundaries and keep render descriptions free of live Jolt objects.

## Coordinates First

For GPS, latitude/longitude, terrain/photo assets and future Earth/Sun/Moon
frames read `skills/air-geospatial/SKILL.md` and `docs/world-geospatial.md`.
For substantial delegated tasks follow `docs/agent-workflow.md`; new workspace
tasks share the same one-Cursor-worker cost policy as goal continuations.

1. Define global planet coordinates, local simulation/render origin, local
   tangent frame, units, and time/spin convention. Keep CPU global positions
   precise and GPU nearby coordinates small.
2. Audit every reconstruction and subtraction, including secondary rays and
   depth buffers. Camera-relative uploads do not help if a shader immediately
   reconstructs huge positions and subtracts them again.
3. Use the same geometry parameters for rendering, collision, spawn, and camera
   constraints. Validate a signed inside/outside test at wall boundaries.

## Orbital Torus Requirement

The current requested ring is around the planet at about 200 km altitude,
with 250 m tube diameter (increased fivefold on 2026-10-01) and structural ribs
every 100 m. Treat these as
scene dimensions, not tolerances. Distinguish tube diameter from glass wall
thickness and centerline altitude from walkable-floor altitude; preserve or
clarify the chosen convention before changing it.

- Use one global shape definition with a near representation for interior detail
  and a far representation for the planet-wide silhouette. Maintain overlap and
  stable transitions instead of changing geometry identity with camera rounding.
- Index ribs in world arc length. The baseline nearby implementation intersects
  flat annuli around seven camera-selected indices; it is not volumetric ribs.
  Test looking straight up, edge-on, crossing an index boundary, and reversing.
- A hollow glass shell needs defined inner/outer surfaces and media. A solid
  torus or a single transparent sheet does not represent the same object.
- Verify spawn, feet, camera, and collision against the same tube cross-section.
  Check night-side sunlight occlusion by Earth independently of exposure.
- At long distances use screen-space error/coverage budgets rather than tracing
  every rib for every pixel. Keep nearby geometry stable and measurable.

## Gameplay Checks

Use the active physics adapter, not the requested UI label. The browser now has
a real local Jolt WASM body adapter; native has executable lab/Earth/orbit probes,
while browser orbital shell ownership remains a separate gap. Verify
readiness and actual solver execution rather than assuming selection means success.
Model-load `applyPhysicsProfile` must not teleport an airborne/orbital player
onto the planet or reset its velocity. Update hitbox properties, then repair
only actual surface penetration. `tests/player-profile-position.test.mjs`
covers translated planet/orbit and flat-world cases; the old unconditional
placement produced Height1.40m after an intended200km spawn.
For collision changes test high-speed
movement, jump apex, large spheres, wall/floor contact, and varying frame delta.

Test left/right controls in both free and third-person modes, with and without
Shift. Camera collision must not move through walls/floors, but ordinary
foreground props need not force the camera onto the player.

Use reproducible scene seeds, camera poses, and simulation time when evaluating
geometry or performance. Verify lab and Earth after changing shared coordinates.


Physical Android input/GPU attribution (2026-11-14):
[implementation and limits](../../docs/android-mobile-input-and-frame-cost-2026-11-14.md).
Android redraw owns simulation clock; bounded30 real-Jolt steps prevent dt>.25
input freeze, not GPU stalls. Canonical quality retained. Isolated dry Lab
record256 probe remains OFF; actual Metal image equality and Adreno reverse
control409->367ms do not mean playable FPS. Character-BVH omission is diagnostic
only; posed-tree CPU aggregate worsened11.6%, runtime topology unchanged.
