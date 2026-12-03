# Android Orbit Indexed Shadow BVH QA (2026-12-03)

## Scope

Matched QA **frame-profile** APKs on a single owned host (GFXStream-class Vulkan
surface, not physical ARM retail proof). Protocol: Orbit, warm **540×1200**,
Reflections **on**, three arms **legacy → indexed → legacy** (A/B/A), **120-frame**
`frame-profile` medians after shared warmup rules. Source checks only; this batch
did not rebuild, install, capture traces, or download artifacts.

**Not** store acceptance, phone FPS, cold-compile parity, or proof that indexed
routing is enabled in default APKs.

## Opt-in (source)

Indexed shadow BVH runtime shaders activate only when
`AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME=1` at **native build** time
(`native/build.rs` → `air_native_indexed_shadow_bvh_runtime`, profile
`world-dry-relief`). On **Android**, live A/B between legacy and indexed upload
requires **both**:

- Cargo feature `android-frame-profile` (Gradle `-PairAndroidFrameProfile=1` →
  `tools/build-android-native.mjs --frame-profile`), and
- Build env `AIR_NATIVE_INDEXED_SHADOW_BVH_ANDROID_QA_ARM=legacy|indexed`
  (baked as `option_env!` / `rustc-env`; **not** adb shell process env).

Non-Android hosts may use `AIR_NATIVE_INDEXED_SHADOW_BVH_LIVE_QA=1` and
`AIR_NATIVE_INDEXED_SHADOW_BVH_LIVE_ARM=legacy|indexed` instead
(`native/src/gfx/native_character.rs`). Default release/debug APKs without the
above flags keep legacy behavior.

## Matched A/B/A medians (120 frames, final window)

| Arm | Present cadence ms | Character upload ms | GPU glass ms |
| --- | ---: | ---: | ---: |
| Legacy A | 77.556 | 43.623 | 33–34 |
| Indexed B | 49.702 | 19.833 | 33–34 |
| Legacy A′ | 77.317 | 43.483 | 33–34 |

Interpretation: indexed arm lowers **CPU** upload medians with **unchanged** GPU
glass tile medians in this run; cadence medians move with the indexed arm but are
not isolated FPS. Control drift A vs A′ is within normal window noise for
cadence/upload.

## Warmup vs steady (coordinator receipt)

First indexed window after swap: **197.322 ms** gap, **142.695 ms** in acquire
bucket vs return-to-legacy warmup **123.537 ms** (not a 120-frame median).

Indexed-window **Perfetto** slice (coordinator query, tooling **v55.1**):
**201.511 ms** wall gap — **62.821 ms** acquire, **59.028 ms** encode (incl.
**35.154 ms** allocation, **28.705 ms** submit). Same trace SQL on
`android_main`: **AcquireNextImageKHR ~61.86 ms**; child **dequeueBuffer ~61.22 ms**
and **waitForBufferRelease ~61.12 ms** overlapping host
**presentAndGetReleaseFences ~209.84 ms**. Timelines overlap; this is **surface /
compositor buffer lifecycle**, not demonstrated GPU completion stall or Glass pass
regression.

## Reproducible Perfetto capture and query (internal)

1. Build paired APKs with `-PairAndroidFrameProfile=1` and
   `AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME=1`, arms
   `AIR_NATIVE_INDEXED_SHADOW_BVH_ANDROID_QA_ARM=legacy` vs `indexed` (separate
   Cargo invocations).
2. Install one arm, menu → Orbit, enable Reflections, warm to 540×1200; start
   system trace (Perfetto UI or `perfetto` CLI with app + sched + gfx categories;
   duration covers one indexed arm entry after legacy control).
3. Pull `*.pftrace` / `trace.pb`; open in **trace_processor_shell** (v55.x+).
4. Example slices (adjust process name / tid as needed):

```sql
SELECT name, dur/1e6 AS ms
FROM slice
WHERE name GLOB '*AcquireNextImageKHR*'
   OR name GLOB '*dequeueBuffer*'
   OR name GLOB '*waitForBufferRelease*'
   OR name GLOB '*presentAndGetReleaseFences*'
ORDER BY ts LIMIT 50;
```

5. Correlate with logcat `frame-profile` lines for the same scene tag; do **not**
treat acquire-heavy warmup as proof of shader or BVH correctness.

Retain raw traces under coordinator-owned evidence trees only; do not paste
paths, device IDs, or full logs into `website/docs`.

## Source checks (this milestone)

- Read `native/build.rs` (`emit_android_indexed_shadow_bvh_qa_arm`,
  `emit_indexed_shadow_bvh_runtime_build_contract`).
- Read `native/src/gfx/native_character.rs` (Android `option_env!` arm selection).
- Prior GFXStream Orbit frame-profile baseline remains in public mechanisms
  (cadence ~77 ms / glass ~32 ms); this receipt **adds** indexed A/B/A numbers
  only where coordinator supplied them — **not** re-run here.

## Open gates

Physical ARM64, retail GPU timestamps parity, sustained thermal behavior, visual
shadow correctness, default APK without QA flags, and whole-game acceptance remain
**OPEN**. Indexed warmup acquire cost needs separate controlled trace on target
hardware; not closed by this doc batch.