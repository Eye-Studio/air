# Native HLSL Profile Gate

`native/src/gfx/hlsl_profile_tests.rs` adds a regular Windows test covering
every exported trace, Direct/Glass/Specular/Glossy stage and five atomic passes
in Full, Lab, WorldDry and WorldWater. It follows actual ShaderProfile metadata
and sources rather than a manually maintained subset of shader filenames.

For each unique profile/file label, parse WGSL, validate Naga IR, run HLSL writer,
require nonempty output and complete successful entry-point reflection. Writer
success alone is insufficient: its reflection can report rejected individual
entries. Failures include profile and source filename and are collected so one
bad module does not hide the others. A breadth guard rejects coverage below100.

Executed `cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
--features native-jolt all_exported_native_profiles_generate_hlsl -- --nocapture`:
108modules PASS in4.24s after the reflection guard (local log
`.air-agents/native-all-profile-hlsl.log`). Ordinary test registration is gated
to Windows because the runtime Naga HLSL backend is enabled by DX12 there.
This is not a new GPU process or hidden startup work in the game.

The writer uses default synthetic binding assignments: this gate catches code
generation failures, not actual root signatures, resource bindings, DXC/driver
compilation, GPU execution, image correctness or compile latency. Keep the real
pipeline/image tests in docs/dx12-hlsl-struct-array-2026-10-26.md and HDR/ordering
fixtures in docs/dx12-storage-uav-barrier-2026-10-26.md as separate gates.

No browser/shader/ABI/quality settings change. No claims about Metal/M4/XR or
complete native scene parity. Full original goal remains active.
