# Mobile And XR Readiness - 2026-11-04

This is preparation, not an accepted mobile/VR release. Initial inventory used
origin/main256561f0f; subsequent desktop resource/staging integrations are linked
below. For current web delivery use docs/agent-status.md, not this dated baseline.
Android Rust library/entrypoint now exists (see shared-native-host below), but
this is not an Android Gradle application or installable package.

## Clone On Mac

### Historical baseline (dated inventory, origin/main256561f0f era)

That snapshot had **no** checked-in iOS Xcode project. The paragraphs below about
open iPhone host work still describe gates that are **not** closed by source
presence alone. Do **not** infer current `main` HEAD from this file without
re-running `sourceReadiness()` in `tools/mobile-preflight.mjs` on the revision
you actually cloned.

### Current iOS integration handoff (`codex/native-earth-overview-runtime-qa`)

Checked-in thin UIKit host and `platform/ios/Ground.xcodeproj` (scheme **Ground**,
bundle id `ru.eye-studio.ground`, iOS16 arm64, device family iPhone). This is
**not** an accepted iPhone build, TestFlight/IPA, or verified Metal gameplay.
Steps and build phases: [platform/ios/README.md](../platform/ios/README.md).

```sh
git clone --branch codex/native-earth-overview-runtime-qa https://github.com/Eye-Studio/air.git
cd air
node tools/mobile-preflight.mjs
node --test tests/ios-native-host.test.mjs tests/mobile-preflight.test.mjs
```

Use a current Node LTS on any OS for the tests above. On macOS, the preflight CLI
also records `xcodebuild -version`, iOS/simulator SDK versions, and
`rustup target list --installed`. The inventory command deliberately **exits 2**
while `nativeMobileAccepted` remains false. It does not install SDKs, change
signing, connect devices, or download assets. JSON field `source.iosProject` and
`source.iosHostSource` are true on this integration branch when
`platform/ios/Ground.xcodeproj/project.pbxproj`, `platform/ios/main.m`, and
`air_ios_main` in `native/src/lib.rs` are present. That is source inventory, not
Mac compile or run acceptance.

Coordinator source check (Windows, Xcode unavailable): **16/16** passes on
`tests/ios-native-host.test.mjs` and `tests/mobile-preflight.test.mjs`. No
`xcodebuild`, simulator launch, or device imagery is claimed from that host.

Android on integration successors still has a thin Gradle NativeActivity host
and ARM64 internal debug packaging witnesses; see
docs/android-host-main-2026-11-06.md. Cloning does not make `cargo run` an iPhone
installer. The browser route is https://airengine.tech/ground/; this is NOT native
Metal, offline installation, or a verified mobile/touch game. Do not ship a WebView
wrapper under the name of the native engine port.

## Native Port Work Still Required

Keep scenes/gameplay/physics/shared WGSL in their existing layers. Add thin
platform hosts, not a second game or platform-specific shader copies.

- Android: shared Rust App/entrypoint, winit NativeActivity and AssetManager
  provider integrated2026-11-06; actual ARM64 library check passes. Still needs
  touch/controller input and actual pause/resume/image/thermal acceptance.
  Thin Gradle host, native-Jolt ARM64 linking and debug APK packaging are now
  integrated; publisher signing and physical-device execution remain open.
  Debug-only Gradle `-PairAndroidFrameProfile=1` enables Cargo `android-frame-profile`
  (release-optimized library, not `debug_assertions`); CPU/present-cadence only when
  GPU timestamp features are absent. Default APK and desktop `AIR_FRAME_PROFILE=1`
  unchanged. Emulator/GPU acceptance for profiled builds is OPEN.
  **CPU-prepare breakdown (Android profile builds only):** `prepare_gameplay_frame`
  emits a second 120-sample window on the same frame label —
  `settings/scene/remaining/character/world/profile` medians
  ([`frame_profile::prepare_cpu`](native/src/gfx/frame_profile.rs)). Legacy
  `frame-profile CPU … prepare/character/…` columns are unchanged; the
  `character` bucket still spans full `prepare_gameplay_frame` host time.
  **Experiment (not device FPS):** headless GFXStream Orbit warm 540×1200,
  120 frames — present-cadence median ~77–103 ms; legacy CPU `character`
  median ~58–78 ms; GPU `glass` ~32 ms when timestamp features admit. Treat as
  host scheduling experiment only.
  **Minimal safe exact-glass A/B (not implemented):** paired 120-frame windows,
  fixed label and scene settings, compare aggregate GPU `glass` median against
  opt-in `AIR_FRAME_PROFILE_GLASS=1` stage sums on adapters that admit
  `TIMESTAMP_QUERY_INSIDE_PASSES`; do not toggle transport math or defaults.
- iPhone: on `codex/native-earth-overview-runtime-qa`, checked-in Xcode host +
  `libair_native.a` build script, staged `air-runtime` bundle, and
  `UIApplicationSceneManifest` wiring exist; **runtime gates remain open**
  (Metal frame budget, touch/safe area, background/resume, physical device,
  signing outside Git, publisher IPA). Historical baseline had no checked-in
  `.xcodeproj`; do not conflate the two.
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

Revision **`88b97f15a`** (2026-12-02, coordinator): x86_64 emulator Orbit with
Glass/Specular ready, HOME/HOT surface detach/reattach on same PID; ARM64 debug APK
packaging checks only (no phone). Internal receipt:
[android-88b97f15-runtime-2026-12-02.md](android-88b97f15-runtime-2026-12-02.md).
Does not close physical ARM64, touch, thermal, FPS, or store gates.

