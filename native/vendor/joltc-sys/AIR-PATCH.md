# Air Android build patch

Base: cached joltc-sys 0.3.1 with Jolt 5.0.0. Upstream source and licenses
remain intact. This patch changes only build.rs; no JoltC C++, generated
bindings, physics features, ABI definitions or solver behavior are changed.

- `/EHsc` is enabled only for Cargo target OS windows and target environment
  msvc, not for every target built on a Windows host.
- Android defines CMAKE_POSITION_INDEPENDENT_CODE=ON and ANDROID_STL=c++_shared.
  ANDROID_ABI uses the environment override or Cargo target architecture:
  aarch64=arm64-v8a, arm=armeabi-v7a, x86_64=x86_64, x86=x86. Unsupported
  architectures fail rather than silently choosing an ABI.
- ANDROID_PLATFORM uses the environment override, defaulting to android-29.
  Both overrides have Cargo environment-change tracking.
- ANDROID_ABI is a Config definition before build(), so cmake 0.1.58's
  uses_android_ndk heuristic sees it alongside the target CMAKE_TOOLCHAIN_FILE
  that the crate already reads from the environment. No toolchain is guessed.
- Jolt and joltc keep their existing native link search path. Only Android
  additionally links c++_shared; the coordinator owns runtime-library packaging.
  Release profile, IPO setting, precision/layer features and bindgen stay intact.
- Android x86/x86_64 disables optional AVX/AVX2/AVX512/F16C/FMADD/LZCNT/TZCNT;
  matching bridge macros retain SSE4.1/4.2. Desktop and ARM policies are unchanged.

Verification: `node --test tests/jolt-android-build-contract.test.mjs` checks
source contracts only. Actual coordinator cross-link, APK installation and
emulated Jolt lab execution are recorded in
`docs/android-gradle-host-2026-11-04.md`; physical-device acceptance remains open.
