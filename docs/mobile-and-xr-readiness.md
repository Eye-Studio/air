# Mobile And XR Readiness - 2026-11-04

This is preparation, not an accepted mobile/VR release. Initial inventory used
origin/main256561f0f; subsequent desktop resource/staging integrations are linked
below. For current web delivery use docs/agent-status.md, not this dated baseline.
Android Rust library/entrypoint now exists (see shared-native-host below), but
this is not an Android Gradle application or installable package.

## Clone On Mac

```sh
git clone --branch main https://github.com/Eye-Studio/air.git
cd air
node tools/mobile-preflight.mjs
node --test tests/mobile-preflight.test.mjs
```

Use a current Node LTS. The inventory command deliberately exits2 while native
installability is unaccepted. It does not install SDKs, change signing/runtime,
connect devices or download assets. JSON lists Xcode/SDK availability on Mac,
Android SDK/NDK/AVDs and installed Rust targets. It is not a build command.

There is currently NO iOS Xcode project or IPA in this release branch. Android
now has a thin Gradle NativeActivity host and an actual ARM64 internal debug APK;
see docs/android-host-main-2026-11-06.md for exact artifact and open runtime gates.
Cloning does not make `cargo run` an iPhone installer.
The browser route is https://airengine.tech/ground/; this is NOT native Metal,
offline installation or a verified mobile/touch game. Do not ship a WebView
wrapper under the name of the native engine port.

## Native Port Work Still Required

Keep scenes/gameplay/physics/shared WGSL in their existing layers. Add thin
platform hosts, not a second game or platform-specific shader copies.

- Android: shared Rust App/entrypoint, winit NativeActivity and AssetManager
  provider integrated2026-11-06; actual ARM64 library check passes. Still needs
  touch/controller input and actual pause/resume/image/thermal acceptance.
  Thin Gradle host, native-Jolt ARM64 linking and debug APK packaging are now
  integrated; publisher signing and physical-device execution remain open.
- iPhone: Xcode application host, Rust static library + narrow C ABI, Metal
  surface/lifecycle, arm64 device + Apple-Silicon simulator targets; bundled
  resources; safe-area/touch UI; background/resume; Team/bundle ID/signing.
- Desktop filesystem mount integrated2026-11-05: texture/character/rocket
  readers select assets beside the executable, macOS bundle Resources or an
  explicit AIR_RESOURCE_ROOT. Checkout fallback is debug-only. See
  docs/native-resource-mount-2026-11-05.md. Android archive providers, complete
  asset manifests and installed-game acceptance remain separate work;
  copying an EXE or changing the Cargo target alone will not solve this.
- Shared runtime payload and verified materialization integrated2026-11-06:
  docs/shared-native-assets-2026-11-06.md. Same16asset inventory, hashes and
  installed-root policy. Android archive adapter/startup wiring added in
  docs/shared-native-host-2026-11-06.md; iOS bundle verification and actual
  host/package/device gates remain open. CPU
  extraction on Windows is not an Android or iPhone installation.
- Keep world f64, bounded camera-relative GPU data and per-scene shader demand.
  Hardware/storage limits, texture memory and thermal budgets need real-device
  gates; a desktop GPU or emulator cannot certify iPhone/Pico performance.

