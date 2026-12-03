# Windows Orbit PNG demo package (2026-11-29)

## Scope

**Normal Windows demo packaging defaults to verified pinned PNG assets.**
Durable pins live only under
`native/release-assets/orbit-world-texture-derivatives/` (png-only
`manifest.json` + `ground|night.prebaked.png`). Staging copies them into the
package-relative runtime path `assets/orbit-world-texture-derivatives/`. That
native pin tree is **not** a web runtime input.

The same package-relative PNGs now serve native Earth, Rocket and Orbit
dry-world profiles. A fresh Windows/Jolt QA binary mounted an existing demo
package as its resource root without a derivative-directory override:
both Earth and Rocket logged verified day/night PNG hits and published z7
from the separately mounted indexed BMNG pack. This did not rebuild or
publish a demo package. The detailed BMNG pyramid is not bundled by this
PNG packaging feature.

To share an already installed indexed BMNG pack with the demo, set
`AIR_NATIVE_BMNG_DATA_ROOT` to an absolute directory containing
`assets/world/imagery/nasa-bmng-august/tiles-lod/manifest.json`, then launch
`GROUND.exe --scene earth` (or `rocket` / `orbit`). That mount opts the
scene into detailed imagery when no separate toggle is set.
`AIR_NATIVE_INDEXED_BMNG_IMAGERY=0` keeps the overview-only path even with
the mount present. Each admitted window still verifies the pinned chain.

Windowed Windows/Jolt Vulkan proof: with the external mount and no toggle,
Earth published `imagery-window/7/127/47` from the full verified pack.
On the same binary and mount, explicit `0` produced two 120-interval
profile windows with `indexed-bmng=false` and no atlas publication.

Authored Earth JPEGs remain on the allowlist for explicit JPEG-only packages and
as the runtime fallback when packaged PNGs are missing or fail pin checks.
`--orbit-derivatives-dir <absolute-export-dir>` still stages from a verified QA
export instead of the pinned tree. No new runtime environment variables.

## CLI

```powershell
# Default: verified pinned PNG derivatives
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory>

# Explicit JPEG-only (legacy closure)
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory> --orbit-jpeg-only

# Override pin source with a verified absolute QA export
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory> \
  --orbit-derivatives-dir <absolute-verified-export-dir>
```

Combine with `--require-static-crt` when needed. `--orbit-jpeg-only` cannot
combine with `--orbit-derivatives-dir`.

Optional native Earth spawn satellite (2026-11-30, off by default):

```powershell
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory> --earth-spawn-imagery
```

Stages `assets/world/imagery/nasa-blue-marble/manifest.json` plus the four
SHA-pinned z7 JPEGs for `imageryWindowAt(23, 0, 7)` only. Helpers:
`verifyEarthSpawnImageryForPackage`, `stageEarthSpawnImagery`
(`tools/helpers/earth-spawn-imagery-package.mjs`). Descriptor:
`earth-spawn-imagery-contract.mjs`. Runtime opt-in remains
`AIR_NATIVE_EARTH_SATELLITE_IMAGERY=1`.

## Verification

```text
node --test tests/orbit-world-texture-derivative-package.test.mjs \
  tests/earth-spawn-imagery-package.test.mjs \
  tests/native-demo-package-staging.test.mjs \
  tests/native-orbit-texture-derivative.test.mjs \
  tests/native-earth-satellite-imagery-admission.test.mjs
```

Helpers: `verifyOrbitDerivativeExportForPackage`, `stageOrbitWorldTextureDerivatives`
(`tools/helpers/orbit-world-texture-derivative-package.mjs`, re-exported from
`tools/native-demo-package.mjs`). Contract pins:
`ORBIT_WORLD_TEXTURE_PINNED_REL`, `ORBIT_WORLD_TEXTURE_PACKAGE_REL`.

## Limits

Not publication-ready; not a browser/web asset; not offline pre-bake QA,
warmed overlap ABBA, or shader/FPS acceptance. Runtime still falls back to
authored JPEGs when packaged PNG pins are absent or invalid.
