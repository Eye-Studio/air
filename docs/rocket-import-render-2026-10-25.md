# Rocket Import And Pose Bridge

Scope: real supplied mesh ingestion, owned native/WASM flight API, rigid surface
drawing and matching attitude. Not a playable launch scene or production release.
Full requirements remain in docs/rocket-launch-contract.md and platform-parity-goal.md.

## Implementation

- User FBX/4096-square atlas retained in assets/models/rocket, archive SHA256 in
  README. One mesh9040triangles/165 exact components, no semantic stages.
- tools/inspect-rigid-fbx.mjs and tools/cook-rigid-fbx.mjs: explicit units/axis,
  all UVs/source triangles/material groups, inverse-transpose normals/mirrored
  winding and inherited visibility. No new Three renderer; FBXLoader is data only.
- physics_wasm/src/launch_vehicle_api.rs: owned RocketFlight native/wasm-bindgen,
  transactional mutation, strict IDs, independent separated owners, copied ABI1.
- engine/game/rocket-flight-controls.mjs: bounded body-rate Rodrigues pitch/yaw,
  normalized diagonal input and stable right-handed basis through horizontal/down.
- engine/game/rocket-render-frame.mjs: Y-up mesh transform from SAME flight
  direction, explicit model mass-reference pivot, f64 render-origin subtraction
  before f32. Reject mismatched/mirrored/nonfinite orientation or f32 overflow.
- shaders/webgpu/rigid-surface.mjs + rhi/rigid-surface-pass.mjs: small linear opaque
  diffuse/GGX dielectric draw, supplied sRGB base texture, caller-owned encoder,
  color/depth/texture; private mesh handles and distinct per-view uniform guard.
  Caller waits GPU fence before releasing. Partial upload rolls back buffers.
  One material per draw; unsupported multi-material input rejects, never drops slots.

## Verification

Actual primary Rust library28PASS/0FAIL/0FILTERED, including5 API tests.
Clean selected main-based export:31NodePASS and19Rust libraryPASS, no filters,
ignores or skips. Actual offline/locked release wasm32 build + fresh generated
web bindings also pass all41 WASM assertions. Selected lib contains only the
two rocket registrations, not unrelated primary orbital/water changes.
Generated release WASM/web bindings:41 assertions PASS via
`node tools/verify-rocket-wasm.mjs .air-agents/rocket-wasm-api-20261025`.
Importer/cooker/pass/controls/render-frame tests31PASS/0FAIL/0SKIP:

```text
node --test tests/rigid-fbx-inspection.test.mjs tests/rigid-fbx-cook.test.mjs tests/rigid-surface-pass.test.mjs tests/rocket-flight-controls.test.mjs tests/rocket-render-frame.test.mjs
```

Actual HTTPS Chrome existing tab1570324372, tests/rocket-model-gpu.html:
original texture/mesh inspected at view angles30/210degrees. Real WebGPU shader
and render pipeline created in154.6ms first observed,30.6ms subsequent creation;
not a universal cold-compile guarantee or full scene FPS/GPU measurement.
Four5-degree pitch buttons update real WASM direction to
[0,0.9396926207859085,0.34202014332566877]; image visibly tilts20degrees, validation
errors empty. Source art remains opaque, no astronaut visor heuristics reused.
Captured console had no errors; two retained FBX warnings predate this page and
are not new pass diagnostics (page imports no FBXLoader).

QA generation (ignored outputs, source root HTTPS server required):

```text
node tools/cook-rigid-fbx.mjs assets/models/rocket/tripo_convert_c9d6735d-f4d1-4d25-98e6-b77bcef4dc24.fbx .air-agents/rocket-rigid-source-units-20261025.json 1 Z
cargo build --offline --manifest-path physics_wasm/Cargo.toml --target wasm32-unknown-unknown --release --lib
wasm-bindgen physics_wasm/target/wasm32-unknown-unknown/release/physics_wasm.wasm --target web --out-dir .air-agents/rocket-wasm-api-20261025 --out-name rocket-flight
```

wasm-bindgen0.2.125 official Windows release archive SHA256 verified before use:
ddf9edc68a1ad546932f8bb65e4346caeb916a4822477e2c5b3c25941cc38a76.
Cooker refuses overwrites; reuse existing valid packet or choose new output.

## Limits And Next

QA raw source scale1 is not established metres. Scene must author mass reference,
dimensions, engine/nozzle anchors and explicit real stage partitions/caps.
Central mesh spans whole height; connectivity is NOT stage identity. Supplied
asset does not identify a separate Soyuz craft under the fairing. No invented art.
Diffuse atlas is rendered, not calibrated PBR material reconstruction. Current
draw has authored roughness, direct sun/ambient only; no shadow/reflection/optical
post integration yet. It is not full native/browser graphics parity.
No ordinary-menu scene, launch contacts, flame, atmospheric smoke, debris drawing
or orbital mission UI connected. No main/public deployment or total FPS claim.
Cursor controls worker completed218.125s/exit0/two files; coordinator reviewed,
corrected radial/body-axis wording, bounded options and added negative tests.
