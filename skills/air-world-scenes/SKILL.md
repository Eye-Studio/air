---
name: air-world-scenes
description: "Develop Air game scenes (lab, orbit, Earth), planet-scale coordinates, orbital glass torus/ribs, spawn placement, collision, and free/third-person camera controls."
---

# Air World Scenes

Clean browser/native control integration:
docs/browser-native-control-checkpoint-2026-10-17.md. Sample orbit clock before
actor50ms cap; admit finite0..250ms, freeze QA/suspension, retain free/FOV clocks.
Clean web1084PASS/buildPASS, exact native integration325PASS/21ignored. Not live
visual smoothness/FPS or acceptance of unrelated native shader candidate changes.

Pitch contact: docs/orbit-pitch-contact-2026-10-16.md. Shared browser helper
stepOrbitPitch handles zero/cap/wall events; final clamp alone misses within-frame
reversal. Native mirror/parity evidence belongs to primary. Keep89deg bounds,
480deg/s^2 acceleration and140deg/s cap; yaw/free unaffected. CPU tests do not
prove live browser smoothness or site deployment.

Arrow camera: docs/orbit-camera-frame-release.md. Integrate angles before
position/basis; exact stepOrbitAxis splits acceleration/cap and exponentially
integrates release. Preserve signs/free mode;20..240FPS partition tests are not
live smoothness evidence. Hypatia source review found no actionable issue;
full1079tests/build pass. Sustained browser/frame-pacing acceptance stays open.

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
Keep scene factories as the source for `native/tools/export-scenes.mjs` instead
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
