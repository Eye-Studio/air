# Mobile And XR Readiness - 2026-11-04

## Current Source And Configuration Checkpoint

iOS source successor: `docs/ios-native-host-2026-11-04.md` and
`platform/ios/README.md`. Thin Objective-C main/XcodeGen configuration and iOS
Rust export now use the existing App/wgpu/Metal route; generic hashed asset
stager and explicit mobile bundle mount are implemented. Windows common-code
checks and Node contracts pass, but no Xcode generation/iOS cfg compile/link,
signed app, simulator/device execution, FPS or XR acceptance occurred. The older
missing-host inventory below is historical; source presence is not installation.

Touch/ARM64 successor: `docs/native-touch-2026-11-04.md`. Both native-Jolt APK
architectures actually build; shared logical touch intents now drive existing
player/free-camera controls. Actual x86 emulator Lab movement/look/free ascent
and settings-close inspected. Real ARM64 device, complete input/UI parity,
thermal/FPS/all scenes, iOS and XR remain unaccepted.

`platform/android/` now contains a NativeActivity Gradle application consuming
the shared `air_native` library, not a WebView or separate game. See
`docs/android-gradle-host-2026-11-04.md`: AGP 8.13.0, Gradle 8.13, SDK 36,
build tools 36.1.0, NDK 28.2.13676358 and minimum API 29; selectable build ABIs
are arm64-v8a and x86_64. Release variants are disabled; debug signing is not
publisher signing. The initial `:app:tasks --all` success validated Gradle
configuration only; the later actual runtime evidence follows below.

Actual successor in that same receipt: x86_64/Jolt library linked, debug APK
assembled/signed/aligned/installed, menu and Lab rendered in Android16 emulator.
First-frame GFXStream submit crash was reproduced and corrected with explicit
binary wait values; HOME/hot resume restored Lab in the same process. This is
not ARM64/physical-device, mobile input/performance, design parity or XR acceptance.

ARM64 packaging successor: the same151fe1987 source now actually links the
AArch64/Jolt library and builds a signed/aligned debug APK in3m20s. See receipt
and arm64-package.json above. No ARM64 device execution or VR is implied.

The older checkpoints below retain their evidence, not current absence claims.
NDK/project/configuration source now exists; x86_64 link/APK/install/AssetManager
and one emulated resume are evidenced. Full pause/resume/surface recreation, touch/controller
input, publisher signing, image/FPS/thermal/device and store acceptance remain
open. No iOS host/IPA or any of the three accepted VR routes follows from this.

Packaged asset successor: docs/android-packaged-assets-2026-11-04.md. Android
AssetManager adapter +verified private filesystem materialization now compile
for ARM64/x86_64. Actual16file61590451byte host extraction/cache reuse passes,
22native tests +3234Node tests. This is not APK installation/on-device I/O or
rendering; link/APK/sign/touch/lifecycle/device performance gates stay open.

Successor host refactor: docs/shared-native-host-2026-11-04.md. Existing native
App moved to one Rust library, thin Windows entry and winit Android entry share
the event loop/game/render modules. Actual ARM64 Android offline cargo check
passes; Windows binary links and two CPU lifecycle tests pass. Both Android
Rust targets are now installed. This check was NOT a linked Android library/APK/IPA
or real mobile lifecycle/image/performance/XR acceptance. Packaged asset source
was added by the successor above, without on-device provider acceptance.
Earlier missing-library/targets findings below are the dated baseline.

Successor resource work: docs/native-resource-mount-2026-11-04.md. Runtime
texture/astronaut/rocket loads now use a shared filesystem mount (explicit root,
executable sibling, macOS Resources; source fallback debug-only). Actual relocated
CPU texture probe and11tests pass. This is NOT an APK/IPA, complete asset package,
Mac/device image/FPS or on-device archive-backed provider acceptance. The older
path blocker describes the baseline, not the current implementation.

This is preparation, not an accepted mobile/VR release. The original inventory
used clean origin/main256561f0f and recorded faa980c0 as its last deployed runtime;
these are dated provenance, not verification of today's checkout or deployment.
The Cargo description alone is not platform evidence; the Android host now has
the concrete source/configuration described above.

## Clone On Mac

```sh
git clone --branch codex/fine-parent-domain-trace-20261104 https://github.com/Eye-Studio/air.git
cd air
node tools/mobile-preflight.mjs
node --test tests/mobile-preflight.test.mjs
```

Use a current Node LTS. The inventory command deliberately exits2 while native
installability is unaccepted. It does not install SDKs, change signing/runtime,
connect devices or download assets. JSON lists Xcode/SDK availability on Mac,
Android SDK/NDK/AVDs and installed Rust targets. It is not a build command.

