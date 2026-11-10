# Disabled Solar Source Packet Contract

## Implementation

The source-enable setting previously gated direct surface/disk paths but left
positive solar power available to atmospheric scattering and observer glare.
The shared shader equations were not changed. Browser
`rhi/webgpu-uniforms.js::writeWebGPUUniforms` and native
`native/src/gfx/uniforms.rs::write_uniforms` now pack solar power as zero
unless enableSun is greater than0.5, matching the shader's source threshold.

This is a platform data-adapter contract, not separate browser/native lighting
implementations. Enabled packets preserve their original bits. Directions,
source-enable and atmosphere words are retained, as is authored settings power,
so re-enabling restores the prior power without darkening material parameters.
Density, atmospheric visibility and extinction do not switch off with the Sun.
No WGSL, uniform layout, render pass, sample count or GPU allocation was added.

Research `engine/render/sky-indirect-frame.mjs` now matches an off descriptor
against zero packed source power while retaining its authored source metadata.
That experimental host path is not part of the selected main runtime.

## Checks

Browser packet tests cover off0/boundary0.5/on1 and enabled legacy-byte identity.
The Windows worker added two native tests for exact threshold, enabled values,
author state, complete unaffected ABI words, atmosphere and toggle restoration.
Serial `cargo test --offline --manifest-path native/Cargo.toml --lib solar_packet_tests`
passed both in38.83s build time,28 existing warnings. This is not native-window
or Metal execution. Initial focused Node checks:18passed/0failed.

Actual RTX3060Ti D3D12 child26628 completed in0.636s with no GPU errors.
The fixture executes actual browser packing, scalar/resolved sky and the real
cooperative atmosphere kernel. Four rays in each of ground/orbit/vacuum cross
five input variants: previous off, corrected off, enabled zero power, corrected
on and previous on. Known colored background isolates source ownership without
depending on the procedural star population. Raw128word packets and compact
GPU inputs are retained.

Corrected off and enabled zero-power outputs are byte-identical for both kernels.
Enabled outputs remain byte-identical to the previous packet policy.
Ground retains all four nonzero extinction witnesses and twelve enabled-solar
scattering witnesses; off atmosphere emits zero RGB while retaining alpha.
Background survives source-disable and is extinguished by the existing medium.
The old-off maximum HDR sky differences are18.9916 ground and21.0208 orbit/vacuum
(the latter isolate observer glare). These are fixture values, not measured
brightness or performance of a game scene.

An initial harness child23996 failed its old-off witness because the harness
did not pass its legacy option to the packet helper. Corrected only that call;
old/fixed packets then differ as intended. Its failed artifacts remain in
`.air-agents/solar-source-toggle-gpu-20261110`. Do not count it as acceptance.

## Durable Evidence

`docs/evidence/solar-source-toggle-20261110/gpu.zip`:41056bytes,
SHA256 `8eae27f0c122e444f1beb927380c34b6932ad768d2bf17e88fa3fce76ba45b0c`.
The independent verifier checks source snapshots, actual factory bodies, packet
mapping, raw finite outputs, negative controls, extinction and enabled identity.
Tests reject a rehashed bright disabled atmosphere. Historical source oracles
retain their original hashes through exact reviewed inverses; no old archive is
repinned or described as newly executed.

## Limits

This corrects the source-disable contract, not the user's Sun-enabled sunrise
image or daytime stars. Chromatic RGB background transmission is a separate
open issue in `docs/sky-energy-contract-audit-2026-11-10.md`. No original-browser
image, whole-scene FPS, macOS/Metal or native-window acceptance is claimed.
Full-suite and publication results must be recorded before release acceptance.

## Selected Integration

Clean selected Node suite97332:3527tests/3485passed/42skipped/0failed,73.386s.
The selected main packet writer and all recorded shader factories independently
match the GPU capsule. No research-only sky field host is promoted.
Selected serial native test58642 also passed both packet tests after58.40s
build,29 existing warnings. Its generated shader validation is not a native
window, macOS or Metal execution result.