Current-main successor2026-11-06: docs/android-main-emulator-2026-11-06.md.
Actual x86_64 APK installed and rendered Lab,16shader rows ready, retained Jolt
across HOME/HOTresume; emulator shut down afterward. Earlier inventory below
is historical, not a statement that the current main game remains unlaunched.
Physical ARM64/input/design/thermal/FPS gates are still open.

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
| Standalone Pico/other Android headset | ARM64 debug APK candidate `8e9267733` (v2, 16 KiB align); x86_64 emulator Resume then runtime unavailable | Packaging witness only; **no** Pico acceptance |
| PC -> headset without Steam | PICO Connect 10.6.6 `PicoStreamingXR` via `launch-windows-openxr.ps1` + package Khronos loader 1.1.65 | Opt-in local QA smoke only; **not** headset/stereo proof |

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

## Windows OpenXR launch helper (prep, not VR acceptance)

[`tools/launch-windows-openxr.ps1`](../tools/launch-windows-openxr.ps1) is a narrow
**foreground** wrapper for packaged `GROUND.exe --vr`. The operator supplies
**drive-absolute, trusted, local** files only (not `IsPathRooted` shortcuts: no
`C:relative`, root-relative, or UNC paths):

- `GROUND.exe` (`.exe`) built with `openxr-vulkan` (demo package name; dev tree may use
  `gl-native.exe` with the same CLI flags).
- Vendor **runtime manifest** JSON on disk (`.json`; for example SteamVR
  `.../SteamVR/steamapps/common/SteamVR/bin/vrmanifest/vrmanifest.json` or the
  runtime's published `active_runtime.json`). The helper sets Khronos **process-only**
  [`XR_RUNTIME_JSON`](https://registry.khronos.org/OpenXR/specs/1.1/loader.html#runtime-override)
  to that file for the child process. It does **not** change the active runtime in
  registry, Steam settings, or global defaults.
- Optional **`openxr_loader.dll`** (`.dll`): `-OpenXrLoader <absolute>` or
  `-UseCallerOpenXrLoader` after the caller sets a validated
  `AIR_NATIVE_OPENXR_LOADER_PATH` in the **caller** process (same contract as
  [`openxr_gameplay_host.rs`](../native/src/gfx/openxr_gameplay_host.rs)).
  Inherited `AIR_NATIVE_OPENXR_LOADER_PATH` is **cleared** in the child unless one of
  those opt-in paths validates a loader DLL. No PATH edits, no DLL copy, no download,
  no loader search.

`-Scene` accepts only stable native ids (`earth`, `lab-room`, `orbit`, `lake`,
`rocket`, `forest`; default `lab-room`) so PowerShell 5.1 does not need fragile
quoting for scene tokens.

The script validates paths and file types, starts the game with `UseShellExecute=$false`
and an argument list (no shell interpolation), copies the caller **process** environment,
clears stray `AIR_NATIVE_OPENXR_LOADER_PATH`, then overrides only `XR_RUNTIME_JSON` and
optionally validated `AIR_NATIVE_OPENXR_LOADER_PATH`, waits in the foreground, and exits
with the child's code.

**Installed non-Steam / streaming prerequisites (documentation only, not accepted):**

| Prerequisite | Role | Accepted in clean main? |
| --- | --- | --- |
| User-installed OpenXR PC runtime + manifest JSON you trust | Loader target via `XR_RUNTIME_JSON` | Opt-in local QA only; no sustained visible-HMD gate |
| Pico Connect / Virtual Desktop / other PC→headset streamers | Transport layer separate from OpenXR loader | **Not tested**; no custom streamer in repo |
| Packaged `GROUND.exe` + Vulkan GPU + runtime/loader the user already installed | Execute `--vr` | Build/package gates elsewhere; not store VR |
| Registry "default OpenXR runtime", SteamVR auto-launch, silent runtime switch | System-wide orchestration | **Out of scope** — helper refuses to implement |

**Automated stub verification (no vendor software, no real game in agent runs):**

- `node --test tests/windows-openxr-launch.test.mjs` (Windows): parser check,
  harmless compiled child stub `.exe` in owned temp, rejection of bad paths/scene ids,
  child env/args boundaries, exit code 42, parent `AIR_NATIVE_OPENXR_LOADER_PATH` unchanged.

Do not use this helper to start SteamVR, Pico Connect, or an unreviewed download without
your own trusted vendor prerequisites on disk.

**Reproducible milestone (`77470dd96` / `8e9267733`, 2026-12-02, docs only here):**
Windows static-CRT `openxr-vulkan` package staging verified **25** manifest
entries (sizes/SHA, no extras). Khronos loader **1.1.65** pinned from local nupkg;
**no** verified license member in that archive → loader **not** cleared for public
redistribution until notices are admitted. Launch helper smoke: package-local loader +
PICO Connect **10.6.6** `PicoStreamingXR` (non-Steam); GROUND + loaders observed,
SteamVR compositor processes absent, ActiveRuntime unchanged; manual stop—**not** VR
acceptance. Android APK SHA-256
`87A7E1E020E0047F6FB1E8F5D2CB9D369825BAAB6FE064D522625DBB436E1AA1`;
emulator Resume → runtime unavailable; no ANR in bounded smoke. Keep the three routes
independent; SteamVR remains its own runtime path.

Unresolved runtime gates unchanged: sustained `VISIBLE` HMD frames, compositor layout,
install/packaging acceptance, non-Steam streaming proof, Android/iOS XR hosts.
