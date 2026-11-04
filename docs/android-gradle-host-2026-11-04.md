# Android Gradle Host - 2026-11-04

Successor to `android-packaged-assets-2026-11-04.md`. This is an internal
debug APK host, not an accepted mobile release or a browser performance fix.

## Implementation

- `platform/android/` is a code-free NativeActivity Gradle application. It
  consumes the existing `air_native` library and shared game/render modules,
  not a WebView, copied shaders or a second game.
- AGP 8.13.0, Gradle 8.13, SDK 36, build tools 36.1.0, NDK 28.2.13676358,
  minimum API 29. Supported build ABIs are arm64-v8a and x86_64.
- `tools/build-android-native.mjs` builds the actual optimized native-jolt
  library offline/locked with two jobs. Cargo JSON identifies the real artifact,
  matching generated game data and feature set. ELF admission checks architecture.
- Generated JNI libraries include the matching NDK shared C++ runtime. The
  existing allowlisted asset pack is staged into APK assets. Output replacement
  is restricted to marked generated descendants, rejects linked ancestors, and
  invalidates an old success report before starting another build attempt.
- Release variants are disabled; debug signing is NOT publisher signing.

## Jolt Cross-Compilation

Build from the repository root with Node dependencies and ordinary native
scene inputs prepared, the pinned SDK/NDK, JDK21, CMake/Ninja on process PATH,
host libclang in LIBCLANG_PATH and the corresponding Rust Android target:

```text
gradle -p platform/android :app:assembleDebug --no-daemon -PairAndroidAbi=x86_64
```

Use `-PairAndroidAbi=arm64-v8a` for a phone/headset build (not yet linked/tested
in this checkpoint). Gradle8.13 must be available externally; no fabricated
wrapper is included. Set ANDROID_HOME to the SDK; do not commit local SDK paths,
debug keys, generated JNI/assets or APKs. APK output is
`platform/android/app/build/outputs/apk/debug/app-debug.apk`.

`native/vendor/joltc-sys/` retains the exact 0.3.1+Jolt-5.0.0 source and licenses.
Its small build patch follows target OS/environment rather than the Windows
build host, selects the Android NDK ABI/API/shared C++ runtime and disables
optional x86 ISA extensions on Android. `native/build.rs` uses these same pinned
headers and matching SSE macros for the bridge. Desktop ISA policy is unchanged.
See the vendored `AIR-PATCH.md`; do not restore registry-header discovery.

Actual cross-build failures drove these corrections:

1. Host libclang could not find stddef.h: bindgen now uses NDK Clang 19 resources.
2. cc-rs passed literal quotes in the sysroot argument: enable the locked cc
   crate's `CC_SHELL_ESCAPED_FLAGS`, retaining support for paths containing spaces.
3. Linking selected base-directory static libc.a before the API shared stub:
   API 29 library search now precedes the shared C++ runtime directory.

The corrected x86_64 build linked successfully with native-jolt. Gradle first
precreated declared output directories, which correctly failed the ownership
check. The task now declares only its outer generated directory; the builder
alone creates the marked `payload` child. No ownership check was bypassed.

## Actual Emulator Run

First successful APK assembly: 73 seconds, 34 executed tasks. Installation
succeeded on the existing Android 16 x86_64 AVD using WHPX, two cores, 2 GiB,
host GPU and no snapshot/window. The original APK crashed on its first menu
submission inside `vulkan.ranchu.so`, ResourceTracker::on_vkQueueSubmit.
Symbolization placed the application call in the existing wgpu HAL queue submit.

