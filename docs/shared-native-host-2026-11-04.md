# Shared Native Application Entrypoint

## Implementation

`native/src/lib.rs` now owns the existing single App, game state, renderer,
input, scene and physics modules. `native/src/main.rs` only calls
`air_native::run()`. Cargo exposes the same package as rlib/cdylib; no separate
Android game or copied shaders/scenes. Desktop remains explicitly windowed.
This unifies native hosts, NOT all existing browser/native gameplay policy.

Android's exported android_main receives AndroidApp through winit's matching
activity re-export, builds the platform-owned event loop and enters the same
run_event_loop/App. Android-only Cargo dependency features enable NativeActivity
without introducing another activity crate version. This follows the
[winit0.30 Android contract](https://docs.rs/winit/0.30.13/winit/platform/android/).
No JVM/JavaScript/WebView game wrapper or GLES fallback is introduced.

Suspension clears held keys/pointer deltas and retires UI, renderer/surface,
then window before callback return. Scene/player/rocket/camera/settings and
pending scene remain owned by App. A missing surface pauses updates. Resume
recreates GPU state and reloads the same scene without finish_enter_scene's
actor/camera reset; unfinished initial loads use the existing load route.
These are source/lifecycle changes, not proven Android surface recreation.

## Actual Checks

Windows offline library+binary checkPASS; linked gl-native buildPASS15.81s,
54existing library warnings. Final two CPU lifecycle testsPASS/.00s, build5.27s;
they exercise actual App retirement with no live GPU/window. The retained-scene
test includes an authored Lab scene, pending Rocket load, camera/settings/status
and nonempty input. This does not test real surface/device destruction.

Installed official rustup std targets aarch64-linux-android and
x86_64-linux-android; installed-target listing confirms both. Existing Windows
and WASM targets retained. No compiler/toolchain version, global PATH, SDK
license, driver, certificate or security setting was changed.

Actual `cargo check --offline --manifest-path native/Cargo.toml --target
aarch64-linux-android --lib` PASS34.86s/65warnings. This compiles the real Android
cfg path and dependencies, but does not link a .so, create/install APK, exercise
GPU pipelines or establish device performance. Seven focused Node host/preflight
checks pass, including one App/event-loop and matching platform feature guards.
All Cargo generation was terminal before the final full Node suite.

Final full Node suite3284total/3229PASS/55skip/0fail60478.1565ms. No browser
build was required because no browser runtime/shader source changed.

One bounded Codex worker inventoried tools, wrote only the five source-contract
tests, and independently reviewed lifecycle code. Coordinator implemented and
ran checks. No paid Cursor retry, new native window, emulator or web server.

## Remaining Install Gates

Android Studio/JDK21.0.8, SDK36/API36, build-tools36.1.0, platform-tools36.0.0
and Medium_Phone_API_36.1 x86_64 AVD exist. NDK, SDK command-line tools and
Gradle distribution/Android project are absent. No license was accepted to
install them. Mobile preflight still reports installReady:false and no accepted
native package; it separately reports shared library/Android Rust entrypoint.

Asset provider successor: docs/android-packaged-assets-2026-11-04.md now has
AssetManager/private verified materialization and actual host payload gates.
Required next: pinned NDK/linker and Android host/manifest packaging, on-device
asset provider acceptance, touch/controllers,
real pause/resume/context loss, signing/install and actual image/frame/thermal
checks. iOS still needs its native app/C ABI/asset host/signing and Mac build.
All three XR routes and store gates remain independent and open. No web deploy,
native parity or Earth FPS fix follows from this refactor.
