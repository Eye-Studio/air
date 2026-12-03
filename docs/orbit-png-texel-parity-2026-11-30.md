# Orbit PNG texel parity (CPU probe, 2026-11-30)

QA-only evidence for the opt-in lossless Orbit PNG export path in
`native/src/bin/texture-load-probe.rs`. Not a packaging-helper gate, not a GPU
upload/readback check, and not a shipped demo claim.

## Result

Offline **release** `texture-load-probe` on scratch HEAD `661ebc6b`, scene
`world`, cap `ORBIT_WORLD_TEXTURE_CAP` (4096):

| Field | Value |
| --- | --- |
| Ground / night dims | both **4096×2048** |
| PNG vs runtime-prepared RGBA | byte-exact match (probe round-trip decode) |
| Ground `pngDecodeRgba` | 46.70 ms |
| Night `pngDecodeRgba` | 57.25 ms |
| Source CPU probe `total_ms` | 2394.4 |
| DefaultHasher fingerprint | `463c29b5deb2de01` |
| Packaging helper / pngjs | not run in this pass |
| GPU / window | not opened |
| Export artifacts | deleted after inspection (no durable RGBA/PNG retained) |

Separately (same HEAD, temporary `node_modules` junction for `pngjs`): **15/15**
fixture tests passed for
`tests/native-orbit-texture-derivative.test.mjs`,
`tests/orbit-world-texture-derivative-package.test.mjs`, and
`tests/native-demo-package-staging.test.mjs`.

## Reproduce (from source)

Build once offline release:

```text
cargo build --offline --release --manifest-path native/Cargo.toml --bin texture-load-probe
```

Export requires an **existing** empty directory; unset / `0` / `1` keep
fingerprint-only behavior (`AIR_NATIVE_ORBIT_TEXTURE_PNG_EXPORT`):

```powershell
$env:AIR_NATIVE_ORBIT_TEXTURE_PNG_EXPORT = '<existing-empty-dir>'
# optional when cwd is not already the resource mount:
# $env:AIR_RESOURCE_ROOT = '<repo-or-package-root>'
cargo run --offline --release --manifest-path native/Cargo.toml --bin texture-load-probe -- world
```

Probe writes `ground|night.rgba.bin`, `ground|night.prebaked.png`, and
`manifest.json` (`purpose=orbit-native-world-texture-qa-prebake`), refuses
existing outputs, and panics if decoded PNG pixels differ from
runtime-prepared CPU RGBA.

## Limits

- CPU decode/resize/export only; no Vulkan/WebGPU texture bind or image parity.
- Fingerprint is a same-toolchain differential check, not a portable asset hash.
- Optional packaged-manifest pin compare runs only when
  `assets/orbit-world-texture-derivatives/manifest.json` is already present.
- This document does not stage `--orbit-derivatives-dir` or claim Windows demo
  publication readiness.

## Successful PNG-only Vulkan A/B (PNG-first, 2026-11-30)

**Qualified only as hidden-process QA.** Preserves a successful PNG-only Vulkan
pair on pinned HEAD `615f29a57`. Not clean-HEAD binary equivalence, not default
release packaging, not browser parity, not FPS or visual JPEG/PNG equivalence.

Source summary:
`D:/AirOrbitB639Run-20261130/orbit-live-pair-pngfirst/pair-summary.log`
(`timestamp_utc=2026-11-30T14:49:52.5899812Z`).

| Field | Value |
| --- | --- |
| Pinned commit | `615f29a57` |
| GPU / backend | NVIDIA GeForce RTX 3060 Ti, Vulkan |
| Scene texture cap | 4096px |
| QA binary | `orbit-texture-qa.exe` |
| Exe sha256 | `fcd7b8a7d46ec98202507ce15f4208e601d1553f1f3bcafbffc95f3ed2911448` |
| Binary provenance | built with **existing local timing edits** already present in the worktree; **not** a clean `615f29a57` tree build and **not** the default release `gl-native` artifact |
| Staging | `stageOrbitWorldTextureDerivatives` → `assets/orbit-world-texture-derivatives` (**png-only**; no `.rgba.bin`); `stage_total_bytes=11379592` |
| Order | **PNG then JPEG**; derivative env unset both arms; packaged path only for PNG; staged PNG removed before JPEG |
| Stop policy | hard **25s** wall cap per arm (`STOP_REASON=cap_25000ms`); path-verified owned `orbit-texture-qa` PID only |

### Per-arm startup / reflection timing (ms)

| Milestone | PNG (arm1) | JPEG (arm2) |
| --- | ---: | ---: |
| `textures_ready_ms` | 758.493 | 2979.582 |
| `core_ready_ms` | 848.49 | 3087.572 |
| `first_orbit_present_ms` | 872.909 | 3113.221 |
| `reflection_attach_ms` | 14824.68 | 3176.256 |
| `specularSolarLighting` (all-stage ready) | **13864** (cold) | **8** (warm) |
| Pass-window atmosphere / glassSolarLighting | 7 / 9 | 6 / 9 |

Both arms: `scene_selection=True`, `warmup_failed=False`, `scene_gate_fail=False`.

### Derivative hits and fallbacks

