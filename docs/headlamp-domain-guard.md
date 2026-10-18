# Headlamp Lens Domain Guard

The shared headlampSpotFactor in shaders/webgpu/ray-shading.js now clamps
edgeT to[0,1] before radialT=1-edgeT enters pow(radialT,1.12). Float32
normalize/dot may yield a cosine slightly above1 even when both directions
are normalized. The previous expression could therefore evaluate a negative
base to a fractional power and produce nonfinite illumination.

This is a physical domain invariant, not an arbitrary epsilon, altered lamp
profile or relaxed numerical comparison. No resources, passes, light/shadow
settings, render resolution or transport sampling are changed.

tests/headlamp-domain-guard.test.mjs is self-contained: it checks the actual
generated profile and demonstrates admissible float32 normalization overshoot
in an independent CPU model across4096directions. This model is not a claim
of bit-exact agreement with every GPU normalization implementation.

Development GPU evidence2026-10-18: the actual profile and real normalized
header callbacks were tested on4096forward directions14m from a light at origin,
cosOuter.75/radius.125. Vulkan and DX12 onRTX3060Ti reproduced both a negative
power base and nonfinite output from the legacy expression. The bounded profile
passed finite,0..1 and positive-radiance properties on both APIs. Entire input
and padding words were checked; reference expectations were logical physical
properties, not GPU-derived colors. Development archive:
headlamp-domain-20261018-minimal (GPU harness/artifacts are not part of this
small release). The release helper body must match that verified production
body before publication.

This release does not include experimental terminal splitting, new water
simulation or other unpublished engine changes. It does not claim faster
shader compilation, whole-scene RGB equivalence,100Hz,M4 or native-game parity.

## Release Validation

Clean source base25ab7c99b896b2cb284174828316a79ddabfdf38. Full suite1068PASS,
one explicitGPUskip,0FAIL; assembly and web build pass. Historical reflection
projection hashes are unchanged: the test reverses only the exact independently
tested clamp+comment before checking its old whole-source hashes. Any unrelated
source change still fails. Headlamp/profile plus actual normalized callbacks
match the GPU-verified development body byte-for-byte, combined SHA256:
aefde6acd35189b5e9cdfe4044ca726e40fd8ec9bfb9e99e1f874f679fb8189f.

Local build reused the unchanged WASM artifacts from the independently verified
HTTPS25ab7c99 release; wasm-pack was unavailable, so this is NOT a fresh local
physics compilation. JS SHA2567e0f3121f78e336ff686f3f37df2ad46fab54ccef5fe98185dca6e365c386ebf,
WASM SHA256382378dc8ed9523d2bc035f60110a87ddc56f591a1157bb9587d02a4ccf7d3d0.
CI retains its ordinary source-keyed WASM build/cache behavior.
