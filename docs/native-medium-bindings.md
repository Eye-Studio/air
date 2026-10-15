# Native Terrain And Water Binding Contract

## Defect And Scope

Shared `shaders/webgpu/ray-header.js` declares group0 storage bindings16
terrainPatch and17 waterSurface. Native `gfx/pipelines.rs` previously stopped
at15. Cargo/Naga parsed the shader successfully but did not detect missing
host-layout entries. An actual Vulkan render-pipeline probe failed with
`ResourceBinding { group: 0, binding: 16 } ... Missing` before this fix.

`native/src/gfx/scene_buffers.rs` now owns two explicitly zero-initialized128B
storage headers; layout minimums and bind-group entries match the common
32-float packet headers. Existing uploads remain unchanged. These are disabled
domain headers, not capacity for an active terrain grid or simulated water.
No active terrain/water content is fabricated and browser rendering is unchanged.

## Reproduction

```text
node --test tests/native-medium-bindings.test.mjs
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native
cargo run --offline --manifest-path native/Cargo.toml --bin native-medium-bindings-probe -- vulkan
cargo run --offline --manifest-path native/Cargo.toml --bin native-medium-bindings-probe -- dx12
```

The headless probe imports the production SceneBuffers, scene textures, scene
bind-group factory and layout, renders one pixel and reads it from GPU memory.
It does NOT substitute a hand-authored host layout. A small fragment shader
checks all32 floats in each buffer, independent of full transport compilation.
Five consecutive GPU cases use the same resources: zero headers green, poison
terrain[31] red, poison water[31] blue, both magenta, restore both green. Distinct
channels also reject accidentally swapped binding identities. Validation error scopes
and pixel mismatches fail the command. Unknown backend names reject.

Actual RTX3060Ti Vulkan and DX12 both pass all5cases, no validation errors.
Raw selected .air-agents/native-medium-probe-{before,vulkan,dx12}.log.
Focused Node4/4; full1035 tests:1034PASS/0FAIL/1SKIP; offline app Cargo/NagaPASS
with nine existing warnings. Default native-Jolt is still absent in this selected
tree: this is a graphics contract check, not production physics parity.

## Limits

This validates real host binding/resource creation and disabled-header GPU reads,
not the full native transport pipeline, game scene appearance, Metal, active
terrain/water, resource streaming, optical correctness or frame performance.
The native monolithic transport and two-scene menu still lag browser architecture.
No web deployment is needed for this native-only change. Continue water work:
repeat-interface truncation and root-search exhaustion are NOT fixed here.

Cursor56c2 completed the exact3-file implementation task without violations.
Independent Codex Popper reviewed actual selected production/probe/test files:
no concrete correctness finding. Its symmetric-poison coverage limit was closed
by distinct red/blue identities and the fifth both-poison case; both real GPU
backends rerun PASS afterward. Reviewer did not independently rerun the probe.
