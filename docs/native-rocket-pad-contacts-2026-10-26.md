# Native Rocket Pad Contacts

## Implementation

`native/src/physics/rocket-contacts.cpp` uses the pinned Jolt5 typed headers,
compiled with the existing JoltC ABI flags in `native/build.rs`. It owns source
convex hulls in a static compound, a dynamic translation-controlled vehicle and
a finite pad. No primitive cylinder or post-step floor clamp is substituted.
The current single-part rocket uses a conservative convex source envelope;
concave cavities and semantically separated stages are NOT represented.

`native/src/physics/rocket_contacts.rs` owns that helper and its parent JoltWorld.
The helper removes/destroys its bodies and listener before the parent's teardown.
Partial C++ construction uses RAII. Rust validates complete commands before
mutation and poisons the owner on update/output failures. Invalid commands do
not poison it. Pad dimensions and mass are caller inputs, not new game defaults.

Controlled attitude enables translation DOFs only, matching browser behavior.
Rocket gravity factor/damping/restitution are zero; friction0.8 and pad0.9,
source convex radius0.002m, pad half-thickness0.05m, CCD LinearCast/slop0.001m.
Jolt5 calls the manifold setting `mManifoldToleranceSq`: 0.001m is squared here.
The shared flight kernel alone owns propulsion, gravity and fuel. Each prepare
updates actual motion mass/inertia and authored-origin pose. Zero angular
velocity means origin and COM linear velocities agree; this is not free tumbling.
`touching` means a contact occurred DURING the step, not final overlap: lift may
return true while moving upward freely, exactly like the browser listener.

`native/src/physics/rocket_pad.rs` supplies exact-source deduplication with explicit
pivot, f64 body-relative -> local pad conversion, model-frame quaternion,
swept velocity and solver displacement/delta-velocity output. Orbital/high/finite
pad misses bypass Jolt before any f32 position conversion. It rejects detached
IDs until authored stage geometry exists. It does not perform its own orbit
integration. No scene/game dependency is introduced into the physics modules.

## Reproducible Evidence

`tools/rocket-contact-fixture.mjs` executes the real browser WASM Jolt with all
5382 source points from the actual9040triangle asset. Import is silent; CLI emits
JSON only, with seven fresh-owner cases: rest, downward,10000m/s CCD, lift, finite
pad miss,25degree source-support tilt and fuel-related mass change233000->100000kg.
`tests/rocket-contact-fixture.test.mjs`:5PASS, fresh runs deterministic.

Native `rocket_contacts_match_actual_browser_source` executes this independent
reference then runs native Jolt on identical inputs, checking touching and each
position/velocity component within0.003m/0.03m/s (not assumed bitwise across Jolt
versions). Native CCD stops atY22.49900055; vertical velocity -0.00097656m/s.
Additional tests cover source/frame/command admission, zero-time pose readback,
failure cleanup, quaternion branches and rotated pad coordinates at1e12m.

`native/src/scene/rocket_contact_tests.rs`, registered only by the application
test root, joins the actual shared RocketAuthoring/RocketFlight to the real
source hull/pad:600 gravity ticks settle to authored-pivot altitude22.5m,
120full-thrust ticks lift >5m, then a200km position bypass remains unchanged.
The joint test is deliberately not imported by scene-only or physics-only probes.

Commands (native launcher toolchain setup is required, see air-physics skill):

```text
node --test tests/rocket-contact-fixture.test.mjs
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt
cargo check --offline --manifest-path native/Cargo.toml --all-targets --features native-jolt
```

Final native106PASS/21ignored; all-target check PASS. Local logs:
`.air-agents/rocket-native-contacts-full.log` and `rocket-native-contacts-check.log`.
An initial parallel npm run failed six generated-file immutability tests because
Cargo regenerated shaders concurrently; run these acceptance commands serially.
Final serial `npm test`:1503total/1488PASS/15skip/0fail (15.19s), log
`.air-agents/rocket-native-contacts-node-final.log`.

## Limits And Next Integration

This is executable native physics, NOT ordinary Windows Rocket scene delivery.
Next wire game-owned fixed-step session, actorless warmup demand, menu entry,
the already verified rigid Pro pass, controls/follow/flame/smoke. The native
window, public browser flight and HTTPS server/dist were not restarted/replaced.
No image/FPS/new GPU acceptance or production deployment is claimed here.

Codex specialist Curie delivered only the bounded independent WASM fixture and
tests, reviewed/executed by coordinator, then closed. Earlier Cursor contact job
timed out without changes and was not retried. Coordinator owns typed native
bridge, Rust adapter, actual shared-flight integration test and acceptance.
All full-goal gates remain active, including staging/payload art, XR and water.
