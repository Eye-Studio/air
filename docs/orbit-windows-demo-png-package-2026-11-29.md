# Optional Windows Orbit PNG demo package (2026-11-29)

## Scope

**Opt-in packaging only.** Default `stageNativeDemo` behavior is unchanged:
authored Earth JPEGs stay on the runtime allowlist; no mandatory
`AIR_NATIVE_ORBIT_TEXTURE_DERIVATIVE` or other new environment variables.

When a verified QA export directory is supplied, staging copies lossless
`ground.prebaked.png`, `night.prebaked.png`, and a trimmed `manifest.json`
into `assets/orbit-world-texture-derivatives/` and records pins on
`package-manifest.json`. Runtime native PNG loading under `AIR_RESOURCE_ROOT`
is a **separate** gate and is **not** part of this Node packaging slice.

## CLI

```powershell
node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory> \
  --orbit-derivatives-dir <absolute-verified-export-dir>
```

Omit the flag for the legacy JPEG-only demo closure. Combine with
`--require-static-crt` when needed.

## Verification

```text
node --test tests/orbit-world-texture-derivative-package.test.mjs \
  tests/native-demo-package-staging.test.mjs
```

Helpers: `verifyOrbitDerivativeExportForPackage`, `stageOrbitWorldTextureDerivatives`
(`tools/helpers/orbit-world-texture-derivative-package.mjs`, re-exported from
`tools/native-demo-package.mjs`).

## Limits

Not publication-ready; not default demo staging; not offline pre-bake QA,
warmed overlap ABBA, or shader/runtime integration claims.
