# Native Forest window smoke

On `b0a102d70314fabb715b129c057b8f79525c6333`, the Windows debug executable
built with `native-jolt` opened in a window on Vulkan / RTX 3060 Ti. Selecting
the Forest card in the ordinary scene menu rendered trunks, a fogged ground,
the astronaut, and its shadow. The HUD showed 712 Jolt steps and 86 FPS on one
stationary observation. This is not an average or a movement benchmark.

The loading UI still showed base work at 13 s. Recorded stage durations
included `directPrepare` 5.70 s, `atmosphere` 3.00 s, texture preparation
2.07 s, forest mesh 102.0 ms, and `localFog` 45.2 ms. These are observed
stage durations, not isolated driver compile times or a cold/warm comparison.

On the same revision, `cargo test --offline --manifest-path native/Cargo.toml
--features native-jolt --lib` returned 238 passed, 0 failed, 31 ignored.
`cargo build --offline --manifest-path native/Cargo.toml --features native-jolt
--bin gl-native` produced the executable. Reproduction requires the Windows
native toolchain and a resource root with the project `assets/` directory.

Open: moving-camera frame-time distribution, foliage and fog parity with
web, cold/warm startup comparison, and the deterministic offscreen image
test on this branch. No production release is implied by this smoke.
