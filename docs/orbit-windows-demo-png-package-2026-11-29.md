# Windows Orbit PNG demo package (2026-11-29)

## Scope

**Normal Windows demo packaging defaults to verified pinned PNG assets.**
Durable pins live only under
`native/release-assets/orbit-world-texture-derivatives/` (png-only
`manifest.json` + `ground|night.prebaked.png`). Staging copies them into the
package-relative runtime path `assets/orbit-world-texture-derivatives/`. That
native pin tree is **not** a web runtime input.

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

## Verification

```text
node --test tests/orbit-world-texture-derivative-package.test.mjs \
  tests/native-demo-package-staging.test.mjs \
  tests/native-orbit-texture-derivative.test.mjs
```

Helpers: `verifyOrbitDerivativeExportForPackage`, `stageOrbitWorldTextureDerivatives`
(`tools/helpers/orbit-world-texture-derivative-package.mjs`, re-exported from
`tools/native-demo-package.mjs`). Contract pins:
`ORBIT_WORLD_TEXTURE_PINNED_REL`, `ORBIT_WORLD_TEXTURE_PACKAGE_REL`.

## Limits

Not publication-ready; not a browser/web asset; not offline pre-bake QA,
warmed overlap ABBA, or shader/FPS acceptance. Runtime still falls back to
authored JPEGs when packaged PNG pins are absent or invalid.
