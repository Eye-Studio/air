# Mobile Lab Specular profile runbook — 2026-11-20

Internal executable manifest for matched Adreno Lab compact256 n=120 runs:
full-quality vs diagnostic shadows-off. No product/quality change in this doc.
Sibling attribution: `../mobile-lab-specular-attribution-c5cae0f5/docs/mobile-lab-specular-attribution-2026-11-20.md`.

## Device / Vulkan identity (compact)

Redmi Note14Pro+5G · Android16 · Vulkan Adreno810 · driver **0800.46** · Lab
default pose · render **610×1356** inside **1220×2712**. Idle animation ON.

## Required paired source (instruction)

**NEW A and NEW B must both be built from identical clean runtime source**
`0be5e48b5f3f287e99e66576a4e2cfa120e43e08`, differing **only** by whether
`AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF=1` is present at native compile.
Neither historical scope HEAD `685c6c5070a2a4dab7b9ef71de707f05444e5a5e` nor
the retained full-quality APK below is eligible as A for this paired control.
`e85b78ecd` (full: `e85b78ecdf68146a2b21afe73c61676314dd694c`) is
**noninterchangeable** with `0be5e48…` (Jolt/Forest changes); do not substitute
it as the A/B pin.

## Build wiring (source-verified)

Gradle property (ABI only): `-PairAndroidAbi=arm64-v8a` →
`providers.gradleProperty("airAndroidAbi")` in
`platform/android/app/build.gradle.kts`. Native build is
`buildAirAndroidNative` → `tools/build-android-native.mjs`, which inherits the
**process environment** into Cargo (`option_env!` compile flags). There is
**no** Gradle property for shadows-off or dry-specular source; set env before
`:app:assembleDebug`.

Gradle example (from source root of the pinned clean tree):
`:app:assembleDebug --offline --no-daemon -PairAndroidAbi=arm64-v8a`, package
`studio.eye.air`, internal debug, Rust release (`native-jolt`), process-local D
caches.

**Compile env for NEW A and NEW B (both required on both APKs):**
| Env | Role |
| --- | --- |
| `AIR_ANDROID_DRY_SPECULAR_SOURCE=compact` | Android Lab selects `specular-dry-compact` |
| `AIR_ANDROID_FRAME_PROFILE=1` | Android `requested()` timestamps |
| `AIR_ANDROID_FRAME_PROFILE_SPECULAR=1` | Specular stage details |

**B only (additional):**
| Env | Role |
| --- | --- |
| `AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF=1` | with both profile flags → both shadow bits OFF |

Needs `TIMESTAMP_QUERY` + `TIMESTAMP_QUERY_INSIDE_PASSES` (specular path).
Timestamps only; pass order/ABI unchanged.
`android_lab_profile_shadows_off_compile_opt_in` is true only when Android +
all three profile envs; `effective_lab_profile_shadow_bits` forces `(0,0)` only
for Lab ∧ active stage profiling ∧ that opt-in.

**Paired APK identity (same `0be5e48…` tree):**
| APK role | Compile env | Effective uploaded bits (Lab + stage profile) |
| --- | --- | --- |
| **NEW A** — full-quality / reference | `…_SOURCE=compact` + PROFILE=1 + SPECULAR=1; **no** SHADOWS_OFF | `flags0.y=1`, `flags1.z=1` |
| **NEW B** — diagnostic shadows-off | same three + `AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF=1` | `flags0.y=0`, `flags1.z=0` together |

`AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF` is Android + Lab + active specular stage
profiling only; modes are frame-local (not Settings), reflections/graph unchanged,
never default-off in ordinary shipping builds. Host/native UI «Тени» still writes
only `settings.enable_shadows`. Record APK + `libair_native.so` SHA-256 separately
for NEW A vs NEW B; do not treat them as one identity.

## Compact256 mechanism (source-verified; not this-pin device proof)

