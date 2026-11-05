# Shared Native Application Host

## Implementation

Moves the existing native App into `native/src/lib.rs`; the Windows entrypoint
in main.rs only calls air_native::run. Cargo exposes rlib/cdylib. Before moving,
`git diff 83f8a54d6^:native/src/main.rs HEAD:native/src/main.rs` returned no
differences. Applied that reviewed extraction's lifecycle changes, not the
research branch's later game/shader/default/vendor experiments. Existing
graphics, physics, character, scene, settings and input modules remain single
shared modules; browser/native gameplay policy is not thereby fully unified.

Android's exported android_main receives the matching AndroidApp re-export from
winit, prepares packaged resources through platform/android_assets.rs, creates
the platform event loop, then enters the SAME run_event_loop/App as desktop.
Android-only winit native-activity feature avoids a second mismatched activity
crate. AssetManager streams `air-runtime/manifest.json` and the same asset IDs
through verified materialization into app-private storage, then installs the
shared filesystem root. No WebView, GLES fallback, platform game or WGSL copies.

Suspension clears input and releases UI, renderer/surface and window owners;
scene, actor, camera, settings and pending load stay in App. With no surface,
about_to_wait stops frame updates. Resume rebuilds GPU state, reloads the
retained scene without respawning the actor/resetting camera; unfinished initial
loads use the existing load route. This is not real Android surface-lifecycle
acceptance. CPU tests cannot prove actual surface/device retirement timing.
Windows continues to request an explicitly windowed1280x800 startup.

Native unit/GPU test ownership now is **--lib**, not --bin gl-native. Historical
receipts with --bin describe the pre-refactor owner. Updated run-native.ps1
-TestOnly targets --lib, preventing an empty binary test target from reporting
success with zero engine tests; source regression checks protect this routing.

## Actual Verification

```powershell
cargo check --locked --offline --manifest-path native/Cargo.toml --lib --bin gl-native
cargo test --locked --offline --manifest-path native/Cargo.toml --lib host_lifecycle_tests
cargo check --locked --offline --manifest-path native/Cargo.toml --target aarch64-linux-android --lib
cargo build --locked --offline --manifest-path native/Cargo.toml --features native-jolt --lib --bin gl-native
node --test tests/native-library-host.test.mjs tests/native-windowed-startup.test.mjs tests/mobile-preflight.test.mjs
```

Desktop library+binary check passed2.00s. Two actual App CPU lifecycle tests
PASS/155filtered: retained Lab/camera/settings/status/pending Rocket, cleared
keys/pointer deltas, safe repeated suspension without GPU/window. Test link
16.23s; no GPU/window created. Android ARM64 real cfg/dependency check passed
25.96s, including AssetManager API and private root handoff,65existing warnings.
Windows native-Jolt-enabled library+EXE link passed38.30s,53existing warnings.
Existing CMake/libclang/target cache used, process environment restored; no
installation, device, driver, certificate, security or runtime setting changed.

Nine scoped Node tests pass, including one App/event loop, no platform shader/
game copies, matching activity feature, windowed startup and --lib test route.
Independent Codex worker implemented only three test files; coordinator added
the launcher regression. Worker is closed; no paid Cursor retry.
Full Node suite serialized after Cargo:3040total/2982PASS/58opt-inSKIP/0FAIL,
71821.9278ms; four workers. `git diff --check` passed. Native-only changes do not
trigger web deployment; existing public runtime7f84e1b8 remains unchanged.

## Open Gates

This checkpoint established a Rust Android library, not installation or rendering.
Subsequent native-Jolt ARM64 APK integration: docs/android-host-main-2026-11-06.md.
Mobile Jolt was not enabled by this earlier no-feature ARM64 check. Android packaging,
touch/controllers, actual resume/context loss, signing and GPU/thermal/FPS
acceptance remain open. iOS needs the separate thin host/C ABI/signing/device
gates. All three XR routes and store approvals remain independent. No web or
shader/default change and no Earth FPS improvement is claimed.