The HAL passed timeline signal values but no wait-value array for its binary
acquire/relay waits. Vulkan permits binary wait values to be ignored; old
GFXStream dereferenced the absent array. `native/vendor/wgpu-hal/src/vulkan/mod.rs`
now supplies one zero per binary wait, with storage alive through submission;
timeline signals and synchronization stay enabled. Future timeline waits MUST
supply their actual values instead of these ignored binary zeros.
References: [Vulkan submit values](https://docs.vulkan.org/refpages/latest/refpages/source/VkTimelineSemaphoreSubmitInfo.html),
[upstream GFXStream null-pointer correction](https://chromium.googlesource.com/external/gitlab.freedesktop.org/mesa/mesa/+/76307db83a3ad9f402143de785f138f4044e3bfb%5E%21/).
The upstream match is supporting evidence; the exact installed-driver revision
was not source-matched. The before/after APK result is the local reproducer.

Corrected APK assembly: 67 seconds, five executed/29 up-to-date tasks. Debug
v2 signature and 16 KiB ZIP alignment verified. Artifact size 90538064 bytes;
SHA-256 `bff930b0b9160f1a4bd613736eaf821cb80aa7581d4d37c5e21b8039cb21da5b`.
Unstripped JNI library SHA-256
`29064d4411cf0a04d4f3a1d18aad050a4b42a921723e5a6565fdfe4779ed3ec2`.
Packaged assets remain16files61590451bytes, manifest SHA-256
`965ae3d60d833d424444536164b1756e27ad74f8c237f40743a2ec8cff616676`;
`run-as` verified that manifest hash in actual app-private storage.

The corrected process5328 displayed the menu, accepted a touch on Lab and
rendered the astronaut/materials/reflections/shadows. All listed shader stages
became ready. HOME followed by hot activity resume retained that process and
restored the rendered Lab; Jolt HUD advanced3144 ->10138steps. Images inspected:
`docs/evidence/android-native-2026-11-04/{menu,lab-resumed}.png`.
HUD observed16-17FPS at1080x2400; this is NOT a controlled benchmark, target
phone performance, visual parity or satisfactory frame budget. Current native
menu is still the legacy layout and needs the requested design/input parity.
Emulator and app were shut down after this check; no extra emulator left live.

## Evidence And Open Gates

### ARM64 Package Successor

On the same committed source151fe1987, actual `assembleDebug` with
`-PairAndroidAbi=arm64-v8a` succeeded in3m20s (five executed/29up-to-date tasks).
The native library is ELF64/DYN/AArch64 and exports both `android_main` and
`ANativeActivity_onCreate`. Its only dynamic dependencies are the packaged
libc++_shared plus Android system libandroid/libdl/liblog/libm/libc. The APK
passes debug v2 signature verification and16KiB ZIP alignment.

ARM64 APK70819170bytes, SHA-256
`8800f3ce28d231dd398019c1811a2859beb9b15f0d322e0cf497a142fedfe567`;
unstripped native library SHA-256
`e11eabf003ae1875e22b6a51bb0ee94d67415c327403e8a19d1512e6dfddec76`.
Same16asset manifest hash, Jolt enabled. Both ABI artifacts are retained locally
outside Git; no physical Android/Pico is connected and no ARM64 runtime is
claimed. This is a monoscopic Android package, NOT standalone OpenXR support.
Structured evidence: `docs/evidence/android-native-2026-11-04/arm64-package.json`.

The installed NDK revision and Clang 19 were checked. Installation used the
existing accepted Android SDK license; no new license acceptance or security
changes. Official Gradle ZIP SHA-256:
`20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78`.
Actual Gradle `:app:tasks --all` completed successfully in 81 seconds with
JDK 21. This validates configuration, not APK assembly.

Focused Node tests:23passed. Windows default offline Cargo check passed18.94s,
54existing warnings. Initial full Node run3256PASS/55skip/1FAIL caught an obsolete
`androidProject=false` assertion; source inventory now correctly expects the
project while leaving nativeMobileAccepted=false. Final full rerun:
3312total/3257PASS/55skip/0FAIL,57386.4433ms, after Cargo completed.
Bounded Codex reviews covered Gradle/manifest and Vulkan submit delta; no
actionable findings. A separate worker reconciled the mobile/store documents.
Coordinator owned builder/Jolt/integration and actual emulator acceptance.
No overlapping Cargo builds or paid Cursor retry; its breaker remains.

Open: actual ARM64 device execution, full surface lifecycle and context-loss
stress, touch/controller gameplay input, image/FPS/thermal/physical-device acceptance,
iOS host/signing, three XR routes and store requirements. The primary Earth GPU
performance gate and public deployment state are unchanged by this preparation.
