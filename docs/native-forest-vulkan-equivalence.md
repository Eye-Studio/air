# Native Forest Vulkan equivalence

Comparison: `45f5dfe6f` native port versus the verified QA Jolt capture on
Vulkan / RTX 3060 Ti at 640x400 with an identical fixed camera. Both captures
reported 3,264 trunk colliders, Jolt capacity 3,275, and zero wgpu validation
errors. SHA-256 matched for all 12 artifacts: PNG, raw HDR, depth, and material
for each of fog-off, fog-on, and fog-off-return.

To reproduce, initialize the native toolchain, set `AIR_GPU_BACKEND=vulkan`
and `AIR_FOREST_CAPTURE_OUT` to a distinct fresh directory in each checkout,
then run:

```text
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib native_forest_capture_gpu -- --ignored --nocapture
```

Compare the three output prefixes with SHA-256. The test also requires finite
depth, nonempty character/ground/tree coverage, unchanged geometry depth when
fog is enabled, and a nontrivial fog color response.

The port's fixed-frame GPU medians were 2.68/2.33/2.37 ms and the p95 values
were 7.72/6.68/6.59 ms, in order. Variation between the runs prevents a speedup
claim. Capture intervals exclude CPU, presentation, and the window's normal
post-processing route. This is native-to-native fixed-frame evidence only.