The original inventory had no Android Gradle application; `platform/android/`
supersedes that finding. No iOS Xcode host or accepted APK/IPA installation is
established here. Cloning does not make `cargo run` an iPhone installer.
The browser route is https://airengine.tech/ground/; this is NOT native Metal,
offline installation or a verified mobile/touch game. Do not ship a WebView
wrapper under the name of the native engine port.

## Native Port Work Still Required

Keep scenes/gameplay/physics/shared WGSL in their existing layers. Add thin
platform hosts, not a second game or platform-specific shader copies.

- Android: shared Rust library/activity entry, target cargo checks, pinned
  SDK/NDK/Gradle application/manifest and packaged asset adapter now exist.
  Still require successful native link and APK assembly/install, actual packaged
  asset access, pause/resume/surface recreation, touch/controller input and
  publisher keystore/signing. Configuration success closes none of those gates.
- iPhone: Xcode application host, Rust static library + narrow C ABI, Metal
  surface/lifecycle, arm64 device + Apple-Silicon simulator targets; bundled
  resources; safe-area/touch UI; background/resume; Team/bundle ID/signing.
- Filesystem runtime mounts now replace the baseline CARGO_MANIFEST_DIR loads
  for textures/rocket/character; see successor above. Finish package completeness,
  on-device mobile archive/bundle host access and relocated release gameplay validation.
  Copying only an EXE or changing the Cargo target is still not sufficient.
- Keep world f64, bounded camera-relative GPU data and per-scene shader demand.
  Hardware/storage limits, texture memory and thermal budgets need real-device
  gates; a desktop GPU or emulator cannot certify iPhone/Pico performance.

For device signing and execution follow Apple's
[device guide](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)
and [registered-device distribution](https://developer.apple.com/documentation/xcode/distributing-your-app-to-registered-devices).
The original Android reference was
[GameActivity](https://developer.android.com/games/agdk/game-activity/get-started);
the implemented host uses NativeActivity, not GameActivity.
Do not commit signing keys, Apple credentials or closed console SDKs.

## Dated Android Emulator Witness

Installed Android Studio + SDK platform-tools36.0.0. AVD
Medium_Phone_API_36.1 booted with WHPX usable, 2cores/2048MiB. Android16,
x86_64; package manager advertises Vulkan compute/level1. At that inventory,
Android NDK and Android Rust targets were absent; the successor records above
supersede those toolchain findings. This emulator witness is not an ARM phone.
Chrome reached its first-run privacy screen. The agent did not accept privacy
choices for the user. No game rendering/FPS/APK installation was verified.

`tests/mobile-gpu-probe.html` is an isolated, button-started WebGPU diagnostic:
HTTPS + adapter/limits + actual tiny render-pipeline creation/submission. Orange
triangle visibility must be checked separately; no game or FPS acceptance.
Serve both probe files together using a trusted HTTPS static host. Existing
QA/static server may serve this checkout; do not expose the entire repository
as a production webroot. This probe is not part of the normal dist publication.
No flags, certificate bypass, forced unsafe adapters or WebGL fallback.

Original inventory's coordinator checks: `node --test tests/mobile-preflight.test.mjs
tests/mobile-gpu-probe.test.mjs` passed7/7; JS syntax and `git diff --check`
passed. Probe tests use mocked WebGPU calls and certify error/lifecycle handling
only. No new app build, native build, browser GPU triangle, phone, live HMD or
store validation is claimed. Emulator was shut down after the inventory to
avoid keeping extra background load. No production deployment is required
for this tools/docs/test-only preparation.

## Three VR Routes

| Route | Evidence | Status |
| --- | --- | --- |
| PC -> SteamVR -> Pico | Historical primary-tree summary records optional OpenXR/Vulkan host and game stereo submission | Experimental; receipts absent here; recorded sustained visible-HMD gate FAILED; not accepted |
| Standalone Pico/other Android headset | Android NativeActivity source/configuration exists, but does not establish native OpenXR loader/session/actions or headset rendering | APK/device and standalone XR acceptance OPEN |
| PC -> headset without Steam | Requires compatible non-Steam OpenXR runtime and streaming transport | No passing evidence here; no custom streamer established; not accepted |

Historical primary-tree receipts cited by the original inventory are docs/xr-game-application-2026-10-17.md,
docs/xr-awake-recheck-2026-10-18.md and docs/xr-platform-plan.md. They are NOT
present in this worktree; the original inventory identifies the primary location
as C:/Users/f-sai/dev/gl. They were not independently re-read for this reconciliation.
Do not assume a clone includes dirty primary files.
Retained historical run summary: one pair submitted, visible0, skipped393, SYNCHRONIZED;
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
