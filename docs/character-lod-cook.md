# Character LOD Cook + Explicit Web Artifact Staging (Candidate)

Offline medium/distant astronaut LOD candidates and an **explicit post-build**
web staging path for already-built QA artifacts. Candidate-only: not a
production default, not CI/CD, not MetalFX/native runtime acceptance.

## Shared policy / loader

Canonical schema lives in `engine/character/lod-policy.mjs`
(`air.character.lod-package` v1). Browser-safe optional reader:
`engine/character/lod-package-loader.mjs`. Ordinary packaged admission marker
semantics (fixed `assets/character/lod-package`, `present:true`,
`activated:false`) match `engine/character/lod-render-state.mjs` /
`tools/build-info.mjs` (e100789e5 fixed marker contract).

Exact runtime leaves (13): `lod-package.json` +
`medium|distant/{position,normal,uv,skinIndex,skinWeight,indices}.bin`.
Cook-only extras (`validation.json`, per-level `manifest.json`) are never
staged.

## Explicit post-build web staging (not production build input)

`tools/stage-character-lod-web.mjs` stages a **supplied** cooked package into an
**already-built** web QA `dist`. It is separate from `tools/build.mjs` and must
not be wired into the ordinary production import/build closure.

```text
node tools/stage-character-lod-web.mjs --artifact <already-built-dist> --package <cooked-dir>
```

| Rule | Behavior |
| --- | --- |
| Absent `--package` | No artifact change |
| Corrupt / incomplete package | Reject **before** modifying artifact |
| Valid package | Stage exactly 13 verified leaves under `dist/assets/character/lod-package/` |
| Marker | Publish default-off `characterLodPackage` into existing `build-info.json` only after successful stage; **preserve revision** and other provenance fields |
| HTML inject | `window.__AIR_CHARACTER_LOD_PACKAGE__` into `/ground/` only (landing unmarked); inject-once |
| Cook import | Staging/runtime-assets use lod-policy + lod-package-loader only — offline cooker is not in this import closure |

Shared contract helpers: `tools/character-lod-runtime-assets.mjs`
(`validateCharacterLodPackageSource`, `stageOptionalCharacterLodRuntimeAssets`).
Marker helpers: `createCharacterLodPackageBuildMarker` /
`injectCharacterLodPackageConfig` in `tools/build-info.mjs`.

## Verification (bounded synthetic)

```text
node --test tests/build-info.test.mjs tests/character-lod-web-stage.test.mjs
```

Covers unpackaged/absent no-change, packaged 13-leaf stage + revision preserve +
marker/inject-once, and corrupt reject-before-write. No full web build, mount,
deploy, or real donor mutation required.

## Claim boundary

**In scope (candidate):** explicit post-build web artifact packaging for QA;
fixed marker semantics; policy/loader leaf validation; synthetic fixture tests.

**Not claimed:** production build/CI wiring, offline cook emit in this batch,
browser/GPU/window visual acceptance, deploy, FPS, MetalFX, native runtime
attach parity from compilation, or treating staged presence as activated LOD.