For device signing and execution follow Apple's
[device guide](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)
and [registered-device distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-to-registered-devices).
Android activity integration starts with
[GameActivity](https://developer.android.com/games/agdk/game-activity/get-started).
Do not commit signing keys, Apple credentials or closed console SDKs.

## Android Emulator Witness

Current-main successor2026-11-06: docs/android-main-emulator-2026-11-06.md.
Actual x86_64 APK installed and rendered Lab,16shader rows ready, retained Jolt
across HOME/HOTresume; emulator shut down afterward. Earlier inventory below
is historical, not a statement that the current main game remains unlaunched.
Physical ARM64/input/design/thermal/FPS gates are still open.

Receipt2026-12-04 (docs-only milestone; no new build this run): existing internal
Orbit PNG profile x86_64 APK, not current main (SHA256
4d7588476f473d42bc8ab4fc933a71440d7bed15e51e03bff609f4067b7d5d83). `apksigner`
v2 passed on phone ARM64 debug, x86_64 profile and standalone ARM64 OpenXR debug
APK. Owned AVD Android16.1 x86_64 with WHPX; guest Vulkan Goldfish GFXStream on
host RTX3060 Ti. Streamed emulator install succeeded; cold `am start -W`
NativeActivity reported TotalTime2452ms (activity launch only, not full scene
load). Rust native library loaded; wgpu selected Vulkan; Android native surface
wired; SurfaceFlinger presented frames. No gameplay, touch, scene image, FPS,
physical-phone or headset verification. Emulator stopped afterward; signing and
packaging checks do not close store/mobile/XR acceptance.

Installed Android Studio + SDK platform-tools36.0.0. AVD
Medium_Phone_API_36.1 booted with WHPX usable, 2cores/2048MiB. Android16,
x86_64; package manager advertises Vulkan compute/level1. Android NDK is absent;
Rust currently has only WindowsMSVC + wasm targets. This is not an ARM phone.
Chrome reached its first-run privacy screen. The agent did not accept privacy
choices for the user. No game rendering/FPS/APK installation was verified.

`tests/mobile-gpu-probe.html` is an isolated, button-started WebGPU diagnostic:
HTTPS + adapter/limits + actual tiny render-pipeline creation/submission. Orange
triangle visibility must be checked separately; no game or FPS acceptance.
Serve both probe files together using a trusted HTTPS static host. Existing
QA/static server may serve this checkout; do not expose the entire repository
as a production webroot. This probe is not part of the normal dist publication.
No flags, certificate bypass, forced unsafe adapters or WebGL fallback.

Coordinator checks: `node --test tests/mobile-preflight.test.mjs
tests/mobile-gpu-probe.test.mjs` passed7/7; JS syntax and `git diff --check`
passed. Probe tests use mocked WebGPU calls and certify error/lifecycle handling
only. No new app build, native build, browser GPU triangle, phone, live HMD or
store validation is claimed. Emulator was shut down after the inventory to
avoid keeping extra background load. No production deployment is required
for this tools/docs/test-only preparation.

## Three VR Routes

| Route | Evidence | Status |
| --- | --- | --- |
| PC -> SteamVR -> Pico | Separate primary working tree has optional OpenXR/Vulkan host and real game stereo submission | Experimental; not in clean main; sustained visible-HMD gate FAILED |
| Standalone Pico/other Android headset | Requires Android package + native OpenXR loader/activity/input/mobile GPU validation | Not implemented/accepted in clean main |
| PC -> headset without Steam | Requires compatible non-Steam OpenXR runtime and streaming transport | Not tested; no custom streamer implemented |

Historical primary-tree receipts are docs/xr-game-application-2026-10-17.md,
docs/xr-awake-recheck-2026-10-18.md and docs/xr-platform-plan.md. They are NOT
present in this clean release; primary location on this PC is
C:/Users/f-sai/dev/gl. Do not assume a clone includes dirty primary files.
Historical actual run: one pair submitted, visible0, skipped393, SYNCHRONIZED;
four-visible-frame gate failed. Source/test evidence is not headset imagery.

For PC VR, OpenXR is the host contract; SteamVR is one runtime, not gameplay.
[Pico Connect](https://www.picoxr.com/es/software/pico-link) documents SteamVR
streaming; do not promise it bypasses SteamVR. Alternate runtime/transport
compatibility must be tested independently; do not silently switch registry
runtime or buy software. Desktop side-by-side preview is NOT tracked VR.

Every route needs both tracked asymmetric eyes, controller actions, correct
scale/world anchor, menu/focus/recenter/reconnect, single simulation step, no
camera DOF/shake/desktop blur by default and sustained headset frame budget.
Do not advertise VR support in store metadata before those gates pass.
