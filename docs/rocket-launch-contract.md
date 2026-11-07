# Rocket Launch Scene Contract

## Exhaust And Persistent Smoke Acceptance (2026-11-07)

User requirement, NOT delivered: exhaust should appear dazzling, especially
at night, illuminate nearby surfaces, and illuminate dense atmospheric smoke
that remains in billows well after the rocket passes.

Current implementation is bounded billboard coverage in
`shaders/webgpu/rocket-plume.mjs`, fed by shared Rust state in
`physics_wasm/src/rocket_plume.rs`. The documented default smoke lifetime is
6 seconds, with 192 smoke particles. HDR billboard emission does not itself
inject a light into surface transport. This baseline does not satisfy the
new requirement; increasing emission or particle count alone is insufficient.

Required integration gates:

- Author exhaust radiance and local light power together in shared effect
  data. Consume the light through the common lighting layer, not a browser-only
  brightness overlay or one new light per smoke particle. Engine cutoff must
  remove active exhaust lighting immediately while existing smoke persists.
- Preserve linear HDR until exposure/optics/output. Judge glare in matched
  day/night exposure tests; apparent brightness is exposure-dependent, not an
  instruction to equal the Sun's physical luminosity or white out every view.
- Advect emitted smoke in the world frame with wind and buoyancy. Enforce
  bounded storage, conservative aggregation/LOD, expiry and bounded pixel work;
  longer persistence must not mean unbounded simulation or transparent overdraw.
- Derive opacity from optical depth, with extinction and in-scattering from
  exhaust and environmental light. Dense overlapping billows should obscure
  the background without arbitrary flat opaque sprites. Account for attenuation
  inside smoke, rather than adding flame color uniformly to every puff.
- No new smoke emission in vacuum. Existing smoke follows its own lifetime;
  floating-origin changes must not move an emitted trail with the rocket.
- Validate moving launch/cutoff, atmosphere/vacuum, wind, day/night, near/far
  cameras, occlusion and browser/native agreement. Record CPU/GPU pass time,
  peak storage and sustained-flight cost against effects disabled. No new
  shader demand or allocation in scenes without rocket effects.

Status: source audit and acceptance recorded only. No new visual, runtime,
performance or deployment acceptance is claimed for these requirements.

Follow-camera addition2026-10-25: docs/rocket-follow-camera-2026-10-25.md.
Ordinary web Rocket now has a selectable active-vehicle follow view with mouse
orbit and40..2000m distance. Local actual climb checked; native/staging/mission
gates below remain open.

User2026-10-25: use the new rocket archive, add a scene with controllable thrust,
flame, smoke only in atmosphere, limited-rate arrow steering, stage-separation
buttons, and the Soyuz payload coasting in orbit after a successful launch.
This contract records requirements, not delivered gameplay.

Current experimental flight integration: docs/rocket-flight-lab-2026-10-25.md.
Real fixed-step WASM flight + source mesh + bounded flame/smoke now run in a QA
host. This does not close ordinary scene/native/contact/stage-art/mission gates.

## Current Implementation Evidence

`physics_wasm/src/launch_vehicle.rs` is a dependency-free shared Rust kernel,
registered by `physics_wasm/src/lib.rs`. Configurable central body, parallel
components, stable nonzero component IDs, f64 inertial translation, inverse-square
gravity, midpoint-mass burn, second-order kick/drift/kick and split constant-density
quadratic drag. Maximum64 components,64 substeps,1s call and50ms substep; rejected
steps leave input state unchanged. Separation specifies relative debris/remainder
velocity and conserves centre-of-mass momentum. Engine effects keep vacuum flame
independent of atmospheric smoke. This is not a rendered effect or control binding.

Actual primary checks: `cargo test --offline --manifest-path physics_wasm/Cargo.toml
--lib -- --test-threads=1` gives23PASS/0FAIL/0FILTERED, including11 flight tests.
Clean main-based selected export:14PASS/0FAIL/0FILTERED (11new flight tests plus
3existing base-library tests), with offline/locked Cargo and actual wasm32 check
also passing. Primary contains additional unrelated orbital/water tests; do not
claim those are included in the clean14-test checkpoint. Flight source blob is
identical to tested primary; only one lib module-registration hunk is selected.
One full400km circular orbit stays within0.1m radial/return-position tolerances;
ideal rocket-equation fixture agrees within0.0001m/s. These are selected numerical
fixtures, not calibration of a real Soyuz or a whole launch. Actual WASM-target
`cargo check --offline --manifest-path physics_wasm/Cargo.toml --target
wasm32-unknown-unknown --lib` passes. The checkpoint above predates the adapter
and imported asset described below. No game/native scene, pad contact,
guidance/attitude, debris renderer or flame/smoke shader is connected yet.
Atmosphere is stationary exponential density with a
configured cutoff, drag isotropic/no Mach/lift/wind, thrust/Isp authored constants.

Cursor rocket-flight-core-20261025-fcaaa82f timed out302.579s with a source draft,
no completion report/tests. Coordinator integrated, corrected vacuum combustion,
stable IDs, relative separation velocity, unbounded timestep and low-order orbit
integration, then ran the actual checks above. Do not call worker executionPASS.

## Asset Gate

Locate the actual user-provided rocket archive before assigning model parts.
Inspect FBX/GLB hierarchy, materials/textures, units, up axis, nozzle anchors,
separable booster/core/upper-stage/payload nodes and license metadata. Do not
invent stage boundaries from mesh height or substitute primitives as final art.
Keep original archive/source assets and a reviewed authored vehicle manifest.
Visual model identity does not supply trustworthy mass/thrust/Isp parameters.