- PNG arm: `derivative_hits_helper=ground,night`;
  `derivative_hits_png_package=ground,night`; **two PNG hits**;
  `derivative_hits_rgba=` empty; `derivative_fallbacks=` empty (**no raw RGBA fallback**);
  `jpeg_resize_proof_lines=0`.
- JPEG arm: no derivative hits; `jpeg_resize_proof_lines=2`
  (`earth_bmng_august_16384.jpg`, `earth_black_marble_8192.jpg` resize proofs).

### Ambient warm-cache limitation

Shared `TEMP`/`TMP` under `orbit-live-pair-pngfirst` for both arms. PNG-first then
JPEG therefore inherits a **warmed driver/shader cache** from arm1; prior
machine/driver cache may already warm atmosphere. This is **not** a cold-isolated
compile comparison. The cold `specularSolarLighting` cost sits on the PNG-first
arm (13864 ms); JPEG sees 8 ms after that warm.

### Cleanup

Exact export files + empty export dir + `pngjs` junction + empty `node_modules`
removed after the pair; staged PNG files removed before JPEG; no recursive
removal. Post-clean: `WORK_TOP_COUNT=0`, `WORK_RECURSIVE_FILE_COUNT=0`.
PID 1992 and browsers untouched; no builds/edits during the pair run.

## Android debug APK package PNG startup A/B/A (2026-12-03)

**Qualified only as emulator frame-profile QA.** Three serial Orbit menus on the same
x86_64 debug APK lineage (Goldfish GFXStream → host NVIDIA GeForce RTX 3060 Ti,
540×1200, `-PairAndroidFrameProfile=1`). Not a physical Android device, not a store
or public deployment claim, not display FPS, and **not** a cold shader or cadence win.

Receipt logs (operator machine, not published):

| Arm | Log file |
| --- | --- |
| A base (JPEG assets) | `D:/AirBmngSeamQA/orbit-present-gaps-android.log` |
| B PNG package (explicit validated export) | `D:/AirBmngSeamQA/orbit-present-gaps-android-png.log` |
| A return (JPEG assets) | `D:/AirBmngSeamQA/orbit-present-gaps-android-jpeg-return.log` |

### Binary and staging checks

| Field | Value |
| --- | --- |
| Stripped APK `libair_native.so` SHA-256 (all three arms) | `4096E125F983609B8D142AEFE983CC0412B8EA141729F9399613DFC06FE79AE9` |
| PNG arm extra staged payload | `11379592` B (`stageOrbitWorldTextureDerivatives`: 2× `ground|night.prebaked.png` + `png-only` manifest under `assets/orbit-world-texture-derivatives/`) |
| Packaging modes exercised in batch | Explicit absolute `airAndroidOrbitDerivativesDir` for B; separate `airAndroidOrbitDerivatives=auto` build without an override reproduced the same library and asset-manifest SHA-256. JPEG controls were built before this packaging change. The new `off` selector was checked at CLI level. |

Sources: [`tools/helpers/orbit-world-texture-derivative-package.mjs`](../tools/helpers/orbit-world-texture-derivative-package.mjs) (`resolveOrbitDerivativeExportDir`, `stageOrbitWorldTextureDerivatives`), [`tools/native-runtime-assets-package.mjs`](../tools/native-runtime-assets-package.mjs), [`tools/build-android-native.mjs`](../tools/build-android-native.mjs), [`platform/android/app/build.gradle.kts`](../platform/android/app/build.gradle.kts).

### `first-base-present-ms` since shared Pro warmup (log-derived)

Frame-profile line: `frame-profile orbit CPU present-cadence first-base-present-ms=… since-warmup-start (not display FPS)`.

| Arm | ms |
| --- | ---: |
| A base (JPEG) | 17549.119 |
| B PNG package | 4812.398 |
| A return (JPEG) | 18925.203 |

Emulator/shared warm state between reinstalls is **not** cold-isolated. The JPEG return reproduced the slower first present and resize, but these timings are not physical-phone startup or shader compile measurements.

### Derivative hits and JPEG fallback

- **PNG arm (B):** both slots logged `manifest hit 4096x2048 png (package decode)`; no authored-world JPEG resize lines.
- **JPEG arms (A, A return):** `texture "earth_bmng_august_16384.jpg"` and `texture "earth_black_marble_8192.jpg"` with CPU resize to 4096×2048; **no** packaged PNG hit lines.
- **JPEG fallback / cap:** with derivatives **off** or pinned export **missing/invalid**, packaging stages **no** lossless tree (`resolveOrbitDerivativeExportDir` auto miss); runtime loads authored JPEGs and resizes to scene cap (`ORBIT_WORLD_TEXTURE_CAP` 4096). Packaged PNG path is what removes those resize lines; cap mismatch or absent manifest remains a **missing-PNG fallback** path, not a separate Android-only codec.

### Limits and open gates

- Same as Windows packaging doc: CPU/export pins and package staging only; no claim that emulator ms transfer to phones.
- Physical ARM64 install, fair cold startup, whole-graph/visual acceptance, and Play publication remain **open**.
- Coordinator publish batch only; this section does not merge implementation.
