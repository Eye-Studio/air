# Split-color Adreno qualification — rejected

Result: **known unsupported on the tested Adreno810 configuration**. This is a
pipeline-link failure, not a performance result. It does not establish failure
on every Adreno GPU or future driver. Source/Metal correctness evidence remains
separate: [host receipt](specular-split-color-native-metal-2026-11-14.md).

## Provenance and admission

Redmi Note14Pro+5G / Android16 / Vulkan Adreno810. Driver0800.46,
Qualcomm build40e1860a19/I92acee8328, compilerE031.47.18.36, build2025-06-20.
Same Lab spawn,610x1356 inside1220x2712, full character/BVH, shadows/reflections,
original ray equations and quality. No graphics preference changes.

Both APKs were built from d422f37c (host f6e350c7 plus opt-in diagnostic source
SHA/label logging). Native Jolt/release code, arm64-v8a, same assets/signing and
host code. A requests compact dry AoS256; B requests shared split-color-v1.
Both enable the same timestamp diagnostics. Default selection is unchanged.

| APK | SHA-256 |
|---|---|
| A, accepted compact control | 891518cb08df5e1a56512e353392c533b81ba12a685b0691e4dcb179282330aa |
| B, OFF split-color candidate | 1ac37c9fe609e076f1d18cecf80c35f8a3c87ea2c354a69d3def1a3f9fd752dc |

The diagnostics hash the ACTUAL WGSL after native adaptation, immediately before
module creation. All five Direct source IDs match between A and B. Each of the
three attempted B Specular inputs matches the exact shared exported file bytes:

| B stage | Actual input SHA-256 |
|---|---|
| Prepare | b489b492320cf91f50ce149215146f4df3f773d98219e4600590a53c0cde46d2 |
| Expand | 45b0b3d940f1214f74887f222b7556f232a4c7a9b85f27e6c77f3e3f2db69896 |
| LocalLighting | b6252a5197dbab8bc7c4d5e693596d0cea3e2dc3f8e64906c857b97470ca4a11 |

Observed graph ID is specular-split-color/layout split-color-v1, not a silent
canonical fallback. The original176-byte leaf adapter was NOT applied. Source
hashes for A's five adapted stages and all Direct stages, APKs, screenshots and
raw logs remain in the originating chat work directory/provenance JSON.

## First B compile/link attempt

Prepare linked in47ms and Expand in236ms. LocalLighting began at02:53:35.612UTC;
at02:53:37.162UTC wgpu-hal reported:

```text
Vulkan compute pipeline Some("specularLighting") failed: ERROR_UNKNOWN
GPU device lost (Unknown): Unexpected error variant (driver implementation is at fault)
```

The second line is the observed wgpu diagnostic, not an independently proven
compiler root cause. Failure occurred during pipeline creation, before complete
reflection target execution. Solar and Compose were not reached. There is no
qualified B full-quality frame,120-frame GPU sample or SurfaceFlinger FPS result.
Base-scene frames during warmup cannot substitute for this missing candidate.

The existing bounded device-loss path stopped the scene and returned to the
menu with the GPU-error panel. This was observed in a screenshot. No second B
launch, shader rewrite,176-byte workaround or driver-setting experiment occurred.

Metadata/limit fallback does NOT cover this device-loss failure. It is unsafe to
pretend the lost device can continue by choosing the old source. The accepted A
APK was reinstalled and the scene reopened in a new process.

## Controls and restoration

A1 warmed120-frame medians: GPU Direct123.000/Specular193.987ms; CPU encode4.187/
present319.125ms (wall durations, not CPU task-clock). SurfaceFlinger124intervals
median358.596771ms/2.78864753FPS. Per-stage medians are not summed as whole-frame
time. A1's visible full model/shadows/reflections were inspected before B install.

A2 restored warmed120-frame medians: GPU Direct122.614/Specular190.400ms;
CPU encode4.461/present314.635ms. SurfaceFlinger124intervals median358.596770ms/
2.78864754FPS. All ten actual Direct/Specular input IDs match A1. No Vulkan
pipeline/device-loss errors were found in either A control. The restored full
model, shadows and reflections were observed in the same Lab view.

Observed startup pipeline-ready wall times (ms), NOT frame GPU timings:

| Stage | A1 | B | A2 restore |
|---|---:|---:|---:|
| Prepare | 52 | 47 | 53 |
| Expand | 232 | 236 | 213 |
| LocalLighting | 1886 | link failed | 1665 |
| SolarLighting | 691 | not reached | 619 |
| Compose | 25 | not reached | 19 |

A1 Specular stage GPU medians: Prepare18.407/Expand38.863/Local68.151/
Solar53.477/Compose14.894ms; A2:17.996/38.031/66.658/52.833/14.740ms.
These stage quantiles are not summed as a whole-frame median. No equivalent
B series exists. Startup is observed sequentially with persistent driver caches;
it is not a controlled cold-cache compilation comparison.

The intended A/B/A experiment is
INCOMPLETE because B failed its first link gate; successful A controls never
qualify B performance. No speedup, startup improvement or image-equivalence claim
is made for Adreno. No candidate default/export promotion.

## Closed boundary

Keep shared source/native split-color opt-in labeled known unsupported on this
tested Adreno810 driver; Metal acceptance does not override this rejection.
No further color-store spelling/dependency sweep was started. After review,
Android work stops here; other project gates require a separate work decision.
