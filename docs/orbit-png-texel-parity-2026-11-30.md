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
