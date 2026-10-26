# Native Character Sun Visibility

## Defect And Implementation

The ordinary native astronaut received direct sun after only a binary planet
eclipse test. House walls, roof and sphere props could not occlude that light;
the actor was visibly sunlit inside the dark house. Browser host visibility
already includes those scene blockers in `engine/visibility.js`.

`native/src/scene/visibility.rs` now supplies scene-local f64 OBB slab queries,
finite-angular-size sphere coverage and the browser's smooth planetary limb
visibility. `native/src/gfx/native_character.rs` queries it at the authored
lighting anchor (feet + player radius +0.55*height) before uploading sun slot35.
The renderer passes the current physics sphere snapshot, not the original scene
centers. Present but partial or non-finite snapshots reject before visibility;
explicit None is reserved for static/no-gameplay callers and fixtures.

Camera blocker rays reuse the same native OBB slab kernel; their filtering,
inflation and pullback policy remain unchanged. Existing128case browser camera
oracle still passes. No new GPU pass, shader source, scene spawn or GI default
was introduced. Queries borrow existing data; no per-ray heap allocations.

This is a native CPU port of browser host visibility, NOT a single shared
browser/native kernel or per-vertex/full-mesh character lighting solution.
Character self-shadowing, terrain occlusion, linear-light local shadow parity
and whole-scene photometric parity remain open. Existing native ambient policy
is retained except its solar-dependent boost now vanishes with disabled sun.
Matching the browser visibility factor does not prove matching full lighting.

## Executed Evidence

- Native133PASS/24ignored; all-targets check and ordinary build PASS.
- Actual browser `EngineVisibility.createVisibility` and OBB intersection source
  execute through `native/tools/sun-visibility-oracle.mjs`.192 sun directions
  cover sphere penumbra, planet limb, box occlusion and clear rays, matching
  native within1e-10. The test requires dark, clear and partial-visibility values.
- Actual authored house roof blocks upward sun; ten meters above the roof the
  sun is visible; below-horizon sun remains blocked.1e12m translated house case
  remains blocked. A live sphere moved away restores sunlight despite its
  authored center still blocking; partial/NaN live snapshots reject.
- Opt-in production NativeCharacter preparation executed on RTX3060Ti DX12
  and Vulkan: slot35 inside0, outside36, sun disabled0; moving a live physics
  sphere into the solar ray restores0. Real shared character pipeline created
  and pose/BVH uploads executed, but this test does NOT draw/read back an image.
  Ordinary app capture is separate visual evidence.
- Ordinary final14452 DX12 windowed1280x800: actual Planet/Jolt scene reached all
  optional-ready groups and rendered an appropriately dark actor inside the
  still-dark house, no ERROR/panic/validation log. Screenshot:
  `docs/evidence/native-character-sun-visibility-2026-10-26/native-house-sun-occluded.png`.
  Earlier unoccluded baseline is in the previous follow-obstruction evidence.
  This is not a controlled FPS benchmark or complete lighting-parity capture.
  Returned final14452 to MENU and left OPEN. Previous10356 and interim26904
  closed only from observed menus for relinking. HTTPS15260/QA1570324445 MENU
  and public tab were untouched; no new tabs, servers or live worker remain.

```text
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt
cargo check --offline --manifest-path native/Cargo.toml --all-targets --features native-jolt
# Select WGPU_BACKEND=dx12 or vulkan:
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt production_character_uniforms_respect_house_occlusion_and_sun_toggle -- --ignored --nocapture
```

Ignored logs: `.air-agents/character-visibility-{all-tests,all-targets,build,dx12,vulkan}.log`
and `character-visibility-app.{out,err}.log`.

## Interior Lighting Diagnosis And Next Gates

Codex specialist Hooke01a17891-1d60-7742-88a4-6bda7e0f033c completed a read-only
bounded source review and was closed. No files/builds/GPU/delegation from worker;
wall time/token use not reported. Coordinator separately inspected sources and
implemented/tested the character fix. No paid worker retries.

Default Ray mode with Ambient Off has direct illumination only. The unused
`skyDiffuseLight` helper costs five scene rays and is not silently lost by shader
assembly. Existing `pathIndirect` costs four secondary rays and is gated by
Path mode, opaque hit<80m and zero line lights; default demand intentionally
does not compile/dispatch it. Enabling it everywhere is not a cheap fix.

Concrete remaining parity gap: native FrameState/ProFrameGraph support Path
demand, but native Settings/UI/renderer do not expose/forward a solver choice.
Next wire that existing bounded feature as explicit opt-in with readiness and
actual image/cost tests; do not claim it is general GI or enable it by default.
Longer-term efficient diffuse-sky/indirect transport remains a real goal gate,
not hidden constant fill. Other full-goal requirements remain unchanged.

This native-only milestone does not require a web redeployment. Verified public
runtime remains91e64074 (see docs/native-follow-obstruction-2026-10-26.md).
