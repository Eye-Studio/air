# Native Shared Scene ABI Repair

This is a prerequisite to native staged frame execution, not native/browser
parity or a replacement for that requirement. Continues the full active goal
in platform-parity-goal.md and glossy-expansion-split-2026-10-25.md.

## Failure And Sources

The candidate native host allocated400B for FrameUniforms while the actual
shared ray-header.js declares31vec4 fields/496B. Native sphere packets used
12floats/48B while canonical Sphere includes prevCenterPad/16floats/64B. The
second sphere would therefore address unrelated fields and the full fixed-size
sphere array could not satisfy the GPU minimum binding size. Pipeline creation
without binding scene resources did not establish this contract.

`native/tools/scene-abi.mjs` derives FrameUniforms/Sphere/BoxPrim/LineLightPrim
members, sizes and strides from actual canonical WGSL. Current scope is strict
vec4f fields only; any unsupported type rejects instead of guessed alignment.
It handles nested WGSL comments/token separation, duplicates and Rust-symbol
collisions. `assemble-shaders.mjs` exports ray-scene-abi.json and .rs to the
selected output directory, alongside existing unchanged shader sources.

`native/build.rs` watches authored exporter source, then independently checks
every exported size/member name/offset against Naga's parsed structure layout.
It does not watch generated output. `native/src/constants.rs` includes generated
Rust; runtime sizes and field offsets no longer duplicate WGSL magic numbers.

`gfx/uniforms.rs` packs named generated slots, initializes the whole496B packet
and rejects any wrong slice length in release as well as debug. Existing100
words retain their former exact values. New previous-camera basis/position/FOV
are initialized, correspondence validity stays0, native rayYSign is+1. This is
NOT working motion history: no accepted previous-presented owner exists yet.
Character-shadow/orbital fields not supplied by this frontend remain explicit
zero initialization; no fake orbit or character implementation is claimed.

`scene/mod.rs` and `gfx/scene_buffers.rs` share generated primitive strides and
member offsets for spheres, boxes and finite line lights. Rebasing translates
current and previous sphere centers together; previous correspondence stays0
until a real history owner is integrated. Other material/radius fields do not
move. Explicit native scene bind layouts enforce generated minimum byte sizes
for the frame, fixed sphere array, boxes and lamps before drawing.

## Reproducible Evidence

- `node --test tests/native-scene-abi-export.test.mjs`:9PASS. Includes changed
  miniature layouts (not hardcoded current counts), malformed declarations,
  nested comments, Rust collisions and isolated actual assembler output.
- `cargo test --offline --manifest-path native/Cargo.toml --bin gl-native`:
  4PASS, no filtered cases. Covers two-sphere stride/rebasing/source immutability,
  complete finite frame initialization, native Y sign/invalid history and wrong
  length rejection. Frozen pre-change writer in gfx/fixtures is a test-only
  oracle; all100 existing words agree bit-for-bit for explicit and angle-derived
  camera bases. Oracle provenance:435dac0c uniforms.rs::write_uniforms.
- Full Node suite with AIR_WGSL_VALIDATOR:1338tests/1337PASS/1SKIP/0FAIL/10.34s.
  Existing21-stage shared shader/Naga and projection tests stay passing.
- `cargo run --offline --manifest-path native/Cargo.toml --bin scene-abi-probe
  -- vulkan`, then `-- dx12`: both PASS on RTX3060Ti. The probe invokes production
  native packers/SceneBuffers uploads, extracts exact shared WGSL structures,
  dispatches a real typed-read compute shader and compares1500 finite words
  bit-for-bit. An independent second-sphere center/radius witness passes. Both
  old400B-frame and old48B-sphere-array bind groups are rejected on both backends.
  This is actual resource/dispatch evidence, not an image or full render pass.

Cursor native-scene-abi-export-20261025-v1-85a4939e completed155.90s, candidate
435dac0c snapshot (not dirty-primary), three allowed files/no violations/7tests
reported. Coordinator reviewed/integrated, corrected nested-comment handling,
input/emission guards, added two tests, wired native consumers and executed
the independent Naga/Rust/Vulkan/DX12 evidence. No retries or other workers.

## Limits And Next Step

Native game still renders generated/ray.wgsl monolithically. Catalog21 stages
and repaired scene ABI do not imply staged dispatch/frame targets, actor,
water, terrain, settings or VR parity. Next: bind shared trace/direct/resolve
and continuation targets with this verified scene packet; execute actual
staged frames before replacing ordinary frontend ownership. Existing primary
dev/gl has a divergent advanced native implementation; review scoped sources
without overlaying its dirty checkout or importing stale shader contracts.

No desktop window opened or restarted, no new server. Stable HTTPS4173 kept.
Browser shader/runtime sources are unchanged by this native-only milestone;
the last public runtime remains6b27315a. Do not dispatch a duplicate web release
just to change its revision label. `cargo build --offline --manifest-path
native/Cargo.toml --bin gl-native` and checks for gl-native/scene-abi-probe pass
with existing dead-code warnings. Second unchanged check is Fresh gl-native,
0.24s, without a build-script rerun. Generated-output watch regression remains
fixed. The new executable is built locally but was not opened for visual QA.

Source milestoneb8f11446df3b288dc96a4a1771a31f4975cb91a7 pushed to main and
codex/rocket-world-release-20261025. Post-commit source audit is clean, npm build
passes. The deployment workflow excludes native/docs/tests-only changes; no
new web deployment is expected or needed for this commit.
