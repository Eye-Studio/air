# Native orbit GPU attribution

Later all-tile attribution: `docs/glass-all-tile-profile-2026-10-16.md`.
The old first-tile timings below are historical and must not be extrapolated;
current whole-glass Expand measured15.60ms across all15tiles. Still not10ms.

## Scope

Primary working tree, default-Jolt Debug executable, Vulkan on RTX 3060 Ti.
The ordinary fullscreen Orbit HUD previously showed about 5 FPS and nvidia-smi
reported 100% GPU, 1890 MHz, about 164 W. These are not per-pass measurements.
No website release or improvement is claimed here.

The existing scene smoke uses a hidden 1280x720 window, pixel_scale 2 and actual
640x360 rendering. It waits for the full graph, warms 120 frames and measures
120 frames with blocking GPU timestamp readback. This is not normal gameplay
FPS and not a matched fullscreen benchmark. Settings retain Ray, shadows,
reflections, motion blur and post effects; coverage AA is off. The smoke fixes
shader time and disables handheld camera. Its `passed` flag proves its existing
finite/environment/character/physics gates, NOT the 10ms performance target.

## Whole-Family Baseline

```powershell
./native/target/debug/gl-native.exe --scene-smoke orbit --smoke-output .air-agents/orbit-profile-20261016
```

Actual local `report.json`: passed true, all timing counts 120.

| Interval | Median ms |
| --- | ---: |
| Whole GPU encoder | 72.466432 |
| Glass | 54.657024 |
| Direct | 10.247168 |
| Glossy | 4.112384 |
| Specular | 2.228224 |
| Trace | 0.083968 |
| Atmosphere final pass | 0.029696 |
| CPU update | 0.1638 |
| CPU encode/submit | 6.2932 |

The final atmosphere pass is not all atmospheric work: secondary paths can
evaluate atmosphere inside the glass family. Do not optimize the final pass
based on its label or assume glass cost is only intersection/refraction.

## Optional First-Tile Probe

`native/src/gfx/gpu_timer.rs` captures `AIR_PROFILE_GLASS_FIRST_TILE=1` when an
opt-in scene-smoke timer is created. Normal gameplay has no such timer and its
dispatch path is unchanged. `native/src/gfx/pro.rs::profile_glass_first_tile`
measures the first glass tile's four stages in separate compute passes, then
all remaining tiles in one `glass-tail` interval. Scratch remains tile-major;
stage depth/read-only binding policy uses the production tables. This bounded
five-query-pair design does not grow with resolution. No nested timer scopes.
Incomplete glass families retain the ordinary pending-family copy path.

```powershell
$env:AIR_PROFILE_GLASS_FIRST_TILE='1'
try {
  ./native/target/debug/gl-native.exe --scene-smoke orbit --smoke-output .air-agents/orbit-glass-stages-20261016
} finally { Remove-Item Env:AIR_PROFILE_GLASS_FIRST_TILE }
```

Actual report passed true, all timing counts 120; whole GPU median72.544256ms.

| First tile only | Median ms |
| --- | ---: |
| glassPrepare | 0.750592 |
| glassExpand | 1.171456 |
| glassLighting | 0.099328 |
| glassCompose | 2.068480 |
| All remaining tiles, all stages (`glass-tail`) | 50.539520 |

Do not multiply the first tile's costs by tile count or label them whole-frame
stage totals: its material, view and clipped geometry distribution differ.
The extra pass/timestamp overhead is included. The new report field
`timing.glass_stage_profile` explicitly describes this scope.

## Preservation And Limits

Baseline and first-tile runs have identical SHA-256 for `scene.png` and
`direct-records.bin`. HDR is NOT bitwise equal: scene has55 changed half words
of921600, maximum raw-u16 distance2; post has62 changed words, maximum distance6.
These are observed differences, not an approved tolerance or proof of cause.
A default-path A2 repeat (`.air-agents/orbit-profile-repeat-20261016`) also
passes all existing smoke gates: GPU72.615936ms, glass54.794240ms, 120samples.
Against A1 it has26 changed scene half words (maximum raw-u16 distance1) and15
changed post words (maximum distance6). PNG/direct records remain exact. Thus
the baseline itself is not bitwise deterministic; this does not establish the
cause or excuse arbitrary new differences. Keep the diagnostic opt-in and do
not present it as an optical renderer fix or numerical-equivalence acceptance.
Three timer decoder tests passed; Debug app rebuilt successfully16.50s.
After the probe, full default-Jolt native application units passed182 tests,
5 ignored, zero failed/filtered,25.37s. Log:
`.air-agents/native-orbit-profile-full-unit-20261016.log`.

Profile-enabled executable SHA-256:
`934E66FFFAC9ECB5F08C7C6CFBCE6EB387E8867FB64216DF53943040703B29A3`.
Source blob identities: gpu_timer.rs
`ce5dcce30f1aed9c5e6cdb810aaca95dbe85acb1`, pro.rs
`b24cb3cc2937fe80ba4712d31f67cfd382598072`, scene_smoke.rs
`7af1a1df38ae99a364e785f67719aa7019fd8bb5`.

Cursor read-only review `native-orbit-glass-cost-review-20261016-v1-c2f9028c`
timed out at121.377s with no edits or final report; no automatic paid retry.
No independent-review approval is inferred from its intermediate output.

Next inspect shared `continuationComposeLeg` / `addPathAtmosphere` and the
large continuation-record access patterns, guided by actual multi-tile
measurements. Preserve real optical transport, energy and the requested view;
turning glass off is not an optimization that satisfies the goal.
