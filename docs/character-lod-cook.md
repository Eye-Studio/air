# Character LOD Cook + Explicit Web/Native Artifact Staging (Candidate)

Offline medium/distant astronaut LOD candidates and **explicit** staging paths
for already-built QA artifacts / native runtime packages. Candidate-only: not a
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

## Explicit bounded local QA web bundle (not production / not a release)

`tools/build.mjs --qa-out <absolute-external-dir>` compiles the same JS/CSS/HTML
surface helpers as production into a **new** absolute directory outside the
source tree. Default `node tools/build.mjs` → `dist/` and provenance tests stay
unchanged. QA mode refuses relative/in-tree/`AIR_BUILD_REVISION`/dirty trees and
preexisting targets; it does **not** copy large static donors.

Writes only: hashed prelude/app/character/css (+ planet-detail worker),
`ground/index.html`, and schemaVersion 1 `build-info.json` (exact clean Git
revision, `dirty:false`). Missing donors (document, do not invent): `assets/`,
`shaders/compute/`, `pkg/`, `vendor/jolt-physics/`, `dzin.mp3`, landing `/`,
public `/docs/`, BMNG compatibility copies. Candidate host for
`stage-character-lod-web` only — not deployable release input.

```text
node tools/build.mjs --qa-out <absolute-new-dir-outside-repo>
node tools/stage-character-lod-web.mjs --artifact <that-dir> --package <cooked-dir>
```

## Explicit post-build web staging (not production build input)

`tools/stage-character-lod-web.mjs` stages a **supplied** cooked package into an
**already-built** web QA artifact (production `dist` or `--qa-out` bundle). It
is separate from ordinary production build wiring and must not be imported into
the production build/CI closure.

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

## Explicit native / Android runtime packaging (optional input)

`tools/native-runtime-assets-package.mjs` (`stageNativeRuntimeAssets`) and the
Android wrapper accept an optional explicit cooked package directory. Default
output stays the ordinary schemaVersion 1 inventory (no LOD entries). When the
option is set, the shared validator appends exactly 13 `{path,bytes,sha256}`
entries under `assets/character/lod-package/`; no new manifest fields (Android
Rust `deny_unknown_fields`).

```text
# optional API
stageNativeRuntimeAssets({ destination, rocket, characterLodPackageDir })

# Android CLI (old two-arg form preserved)
node tools/android-assets-package.mjs <rocket-mission.json> <new-output-directory>
node tools/android-assets-package.mjs <rocket-mission.json> <new-output-directory> \
  --character-lod-package <cooked-dir>
```

| Rule | Behavior |
| --- | --- |
| Unset / blank `characterLodPackageDir` | Default inventory unchanged |
| Absent / corrupt package | Reject **before** creating the destination |
| Valid package | Append exactly 13 verified leaves; casefold uniqueness + size budgets apply to the combined inventory |
| Manifest | schemaVersion 1 `{files:[{path,bytes,sha256}]}` only; written **last** after copied SHA checks |
| Cook-only extras | Never staged |

## Verification (bounded synthetic)

```text
node --test tests/build-info.test.mjs tests/character-lod-web-stage.test.mjs
node --test tests/native-runtime-assets-package.test.mjs
```

Covers unpackaged/absent no-change, packaged 13-leaf stage + revision preserve +
marker/inject-once, corrupt reject-before-write, native default/strict JSON shape,
native/Android optional LOD append with no mutation on corrupt input, and
`--qa-out` path/provenance gates (absolute/outside/no-overwrite/no-fake-revision).
No full web build, APK, Cargo, GPU, mount, deploy, or real donor mutation required.

## Character LOD QA serve / harness (dual-root, no listen by default)

```text
node tools/serve-character-lod-qa.mjs --out <abs-staged> --donor <abs-donor>
node tools/serve-character-lod-qa.mjs --out <abs-staged> --donor <abs-donor> --listen
node --test tests/character-lod-qa-serve.test.mjs
```

Staged out owns `/ground/`, `build-info.json`, hashed bundles, and the 13 LOD
leaves. Donor supplies RO `assets/` `pkg/` `vendor/` `shaders/` plus audio via
either `<donor>/audio/dzin.mp3` (synthetic dir) or `<donor>/dzin.mp3` (root-file
layout). Audio routing is constrained to `/audio/dzin.mp3` only — never mount
the whole donor root as `/audio` (that would expose old JS/HTML). Default CLI
verifies only (`listen: not-run`); `--listen` binds `127.0.0.1`. No browser/GPU.

## Claim boundary

**In scope (candidate):** explicit bounded QA web bundle output; explicit
post-build web artifact packaging for QA; optional explicit native/Android
inventory packaging; fixed marker semantics; policy/loader leaf validation;
synthetic fixture tests.

**Not claimed:** production build/CI wiring, offline cook emit in this batch,
browser/GPU/window visual acceptance, APK/Cargo/GPU runtime, deploy, FPS,
MetalFX, native runtime attach parity from compilation, treating staged
presence as activated LOD, or QA bundles as complete releases (donors missing).