Route (`native/src/gfx/shader_profile.rs`): Android ∧ `ShaderProfile::Lab` ∧
`option_env!("AIR_ANDROID_DRY_SPECULAR_SOURCE")` in `{1,compact,split-color}` →
`uses_dry_specular_source()`. For value **`compact`**, `graph("specular")`
rewrites to graph id **`specular-dry-compact`** (not canonical `specular`, not
`specular-dry-source` / dry384, not `specular-split-color`). Profile receipt
labels log `source-mode=` from the same env (`renderer.rs`; default string
`canonical` when unset).

ABI (`native/tools/compact-dry-specular.mjs`, tests
`native-dry-compact-specular.test.mjs` / `shader_profile` unit): dry384
`bytesPerPixel`/`SpecularCompactPixel` stride **384→256**; Base **192→64**
(drops stored `camPos`/`rd`/`primaryHit`); leaf **176** unchanged; leaf offset
**208→80**; `dryCompactBase=true`; five stages / stageOrder unchanged. Density
probe admits only `stride == 256`.

**Tile geometry vs record width:** compact**256** is the **per-pixel record
stride**, not tile edge length. Specular tiles use `glassTile.extent` with
`glassTileRecordIndex = gid.y * glassTile.extent.x + gid.x` (tight `extent.x`;
wrong fixed pitch misreads partial tiles — see dated pitch note in
`docs/android-mobile-input-and-frame-cost-2026-11-14.md`). Workgroup **8×8**;
planar tile cap **128**.

**Observed Lab tile/band evidence (historical Adreno compact256 capture at
610×1356; not NEW A/B on `0be5e48…`):** 827160 pixels; **55** tiles = **5×11**
with max tile **128×128**; right partial width **98** (`610−4×128`); bottom
height **76** (`1356−10×128`); CPU audit right98/bottom76/corner98×76. Density
counts (same historical view): active447830/827160, 20 empty / 30 full /
5 partial. Do not treat as confirmation for this pin’s NEW builds.

## Historical observations (not instructions; not eligible as A)

| Artifact | SHA-256 / id | Note |
| --- | --- | --- |
| Prior scope worktree HEAD | `685c6c5070a2a4dab7b9ef71de707f05444e5a5e` | From `android-lab-profile-execution-scope.txt` / worktree `android-lab-profile-build-9d012666`; historical provenance only |
| Working full-quality compact APK (retained) | `ea34b44f009a43d88e73fabd1232937aa9af6880921adefee2e8a86192071700` | Historical identity; **not** NEW A |
| `libair_native.so` for that retained APK | **unavailable** in retained docs — record on next receipt | |
| Diagnostic B APK / lib (with `…_SHADOWS_OFF=1`) | **not built in this control batch** — record on next receipt | |
| Noninterchangeable nearby commit | `e85b78ecdf68146a2b21afe73c61676314dd694c` | Jolt/Forest delta vs `0be5e48…`; do not use as A/B source |

## Uniforms / stage routes (traced, not invented)

ABI pack (`rhi/webgpu-uniforms.js` / `native/src/gfx/uniforms.rs`):

| Uniform | Host field | Meaning |
| --- | --- | --- |
| `flags0.y` | `enableShadows` / `enable_shadows` | Global shadow gate (dir/local/line helpers return lit if `<0.5`) |
| `flags1.z` | `enableReflectionShadows` / `enable_reflection_shadows` | Specular `mainShadows` / `reflectionShadows` / `useShaded` |

Shader consumers: `ray-shadow-*.js`, `ray-line-lights.js`, Specular batch/query
builders (`flags0.y` leaf guard; emitter early-out needs **both**
`flags0.y` and `flags1.z`). Stage IDs → profile slots
(`glass_stage_slot`): Prepare0 / Expand1 / Local(`specularLighting`)2 /
sky3 unused / Solar4 / Compose5.

