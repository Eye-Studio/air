# Native Shader Module Validation

## Method And Scope

native/tools/assemble-shaders.mjs emits validation-modules.txt from the SAME
PRO_RENDER_PASS_ORDER as browser/native shader assembly, plus monolithic,
post and blit. It accepts an optional output directory for isolated tests.
Standalone liquid-interface.wgsl is an incomplete helper, not a pipeline module.

native/build.rs now parses and validates all13 complete generated modules using
Naga24 before monolithic SPIR-V generation. Missing files, malformed WGSL and
validation errors abort the build with the module name. This does not validate
GPU bind groups, device-specific pipelines or runtime rendering.
Selected Cargo native-jolt is optional/off by default; no physics claim.

## Reproduction And Evidence

node --test tests/native-shader-validation.test.mjs
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native

Both PASS. Actual native/tools/validate-module-list.rs imports the build-script
validator, not a duplicate algorithm. Compile with rustc edition2021, the Cargo
build's Naga/bytemuck rlibs and dependency search path; set CARGO_MANIFEST_DIR
to the absolute native directory. Run the executable with native as its argument.
All13 modules PASS. The independent invalid fixture
tests/fixtures/native-shader-invalid.wgsl was placed as ray-direct.wgsl with a
one-module list; actual validator panics with process exit101 naming ray-direct.wgsl and f32/vec3
type mismatch. No production shader corruption or regeneration bypass.

Set AIR_NAGA_MODULE_VALIDATOR to that executable and rerun the Node test for
the reusable production-positive/invalid-Pro-negative gate. Without the variable
the two default tests cover assembly-list completeness and build-hook source,
not actual Naga execution. No hidden claim that npm test invokes Naga itself.

## Limits

Native/browser GPU image parity, actual pipeline validation, M4/RTX frame costs
and Jolt-default gameplay remain OPEN. Assembly and Naga gates are distinct.