User transferred `C:\Users\f-sai\Downloads\rocket+3d+model.zip` from Mac.
Extracted source: `assets/models/rocket/`; provenance and SHA256 in its README.
Actual parser: one textured opaque mesh,9040triangles,165 exact-position connected
components, no animation/stage hierarchy. Four lateral body components can be
identified geometrically, but the central component spans nearly the whole height.
No independently identified Soyuz payload or license file. Do not invent them.

`tools/inspect-rigid-fbx.mjs` preserves triangle identities and analyzes hierarchy,
materials and exact-position connectivity without mutating seams. The data-only
`tools/cook-rigid-fbx.mjs` requires explicit units/up axis, bakes transforms and
inverse-transpose normals, corrects mirrored winding, preserves UV/material groups,
component triangle IDs and inherited visibility. Unsupported deformation,
attributes, partial draws and incomplete groups reject instead of silently losing
data. No Three renderer is introduced. Raw-scale1/Z-up QA packet under
`.air-agents/rocket-rigid-source-units-20261025.json` is NOT a calibrated SI model
or a connected runtime asset. Source is unchanged; physical scale/stage authoring
and actual texture/render acceptance remain open.

Reproducible importer checks: `node --test tests/rigid-fbx-cook.test.mjs
tests/rigid-fbx-inspection.test.mjs` gives14PASS/0FAIL/0SKIP. Actual source cook
reports1mesh/9040triangles/165components. Tests cover transformed/reflected normals,
UV preservation, source immutability, inherited visibility, material groups and
unsupported-data rejection; they do not substitute for a rendered model inspection.

## Shared Runtime Adapter

`physics_wasm/src/launch_vehicle_api.rs` exports owned `RocketFlight` to native
and wasm-bindgen. Packet layouts are documented at the constructor/snapshot.
Mutations validate before committing; separate returns an independently owned
coasting child while retaining mass/momentum. Strict numeric IDs reject fractional
JavaScript inputs. Snapshots/components are copies, not mutable WASM-memory views.
Current primary native library:28PASS, including5 adapter tests. Actual release
wasm32 binary plus wasm-bindgen0.2.125 web bindings verified in Node:
`node tools/verify-rocket-wasm.mjs .air-agents/rocket-wasm-api-20261025` gives
41 assertions PASS. This exercises real exported JS/WASM calls, including owned
snapshots, fuel, smoke/vacuum flame, staging/rollback and orbital diagnostics.
It is not browser rendering/native scene/contact acceptance. Generated QA bindings
remain ignored, not installed over the stable game or deployed.

## Layer Ownership

- Game authors central body, launch site, vehicle components/engine ignition
  groups, payload, controls, camera and objective. Parallel boosters/core must
  be representable, not forced into a serial-only stage model.
- Shared physics uses body-relative inertial f64 position/velocity, inverse-square
  gravity, mass/fuel/thrust/Isp in SI and bounded integration steps. Native and
  WASM consume one implementation, not two independent formulas.
- Jolt owns local pad/ground/part contacts when connected. Orbital coast is not
  a Jolt world at million-metre f32 coordinates. Coordinate transfer must preserve
  current velocity and orientation; no teleport, velocity reset or orbit snap.
- Render engine consumes actual mesh instances, transforms and engine effects.
  Do not add a separate Three.js renderer as a rocket-only game fork. FBXLoader
  may parse assets, but material/mesh drawing remains our renderer's job.
- Engine combustion state drives flame and sound; atmospheric density drives
  visible smoke/drag. Flame can exist in vacuum. External sound cannot propagate
  through vacuum; retain suit/contact audio routing requirements.

## Flight And Controls

Throttle affects only attached, ignited engines with remaining propellant.
Mass flow is T/(Isp*g0); validate finite units, prevent fuel becoming negative,
and stop exhausted engines. Every stage retains its own dry and propellant mass.
Arrow controls change attitude at a bounded rate, not position or velocity.
Do not limit total tilt so strongly that horizontal orbital acceleration becomes
impossible. Provide hold-thrust/keyboard controls and a visible throttle state.

Separation actions operate on authored components/groups. Detached parts retain
position/velocity and remaining mass/fuel, and continue independently. Internal
separation impulses conserve total momentum. Repeated detachment rejects; UI
buttons reflect availability, attachment, ignition and depletion state.

Crossing the atmosphere is not orbit. Show altitude, speed, propellant and
osculating periapsis/apoapsis. Bound energy with periapsis above the atmosphere
is an initial safe-orbit criterion under the authored central-body model.
A radial climb with insufficient horizontal speed must fall back. The payload
must keep coasting under gravity after engine cutoff and separation.

## Verification Gates

- Source/physics: parallel fuel burn, exhaustion, invalid-input rollback,
  separation mass/momentum, circular coast stability, radial suborbital and
  escape trajectories, atmosphere-dependent smoke. Numeric fixtures are not a
  launch-scene or real Soyuz validation.
- Actual browser and native: correct imported stages/materials, throttle flame,
  atmospheric smoke fading, arrow steering, local ground contacts, separation
  without mesh/physics mismatch, independent debris and final payload orbit.
- Matched performance/cold compilation: effects disabled mean no unused smoke/
  flame work, bounded particles and shared small shader passes. Measure full
  frames, not an isolated particle pass. Verify menu teardown and process budget.
- Publish a reasonably stable user-facing milestone and verify actual public
  revision after acceptance. No fake success from a ZIP listing or kernel tests.

Formula references consulted: NASA Glenn Specific Impulse and Ideal Rocket
Equation (simulation education, not real launch operations):
https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/specific-impulse/
https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/ideal-rocket-equation/