Native implementation: `frame_profile::effective_lab_profile_shadow_bits` +
`android_lab_profile_shadows_off_compile_opt_in`; renderer applies frame-local
override and logs actual `flags0.y` / `flags1.z` on every profile receipt label
for both reference and diagnostic cases. Native UI checkbox «Тени» writes
**only** `settings.enable_shadows` → `flags0.y`. Native `Settings` has **no**
reflection-shadows field; `FrameState.enable_reflection_shadows` defaults **1.0**
and is reset each frame before the optional Lab profile override. **Do not claim
UI disables both without proof.** Browser has separate `enableReflectionShadows`
control; native Lab does not expose one.

Prior «All-shadows-OFF» sample (Direct **13.483** / Specular **179.273** ms)
recorded **totals only** — **exact `flags0.y`/`flags1.z` bits not retained**.
New diagnostic capture must label **actual bits**, not «reproduction».

## Matched executable procedure

1. From clean checkout **`0be5e48b5f3f287e99e66576a4e2cfa120e43e08`**, build
   **NEW A** with `AIR_ANDROID_DRY_SPECULAR_SOURCE=compact`,
   `AIR_ANDROID_FRAME_PROFILE=1`, and `AIR_ANDROID_FRAME_PROFILE_SPECULAR=1`
   only; build **NEW B** from the **same** tree with those three plus
   `AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF=1`. Use `-PairAndroidAbi=arm64-v8a`.
   Record each APK + `lib/arm64-v8a/libair_native.so` SHA-256 and confirm source
   HEAD is `0be5e48…` for both. Do not reuse `685c6c50…` or retained `ea34b44f…`
   as A.
2. **NEW A — full quality:** Lab compact256, expect logged `source-mode=compact`,
   `flags0.y=1`, `flags1.z=1`, shadows/reflections ON, warm ≥steady Lab, capture
   **n=120**: `frame-profile GPU … specular …`, `frame-profile specular-stages …
   summed-tile-median-ms=[Prepare,Expand,Local,sky,Solar,Compose]`, and
   SurfaceFlinger presentation median/FPS (post-menu window only). Confirm
   receipt includes `flags0.y=` / `flags1.z=` / `lab-profile-shadows-off=false`.
3. **NEW B — diagnostic shadows-off:** same pose/resolution/warmth on the **NEW B**
   APK (compile flag, not UI-only). Expect logged `source-mode=compact`,
   `flags0.y=0`, `flags1.z=0` and `lab-profile-shadows-off=true`. Capture the
   same three evidence lines.
4. Reverse A control optional; **restore** phone to **NEW A** (same `0be5e48…`
   build) after B. Retained `ea34b44f…` is historical only, not the paired A.
5. Compare outer Specular residual and **stage ownership**; do not start
   Local/Solar-only opts until B stages exist. Differences are not additive.

## Prior warm evidence (reference observation, not substitute for B stages)

| Run | Direct ms | Specular ms | Stages | SurfaceFlinger |
| --- | ---: | ---: | --- | --- |
| Compact full (first n120) | — | 189.101 | Prep16.951/Exp37.493/Loc66.801/Sol52.669/Cmp15.152 | — |
| Reverse full-quality control | 122.909 | 197.745 | outer only | 366.936 ms / 2.725 FPS |
| All-shadows-OFF (bits unrecorded) | 13.483 | 179.273 | **totals only** | — |
| Character-BVH omit (`AIR_ANDROID_DIAG_NO_CHARACTER_BVH=1`) | 44.358 | 191.300 | totals only | — |

## Diagnostic limits

- Profile/diagnostic APK only; restore NEW A after; no split-color /
  query-bank / quality-setting shipping.
- Assembly/Naga/link ≠ GPU or visual acceptance.
- Stage timestamps include barriers; medians must not be summed as one frame.
- UI shadows-off ≠ both uniform bits; character omit ≠ all-shadows-off.
- NEW A vs NEW B are distinct APK identities when `…_SHADOWS_OFF` differs;
  both must share source `0be5e48…` and `AIR_ANDROID_DRY_SPECULAR_SOURCE=compact`.
- Unresolved until NEW A/B stages land on device: Specular residual ownership;
  Adreno Lab visual/FPS playability; lib hash for retained compact APK;
  NEW A/B APK/lib hashes; phone GPU/presentation evidence for this pin.
