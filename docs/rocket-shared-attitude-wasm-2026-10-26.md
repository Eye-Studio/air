# Shared Rocket Attitude In Browser

## Implementation

The ordinary browser host now injects the same Rust attitude controller used by
native GameRocket. No new rotation formula or orbit integrator was introduced.

- `physics_wasm/src/rocket_controls.rs`: authoritative attitude mathematics.
- `physics_wasm/src/rocket_controls_api.rs`: stateless WASM packet bridge,
  basis9 (forward/right/up), controls3 (pitch/yaw/throttle), output11 (basis,
  throttle, angular speed). Strict dimensions/finite admission; owned result.
- `engine/game/rocket-controls-kernel.mjs`: JS type/ownership adapter only.
  Rejects coercion, missing bindings, malformed output and nondefault basis
  tolerance. Rust retains range/orthogonality/handedness admission.
- `engine/game/rocket-flight-runtime.mjs`: injectable control step, validated
  before physics-owner construction; calls it at initialization, zero-time
  command admission and every fixed120Hz tick.
- `env/browser/rocket-world.mjs`: explicitly injects actual generated
  `step_rocket_attitude`; no missing-binding fallback to JS.
- `assets/physics/rocket-flight/`: rebuilt WASM and matching generated web glue.

The JS reference remains the runtime default for pure/fake-owner tests and an
independent comparison oracle. It is NOT the ordinary browser host's controller.
The real-WASM session test and runtime verifier now explicitly inject Rust too.
Output vectors are independent frozen JS objects, never views into WASM memory.
Position/velocity passthrough is copied, not integrated by this adapter.

## Reproduce

```text
cargo build --offline --manifest-path physics_wasm/Cargo.toml --release --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-name rocket-flight --out-dir assets/physics/rocket-flight physics_wasm/target/wasm32-unknown-unknown/release/physics_wasm.wasm
cargo test --offline --manifest-path physics_wasm/Cargo.toml
node tools/verify-rocket-wasm.mjs assets/physics/rocket-flight
node tools/verify-rocket-runtime.mjs assets/physics/rocket-flight
npm test
npm run build
```

Use wasm-bindgen0.2.125, matching Cargo.lock. This machine's cached executable:
`C:/Users/f-sai/AppData/Local/.wasm-pack/wasm-bindgen-79e3c552d55f9e3d/wasm-bindgen.exe`.
The authoritative current crate also exposes its existing orbital-shell API;
generated WASM111555bytes versus old58206bytes. Export availability does not
instantiate an orbital mesh or another physics owner. No binary-size/FPS gain
is claimed, and no unrelated source modules were removed to trim the binary.

## Executed Evidence

- Rust41PASS, including six new strict ABI/ownership/direct-kernel tests.
- Actual built WASM:1024 mixed commands vs independent JS reference within1e-12;
  malformed/nonfinite/coerced inputs, missing binding, malformed output,
  immutable ownership and invalid-command accepted-state preservation tested.
- ABI verifier50assertionsPASS; fixed-step real-WASM runtime11assertionsPASS.
- Full Node1493PASS15skip/1508total, including actual Jolt/source-mesh/browser
  host tests. RHI stubs in host tests are NOT real GPU pipelines.
- Production web build PASS; local dist intentionally rebuilt. Existing HTTPS
  server preserved; no additional server, browser tab or native process started.
- One bounded Codex specialist implemented only the two Rust bridge files;
  coordinator reviewed, integrated JS, rebuilt actual WASM and ran all gates.

Ignored logs: `.air-agents/rocket-attitude-tests.log` and
`.air-agents/rocket-attitude-build.log`. Native16032 remains windowed MENU;
public1570324372 and local QA1570324445 remain menus.

## Limits

No fresh browser GPU/image/FPS or native launch check was performed in this
milestone. Existing native controller mathematics were not changed. Branch
commit/push does not establish a main/public deployment. Rocket stages/payload,
native flame/smoke, rigid RT/XR and all full-goal acceptance gates remain open.
