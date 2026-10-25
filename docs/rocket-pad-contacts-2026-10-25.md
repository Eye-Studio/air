# Rocket Pad Contacts

Continues the rocket launch contract, not complete mission/native/public acceptance.
Cursor's isolated draft was reviewed/repaired/promoted. Codex James independently
reviewed Jolt ownership/coordinate semantics; both findings fixed and tested.

## Methods And Invariants

- `physics_wasm/src/launch_vehicle_api.rs`: transactional
  `apply_contact_correction(displacement3,delta_velocity3)`, native/WASM one source.
  Only final position/velocity change; engine/fuel/direction/IDs are preserved.
  Resulting diagnostics validate before commit. Snapshot ABI stays1; runtime
  rejects stale bindings lacking the method.
- `engine/game/rocket-flight-runtime.mjs`: owned contact adapter after each120Hz
  Rust step. Invalid/partial solver results poison publication, no mixed-time
  parent/debris. Contacts can reject unauthored detached bodies.
- `engine/physics/rocket-contact-world.mjs`: zero-gravity local Jolt dynamic
  convex compound and512m-half-extent floor, CCD, zero damping/restitution and
  per-step mass update. Floor shape uses owned AddRef/Release even on failed
  body allocation. Binding getters return borrowed static values, NOT allocations.
  Pose/velocity both refer to authored origin, with omega-cross-COM conversion.
  Bounds:64parts/8192points per part/16384total, local4096m, dt<=1/30s,
  speed<=100km/s and angularspeed<=100rad/s. Explicitly configured speed ceiling
  avoids Jolt's default500m/s clamp.
- `engine/physics/rocket-pad-contacts.mjs`: f64 inertial-to-pad frame. Jolt drift
  velocity is Rust displacement/dt; apply solved displacement and impulse
  (solved velocity minus supplied drift) to Rust FINAL state. Never substitute
  drift velocity for the final kick or integrate gravity/thrust twice. Above or
  away from finite pad bypass Jolt; no-contact resultnull avoids f32 roundtrips.
- Source vertices are exact-deduplicated and translated by the renderer's same
  authored22.5m pivot. One conservative convex envelope contains ALL vertices,
  bridges booster concavities and is only for collision, NEVER visual/shadow art.
- Primary-only `env/browser/rocket-world.mjs` connects the pad to existing world
  RHI and reuses engine Jolt when ready. Coast/thrust QA buttons use same runtime.
  Pad follows launch-site height but a finite tangent plane is NOT global DEM
  collision or arbitrary re-entry. Source art scale remains authored49.98m,
  not calibrated real Soyuz.

## Evidence

`node --test tests/rocket-contact-world.test.mjs
tests/rocket-flight-runtime.test.mjs tests/rocket-pad-contacts.test.mjs`:
18PASS/0SKIP using actual Jolt1.1.0, packagedWASM and original mesh. Includes
600loaded support steps,8000m/s free drift, offset-COM rotation, eight injected
floor allocation failures/exactly-once release, imported rocket settling/lift/
fuel use,240controlled tilt steps with source penetration<10mm, and60s circular
orbit BITWISE identical with/without pad. Missing dependency FAILS, never skips.

Primary Rust29PASS/0filtered; clean selected Rust20PASS/0filtered. Actual selected
releasewasm32+wasm-bindgen0.2.125 rebuilt packaged bindings and same18Node tests
passed against that binary. API verifier50assertionsPASS; runtime11assertionsPASS.
Clean package excludes unrelated primary orbital/water exports.

Existing Chrome/localHTTPS4202 `/ground/?scene=earth&qa=planet-shadows&rocketWorld=1`:
textured rocket in planetary scene, initialCOM363.82m ->361.32m after1s coast,
speed0.04m/s; after1s thrust368.20m/13.84m/s/safeOrbitfalse. Consoleerrors0,
image inspected. Background1FPS/briefforeground11FPS is NOT performance acceptance.

## Limits

Attitude is explicitly actuator-controlled, translation-only Jolt DOFs. Contact
does not impart free tumbling; torque/gimbal/debris rotation need a shared attitude
contract, not discarded solver rotation. Stage/payload art and detached colliders,
ray BVH/shadows/reflections, world plume, ordinary mission/menu/input, native,
FPS and production gates remain open. Do not redefine the full goal around these
contact tests. Primary world host still needs deliberate clean port, not bulk
overlay onto the branch's older RHI/lifecycle.
