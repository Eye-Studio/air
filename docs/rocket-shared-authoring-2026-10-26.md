# Shared Rocket Mission Authoring

## One Game Specification

`engine/game/rocket-mission-spec.mjs` now authors the existing experimental
mission's body-relative f64 initial state, propulsion/components, aerodynamic
parameters, fixed120Hz step, angular-rate default, contact/render pivot, nozzle
anchors, asset mapping, launch/camera site offsets, FOV and follow distances.
These are the old web values, not newly calibrated Soyuz specifications.

The actual browser host `env/browser/rocket-world.mjs` consumes that packet
for its real WASM/Jolt owners, mesh/atlas, plume anchors and camera controls.
`env/browser/app.js` consumes the shared launch and free-camera site offsets
and the created mission's FOV. The runtime step and rigid model pivot also use
the shared definitions, rather than independent literals. Total initial contact
mass derives from component dry/fuel masses plus payload, not a second233000kg
default. Source geometry/physics formulas, stage membership and shaders are NOT
replaced or simplified by this extraction.

`rocketContactCloud(mesh,pivot)` now REQUIRES an explicit game-authored pivot.
The physics layer no longer silently assumes a22.5m game-model mass reference.
The contact world's existing finite pad extent is exported once and reused by
the pad-bypass condition and mission packet. Renderer/contact pivot equality is
an explicit native admission invariant, not a capsule/cylinder shadow proxy.

`native/tools/export-rocket-mission.mjs` evaluates actual EngineBodies/EngineScene
and invokes the SAME mission builder. Cargo exports `rocket-mission.json` to
OUT_DIR. The source body's gravity supplies mu, and all position/anchor/camera
values remain body-relative f64; signed zero is canonicalized by JSON transport.
Native `scene/rocket_authoring.rs` strictly imports version1 with owned data,
checks frame handedness, asset-path containment, contact/render agreement and
camera/step ranges, and constructs the existing shared Rust `RocketFlight` API.
Kernel validation is reused, not a second propulsion/orbit implementation.

## Executed Gates

- Shared-builder values compared against the previous actual web-host packet;
  generated native JSON compared against independent actual scene-frame inputs.
- Two real WASM flight owners (new packet and previous host construction) retain
  bit-identical snapshots/components after120powered steps. Fuel burns and height
  increases; this is not an end-to-end orbital mission.
- A1e12m body/world translation is subtracted before packing; offsets stay within
  the source f64 quantization bound0.3mm. No GPU precision claim is inferred.
- The ACTUAL `createRocketWorld` module runs in a JSDOM document with real Jolt
  and flight WASM. It loads the real mesh packet, toggles follow/distance UI and
  performs the real one-second manual powered step. RHI upload/draw APIs are
  controlled stubs: this is host/physics integration, NOT Chrome/GPU/image/FPS.
- Existing actual imported-mesh Jolt settle/lift/tilt and60s contact-free orbit
  bypass tests pass. Pivot omission now rejects instead of changing geometry.
- Native regular102PASS/21ignored/0fail9.51s, including shared initial-height/
  mass/fuel/lift and11malformed native-authoring mutations. These native flight
  checks do not use native Jolt Rocket contacts, which are still absent.
- Full Node1498total/1483PASS/15skip/0fail. Final all-target CheckOnly result is
  in `.air-agents/rocket-authoring-check-final.log`; existing warnings remain.

Reproduce `node --test tests/rocket-mission-spec.test.mjs
tests/rocket-pad-contacts.test.mjs tests/rocket-flight-runtime.test.mjs
tests/rocket-rigid-layer.test.mjs tests/rocket-follow-host.test.mjs` and the
existing `native/tools/run-native.ps1 -TestOnly/-CheckOnly` toolchain.
Local Node/native logs use `.air-agents/rocket-authoring-*-final.log`.

## Unfinished Ordinary Native Scene

No new Windows menu item or playable native launch is delivered here. The real
native model pass from `native-rigid-pro-2026-10-26.md` and this shared mission
packet are prerequisites. Native Jolt pad contacts, fixed-step game/session
owner, actorless warmup demand (not loading astronaut pipelines/textures),
ordinary scene/controls/follow, flame/smoke composition and runtime
acceptance remain required. Do not mark them done from constructor/GPU fixtures.
Stage/payload art limitations in `rocket-launch-contract.md` remain unchanged.

Cursor job `native-rocket-pad-20261026-v1-b40f5415` timed out300.89s with NO edits,
violations, completion report or accepted tests. No paid retry. Do not restart
it or infer an implemented contact adapter from the request/state files. The
coordinator continued the shared-data work rather than installing fake contacts.

Next critical path: implement the real native source-cloud Jolt pad owner and
connect the ordinary game. Include the existing typed pinned-Jolt bridge
`native/src/physics/player-settings.cpp` if needed; do not assume every required
Jolt API is exposed by joltc-sys or guess C++ memory offsets. Preserve COM/source
origin conventions, changing mass, controlled translation/CCD and contact-free
f64 orbital bypass. Avoid another isolated metadata-only gate as a substitute.

Native31596/window and user browser flights, dist and LAN HTTPS15260 were not
restarted or overwritten. No browser production build, fresh visual/GPU run or
public deployment occurred in this milestone. Full original goal remains ACTIVE.
