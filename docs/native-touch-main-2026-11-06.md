# Shared Native Touch Controls

## Implementation

Selective touch-only integration from research a931506d3 onto d9125b365.
No research renderer, shader, graphics default or vendor change was imported.
`native/src/touch.rs` owns logical-point layout and a pure two-role reducer.
`input.rs` owns device/contact identity, admission and intent aggregation;
`lib.rs` admits touch before egui and drains look once before simulation.
`camera.rs` retains analog magnitude. `ui/mod.rs` supplies pads, Jump,
Free Up/Down, Settings and the loading-menu escape. Probe binaries explicitly
include the same touch module instead of copying an input implementation.

Admission excludes the top 30%, bottom 96 logical points, middle seam and
foreground egui layer. Roles freeze at touch start. Rejected extra gameplay
contacts remain consumed until release; UI contacts never become gameplay.
Modal/camera/resize resets clear intent but preserve outstanding ownership;
focus loss retires contacts. Keyboard and touch releases are independent.
Movement uses the existing GamePlayer/Jolt path, not a mobile physics copy.

## Reproducible Evidence

- `cargo test --locked --offline --manifest-path native/Cargo.toml --lib touch`:
  23 passed, 157 filtered.
- Native-Jolt `cargo check --locked --offline --manifest-path native/Cargo.toml
  --features native-jolt --all-targets`: passed.
- `node --test --test-concurrency=4 tests/*.test.mjs`: 3012 passed, 58 skipped,
  zero failures; six new source-contract checks.
- Existing pinned Gradle host `:app:assembleDebug --offline --no-daemon` with
  `-PairAndroidAbi=x86_64` and `arm64-v8a`: both built, actual debug v2 signature
  and 16 KiB ZIP alignment verified. Both use native Jolt and the same 16 assets.

Actual owned Android 16 x86_64 emulator: Lab rendered with all 16 shader rows
ready. Injected movement held/released, look swipe, Jump, Free ascent, Settings
open and titlebar close. Walking showed 8.5 km/h, release stopped; jump and
ascent changed camera height. Inspected screenshots and structured receipt:
`docs/evidence/native-touch-main-20261106/acceptance.json` and sibling PNGs.
No matched engine panic/validation/render/device-lost lines in the retained
app log; this is not a claim that the emulator system log is warning-free.

Exact APKs/raw logs remain locally under
`.air-agents/release-validation/native-touch-main-20261106-v1/`.
ARM64 SHA-256: 66dfbd4e89a422b6c82be063f138739e28cf750639363929c42af507bb4e720c.
Source hashes describe the working snapshot, not embedded binary attestation.
The manifest still matches the previous host asset package. Observed APK size
variation does not imply asset growth: the three inspected ARM64 archives each
have 23 entries, with identical asset sizes; native library grew only 14672
bytes versus the previous v2. Archive overhead was not diagnosed here.

The owned app, emulator and ADB daemon were stopped after QA; no remaining
owned emulator/ADB/Java processes. No physical device or security change.

## Open Gates

Only single-contact injection was observed live. Simultaneous fingers and
landscape are unit/source covered, not device-accepted. No physical ARM64,
iOS host, sprint/rocket touch, store or thermal acceptance. Legacy native menu
and portrait shader-checklist overlap remain. HUD frame snapshots are not
controlled FPS measurements. This native-only step does not deploy a web
runtime or resolve Earth performance; public web remains 7f84e1b8.
