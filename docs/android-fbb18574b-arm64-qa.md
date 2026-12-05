# Android `fbb18574b` ARM64 debug packaging QA (2026-12-05)

Offline packaging-only receipt for checkpoint **`fbb18574bc652382d45e66c9c0753437aa7955b6`**. No install, ADB, emulator, GPU witness, CI, or deploy.

## Environment

| Item | Value |
| --- | --- |
| Worktree | `D:/AirBmngSeamQA/bmng-mobile-integration-qa/.air-agents/worktrees/android-fbb-arm64-package-43857ecd` |
| Scope (Cargo/temp) | `D:/AirBmngSeamQA/android-fbb-arm64-package` — `CARGO_TARGET_DIR=…/native/target`, `TMP`/`TEMP` under scope |
| Java | Android Studio JBR |
| SDK / NDK | Local SDK; NDK **28.2.13676358** (from native build report) |
| Gradle | `D:/AirBmngSeamQA/android-toolchain/gradle-8.13/bin/gradle.bat` **`--offline` `--no-daemon`** `-PairAndroidAbi=arm64-v8a` |
| Host bindgen | `CMAKE_GENERATOR=Visual Studio 17 2022`, `LIBCLANG_PATH` + MSVC/UCRT include args (x86 recipe parity) |
| Worktree `native/target` | Not created (build artifacts stayed in scope) |

**Shell note:** `git` was denied by `.cursor/cli.json`; HEAD verified via worktree metadata. Gradle invoked through allowed `node` spawn.

## Build

- Command: `:app:assembleDebug` under `platform/android`
- Wall time: **BUILD SUCCESSFUL in 4m 18s** (34 tasks executed)
- Raw log: `D:/AirBmngSeamQA/android-fbb-arm64-package/android-fbb18574b-arm64-build.log`
- Native report (`buildAirAndroidNative`): `arm64-v8a` / `aarch64-linux-android`, API **29**, Jolt on, `orbitDerivativesMode=auto`, orbit derivatives **png-only** (3 files, **11379592** B)
- Packaged runtime manifest includes `assets/earth_bmng_august_16384.jpg` and orbit PNG derivatives (19 staged assets). Checkpoint source adds verified indexed **BMNG** admission fallback and **ETOPO** terrain cfg; ETOPO tile packs are not in the APK asset manifest (runtime/data-root contract).

## Retained artifact

| Field | Value |
| --- | --- |
| Path | `D:/AirBmngSeamQA/android-fbb-arm64-package/ground-fbb18574b-arm64-v8a-debug.apk` |
| SHA-256 | `DDA5AA30B121AA9A22DF0B8C7E4F63B713DB05461A230634E481B6325B8322D2` |
| Bytes | 100122976 |
| Package | `studio.eye.air` (debug signing) |

Scope directory retains **only** this APK and the build log (tmp/native trees removed after verify).

## Packaging checks (post-copy)

| Check | Result |
| --- | --- |
| `libair_native.so` ELF `e_machine` | **183** (AArch64) |
| `libc++_shared.so` ELF `e_machine` | **183** |
| `zipalign -c -P 16 4` (build-tools 36.1.0) | exit **0** |
| `apksigner verify --verbose` (JBR `JAVA_HOME`) | **v2 scheme: true**; v1/v3/v4 false |

## Cleanup

Scoped `cargo clean --offline` on `native/Cargo.toml` with `CARGO_TARGET_DIR` under scope: **1933288936** bytes reclaimed (target empty after clean).

## Unresolved runtime gates

No physical ARM64 device, 16 KiB page-size phone, Vulkan surface, Orbit menu path, Jolt/ETOPO/BMNG on-device admission, HOME/HOT, touch, OpenXR, store signing, or `NativeMobileAccepted`. Shader assembly and APK checks are not GPU/runtime parity evidence.