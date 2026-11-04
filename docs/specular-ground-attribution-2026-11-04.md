# Useful Ground Specular Capture And Attribution

## Real Source And View

Successor to `specular-native-replay-2026-11-04.md`: this is a new useful reflected
ground workload, not a repeat of the inactive orbital overview. Reused Chrome4/
tab1570324723 and existing HTTPS16564, staging the reviewed browser artifact in
exclusive `/tests/specular-frame-capture-20261104-v2/`. Regular entrypoint and
public runtime were not changed. Bundles app.f39e493984/character.173cd941e2/
styles.be87a848e6 match the previously reviewed build on9ecce547 plus host edits;
they are not represented as a fresh build of the later native diagnostic commit.

Opened Earth from its actual menu, with geographic camera22.99973deg/0deg/370m,
pitch-45deg, geoSun=1. The Sun override is an explicit controlled capture setting,
not claimed ordinary scene lighting. Physics/time were not frozen. House and
moving spheres were visible; no actor workload in free view. The current selected
bank was single-point-v3/cloudsOFF, unlike the old full-bank orbital witness.

Core rendered while optional reflections compiled, without reloading/restarting.
Observed Chrome compile times: Prepare58ms, Expand4515ms, Lighting8042ms,
SolarLighting31184ms, Compose51ms; aerialFieldProduce12831ms/Resolve12866ms later.
These are this source-bank observations, not comparable cold/warm performance
claims against the orbital full bank. Console GPU errors empty; existing FBX
SpecularFactor/skin-weight warnings remain. Browser RAF was often about1s and
GPU clocks were not controlled, so no foreground FPS claim is made.

Clicked one explicit default512MiB capture. Frame217, full788x559/slot0,
26inputs+1output/12tiles/433945096bytes saved to
`C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc`.
SHA-256 `7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
CPU semantic admission passes; no nonfinite output half words. Output differs
from litColor in28828 RGB pixels/86424 RGB components, maxabsolute30.9462890625.
`tools/inspect-specular-capture.mjs` now compares only RGB against actual opaque
litColor(group1:4), separately from legacy whole-buffer fxScratch equality: alpha
contains distance metadata and must not be mistaken for reflected contribution.
Tests cover alpha-only changes, finite half values and nonfinite values.
Tracked inventory: `docs/evidence/specular-ground-frame-20261104.json`.
After verifying the file and image, returned the same tab to MENU before replay.

## Native Replay Does Not Pass Exactness

Used the unchanged captured source/layouts/resources/tiles in specular-replay,
Vulkan RTX3060Ti. Initial pipeline wall times12.4546/2220.8465/7645.9226/
22507.2486/16.3724ms. Both repetitions differ in460 of1761968 half words; first
pixel540,153/R actual13495 vs expected13496. Maxabsolute0.087890625; no nonfinite
values. Normal whole-pass intervals48.639872/22.328416ms include a first-use cost
and are not a benchmark. Process exits1 as designed. The tolerance remains zero.
The cause of these browser/Vulkan differences is NOT established. Similar
counts/first differences alone do not prove that only rounding differs.

Thus the prior orbital exactness witness does NOT generalize to active reflected
paths. Do not accept a shader candidate or silently loosen the quality criterion
using this file. Next acceptance needs same-backend browser replay or explicit
cross-backend error diagnosis; source reuse is not bitwise output proof.

## Grouped Attribution

New optional `profile-stages` mode requires TIMESTAMP_QUERY_INSIDE_PASSES. It
inserts a unique pair around every captured tile/stage dispatch, preserving one
compute pass, all bindings, all five stages and tile order. Whole-pass queries
remain0/1;122total queries for12x5. The query budget is checked before GPU creation;
overflow/oversize rejects rather than splitting the schedule. Normal mode retains
only two whole-pass queries. No default game profiler/render schedule changed.

```text
cargo run --offline --manifest-path native/Cargo.toml --bin specular-replay -- CAPTURE.airspc vulkan profile-stages
```

Actual two instrumented repetitions (milliseconds summed over12tiles):

| Stage | Repeat0 | Repeat1 |
| --- | ---: | ---: |
| Prepare | 1.413120 | 1.401856 |
| Expand | 10.670080 | 8.544256 |
| Local Lighting | 0.187392 | 0.183296 |
| Solar Lighting | 10.600448 | 11.148288 |
| Compose | 0.445440 | 0.441344 |

Whole grouped intervals23.371296/21.774496ms; same460 browser-reference mismatches,
zero nonfinite values. This attributes cost; instrumentation/two samples/cross-
backend exactness failure mean it is NOT an optimization acceptance or FPS claim.
Both expensive paths demonstrably contribute: omitting Solar gives80892 mismatch
words/maxabsolute31.0751953125; omitting Expand gives44237/maxabsolute31.0283203125,
on both repetitions, all exit1. These are negative controls, not speedup variants.
Result/source/executable hashes: `docs/evidence/specular-ground-replay-20261104.json`.

## Compile Audit And Next Gate

One bounded read-only Codex shader worker examined the earlier full-bank captured
Solar closure.132functions/26syntactic loop sites vs Local113/15; source length
alone is not an explanation. Solar reaches scalar body queries through sky
atmosphere opticalDepthToSun, surface/camera transmission and directionalShadow.
`ray-atmosphere.js` has12view samples and4density samples; the body query reaches
`global-relief.js::intersectGlobalReliefDistance` with an up-to1024-step loop and
two sample sites. Constant propagation can remove paths (waterMode=false and
traceBody=false), so syntactic expansion is NOT compiler IR/runtime work.
Worker closed; no edits or driver-cause claim. A possible future DontInline
SPIR-V boundary experiment is unexecuted/native-only, not a selected production
fix or a reason to repeat closed root/LUT/coherence trials.

Useful workload and cost localization are now concrete. Exactness across the
two backends remains FAILED, and the full original performance/quality/parity/
world/water/mobile/XR/store goal remains active. No public/default promotion.

Final checks:6Rust testsPASS(.02s), including query-budget admission;3inventory
testsPASS. FullNode3204total/3152PASS/52skips/0fail63922.3559ms, after Cargo.
No npm browser build repeated: only native diagnostics/inventory/tests/docs changed.
Next selected implementation is a loopback browser AIRSPC01 replay owner using
the existing decoder/semantic admission and exact submitted WGSL/layouts, with
restore/poison/full readback and proper retirement. Its same-backend output gate
will distinguish replay correctness from the observed Vulkan differences. Do
not add another tolerance or rerun the inactive orbital witness for this purpose.
