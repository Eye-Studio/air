# Android NativeActivity Host

Current-main emulator successor: docs/android-main-emulator-2026-11-06.md.
Actual x86_64 Lab output, HOME/HOT resume and Jolt progression observed; this
earlier ARM64 packaging receipt still does not establish physical-device support.

## Current Main Integration

Selective integration from151fe1987: five Gradle/manifest files, the coordinator
native builder, pinned joltc-sys source/build-only patch and Vulkan binary-wait
metadata compatibility fix. No research shader/default, static-CRT, touch or
renderer experiment is imported. The already shared native App and asset pack
remain the single game implementation; Android owns only packaging/activity.

Pinned AGP8.13.0/Gradle8.13, SDK36/build-tools36.1.0/NDK28.2.13676358/API29.
ABIs arm64-v8a and x86_64. NativeActivity loads libair_native.so; no Java game,
WebView, external storage or network permissions. Only debug variants are
enabled. Debug signing is not publisher signing or store release acceptance.

`tools/build-android-native.mjs` requires the pinned installed NDK, uses locked/
offline Cargo, opt3 release/native-jolt and two workers. Cargo JSON identifies
the real cdylib and matching generated game authoring. ELF64 shared-library
machine must match the ABI. JNI payload includes the matching libc++_shared;
assets use the existing common manifest/hash format. Generated output ownership
is checked before replacement, linked ancestors reject, stale success report
is removed before a new attempt. Only checked generated jniLibs/apkAssets
children may be replaced, never an arbitrary directory. Gradle cannot bless a
manually dropped library or old payload in place of the builder.

Jolt's native bridge now uses the same vendored headers as the linked library,
not a developer's Cargo registry search. Patch follows Cargo TARGET OS/env,
enables Android PIC/shared C++ and proper ABI/API, avoids optional x86 AVX/BMI
extensions and keeps matching SSE4 bridge definitions. Windows ISA policy and
solver options remain unchanged. `docs/evidence/joltc-vendor-main-20261106.json`
compares against installed upstream0.3.1+Jolt5.0.0:32files exact,526 text files
equal after CRLF->LF only, build.rs is the sole content delta; AIR-PATCH.md added.
Binary files require exact bytes. Solver/JoltC behavior was not rewritten.

The existing Vulkan HAL now supplies live zero wait values for current binary
acquire/relay waits when timeline submission metadata is present. Timeline
signals are unchanged; future timeline waits require actual values. This ports
the previously reproduced old GFXStream null-array compatibility fix, not a
disabled synchronization path or driver setting change. Historical emulator
images/timings belong to the research branch, not this main integration.

## Reproduction

Requires existing Node dependencies, Rust Android std target, official installed
SDK/NDK/JDK21, CMake/Ninja and host libclang. Provide these through process-local
JAVA_HOME/ANDROID_HOME/LIBCLANG_PATH/PATH and optional CARGO_TARGET_DIR. No local
SDK paths or keys belong in Git. Gradle8.13 is external; no fabricated wrapper.
Prepopulate dependency caches before offline builds on a fresh machine.

```text
gradle -p platform/android :app:assembleDebug --offline --no-daemon -PairAndroidAbi=arm64-v8a
```

Use x86_64 for the emulator, not a phone/standalone headset. Output:
`platform/android/app/build/outputs/apk/debug/app-debug.apk`. Different ABI
builds use the same output filename; retain separately before rebuilding.
SDK auto-download is disabled. The current run used already installed tools
and accepted SDK state, no new license acceptance or installation.

## Verification And Limits

24focused Node host/build/ABI/binary-wait/preflight tests PASS after integration.
Initial run correctly rejected missing coordinator bridge/wait-array changes;
no tests weakened. Existing Windows feature-off library+binary check passed
10.39s. Source tests/build success are not actual Android rendering, touch,
Jolt stepping, device lifecycle or frame/thermal acceptance. Retain exact build
and APK results before claiming installation readiness.

Initial ARM64 assemble succeeded2m20s/34tasks; debug v2 signature and16KiB ZIP
alignment verified. The real library exports android_main and
ANativeActivity_onCreate; dependencies are packaged libc++_shared plus Android
libandroid/libdl/liblog/libm/libc. No physical device installed or GPU run here.

Windows verification caught a previous shared-library extraction regression:
the standalone Jolt probe's direct module inclusions no longer received the
native C++ bridge link inputs. It now imports the shared public physics module
from air_native; no duplicate physics module build. Its runner targets --lib
physics:: for real unit ownership rather than an empty binary target. Actual
20Jolt CPU tests PASS/170filtered/.50s, including large-world contacts and ring
support; real standalone executable passes all eight contact/rebase/cleanup
checks. Probe build18.54s. A source regression protects shared imports/test route.

Final ARM64 rebuild after the shared-physics probe fix succeeded32s:5tasks
executed/29up-to-date. Final retained artifact and exact receipt:
`.air-agents/release-validation/android-main-20261106-arm64-v2/GROUND-arm64-debug.apk`,
`docs/evidence/android-main-arm64-package-20261106.json`. Size87947862bytes,
SHA2563ac8dfea242ba0d9ed2ff116dcb5932632d586fd43ffa1d7da96e42caa40ec4d.
Final signature v2/16KiB ZIP alignment PASS; archive contains actual ARM64 game,
matching shared C++ runtime and16asset entries. APK not installed in this run;
nativeBuild.apkBuilt:false describes the inner native task, not the successfully
assembled outer Gradle APK. No release signing/device/VR acceptance implied.

Final bounded Node suite3064total/3006PASS/58opt-inSKIP/0FAIL,73138.142ms,
serialized after native builds. No new emulator/window/physical install, paid
Cursor retry, security/driver/counter change or web deployment.
Final Windows native-Jolt all-targets check passed30.39s. Own staged-file
whitespace check excludes unchanged upstream Jolt sources; generated Gradle
caches/builds/APKs, SDK paths and signing keys are excluded from the Git payload.

Open: actual phone execution, emulator on this integrated revision, touch/
controller gameplay, context loss, image/FPS/thermal parity, iOS and all XR/
store gates. Native-only changes do not deploy the web; published7f84e1b8 and
the outstanding Earth performance gate are unchanged.
