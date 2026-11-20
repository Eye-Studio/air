# Mobile Lab Specular profile runbook — 2026-11-20

Internal executable manifest for matched Adreno Lab compact256 n=120 runs:
full-quality vs diagnostic shadows-off. No product/quality change in this doc.
Sibling attribution: `../mobile-lab-specular-attribution-c5cae0f5/docs/mobile-lab-specular-attribution-2026-11-20.md`.

## Device / Vulkan identity (compact)

Redmi Note14Pro+5G · Android16 · Vulkan Adreno810 · driver **0800.46** · Lab
default pose · render **610×1356** inside **1220×2712**. Idle animation ON.

## Build scope (read-only)

`D:/Air-QA-Temp-20261120/android-lab-profile-execution-scope.txt`:
source worktree `android-lab-profile-build-9d012666`, HEAD
`685c6c5070a2a4dab7b9ef71de707f05444e5a5e` (verify provenance), Gradle
`:app:assembleDebug --offline --no-daemon -PairAndroidAbi=arm64-v8a`, package
`studio.eye.air`, internal debug, Rust release, process-local D caches.
Scope sets `AIR_ANDROID_FRAME_PROFILE=1`; **no research flags**.

**Two compile profiling flags (required for stage ownership):**
`AIR_ANDROID_FRAME_PROFILE=1` and `AIR_ANDROID_FRAME_PROFILE_SPECULAR=1`
(`frame_profile.rs`; needs `TIMESTAMP_QUERY` + `TIMESTAMP_QUERY_INSIDE_PASSES`).
Timestamps only; pass order/ABI unchanged.

**Paired APK identity (distinguish by compile flag):**
| APK role | Extra compile flag | Effective uploaded bits (Lab + stage profile) |
| --- | --- | --- |
| A — full-quality / reference | profiling flags only | `flags0.y=1`, `flags1.z=1` |
| B — diagnostic shadows-off | + `AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF=1` | `flags0.y=0`, `flags1.z=0` together |

`AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF` is Android + Lab + active specular stage
profiling only; modes are frame-local (not Settings), reflections/graph unchanged,
never default-off in ordinary shipping builds. Host/native UI «Тени» still writes
only `settings.enable_shadows`. Record APK + `libair_native.so` SHA-256 separately
for A vs B; do not treat them as one identity.

## Hashes

| Artifact | SHA-256 |
| --- | --- |
| Working full-quality compact APK (retained) | `ea34b44f009a43d88e73fabd1232937aa9af6880921adefee2e8a86192071700` |
| Source HEAD (scope) | `685c6c5070a2a4dab7b9ef71de707f05444e5a5e` |
| `libair_native.so` for that APK | **unavailable** in retained docs — record on next receipt |
| Diagnostic B APK / lib (with `…_SHADOWS_OFF=1`) | **not built in this control batch** — record on next receipt |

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

1. Build **paired** profile APKs per scope + both stage-profile compile flags;
   B additionally sets `AIR_ANDROID_FRAME_PROFILE_SHADOWS_OFF=1`. Record each
   APK + `lib/arm64-v8a/libair_native.so` SHA-256 and source HEAD separately.
2. **A — full quality:** Lab compact256, expect logged `flags0.y=1`, `flags1.z=1`,
   shadows/reflections ON, warm ≥steady Lab, capture **n=120**:
   `frame-profile GPU … specular …`, `frame-profile specular-stages …
   summed-tile-median-ms=[Prepare,Expand,Local,sky,Solar,Compose]`, and
   SurfaceFlinger presentation median/FPS (post-menu window only). Confirm
   receipt includes `flags0.y=` / `flags1.z=` / `lab-profile-shadows-off=false`.
3. **B — diagnostic shadows-off:** same pose/resolution/warmth on the **B** APK
   (compile flag, not UI-only). Expect logged `flags0.y=0`, `flags1.z=0` and
   `lab-profile-shadows-off=true`. Capture the same three evidence lines.
4. Reverse A control optional; **restore** phone to full-quality compact APK
   `ea34b44f…` (or newly verified A build) after B.
5. Compare outer Specular residual and **stage ownership**; do not start
   Local/Solar-only opts until B stages exist. Differences are not additive.

## Prior warm evidence (reference, not substitute for B stages)

| Run | Direct ms | Specular ms | Stages | SurfaceFlinger |
| --- | ---: | ---: | --- | --- |
| Compact full (first n120) | — | 189.101 | Prep16.951/Exp37.493/Loc66.801/Sol52.669/Cmp15.152 | — |
| Reverse full-quality control | 122.909 | 197.745 | outer only | 366.936 ms / 2.725 FPS |
| All-shadows-OFF (bits unrecorded) | 13.483 | 179.273 | **totals only** | — |
| Character-BVH omit (`AIR_ANDROID_DIAG_NO_CHARACTER_BVH=1`) | 44.358 | 191.300 | totals only | — |

## Diagnostic limits

- Profile/diagnostic APK only; restore full-quality after; no split-color /
  query-bank / quality-setting shipping.
- Assembly/Naga/link ≠ GPU or visual acceptance.
- Stage timestamps include barriers; medians must not be summed as one frame.
- UI shadows-off ≠ both uniform bits; character omit ≠ all-shadows-off.
- A vs B are distinct APK identities when `…_SHADOWS_OFF` differs.
- Unresolved until B stages land: Specular residual ownership; Adreno Lab
  visual/FPS playability; lib hash for retained compact APK; B APK/lib hashes.
