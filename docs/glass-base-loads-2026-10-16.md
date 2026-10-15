# Scalar glass base reads

`shaders/webgpu/ray-glass-transport-builder.js` expand/light entries no longer
materialize the528-byte `GlassStagePixel` including its leg array. They read
isGlass, snapshot scalar legCount and load one indexed leg only for expansion.
Lighting needs no base legs. Parent expansion remains value-based: the rejected
indexed-write experiment is NOT re-enabled. Stored composition remains active.
The base and parent regions do not overlap (offset0/528); these consumers write
only parents, so removing the base snapshot preserves input lifetime and order.
No ABI, rays, optics, sampling, capacity or quality setting changed.

Actual native default-Jolt Vulkan RTX3060Ti Orbit,640x360,120warmup/120measured,
same optional first-tile timestamp mode as the restored control:

| Median ms | Restored control | Scalar base candidate |
| --- | ---: | ---: |
| Whole GPU encoder | 41.525248 | 38.131712 |
| First-tile expand | 1.175552 | 1.089536 |
| First-tile lighting | ~0.099 | 0.096256 |
| First-tile compose | 0.142336 | 0.142336 |
| All remaining glass tiles | ~22.87 | 19.811328 |

Candidate report passed existing finite/environment/character/grounded gates.
Whole-frame median improved8.2% in this comparison. First tile is not a whole
family stage total; hidden blocking-readback smoke is NOT normal gameplay FPS.
38ms still FAILS the10ms goal. Primary scene/direct/post artifacts: direct
records exact;84scene/96post half words differ, maximum raw-u16 distance2/6.
Decoded PNG differs in one pixel/channel by1/255. No tolerance was widened.
Baseline HDR was already non-bitwise deterministic; cause is not established.

Tests preserve inactive/capacity guards before loads, reject renamed aggregate
record/base/array temporaries, and retain the old active-body golden hashes by
mechanically reconstructing ONLY the changed load expressions. Selected
`tools/glass-marker-store-fixture.mjs` accepts exactly the old aggregate load or
new scalar load after the guard; arbitrary policies still fail closed. Actual
Vulkan ownership/reuse test passed, omitted-marker numerical control failed.
This fixture proves ownership/prefix behavior, not the full optical equations.

Cursor source review f1d19ada completed63.684s, exit0/no edits/violations. No
correctness/aliasing finding; reported aggregate-renaming and bounds-test gaps
were addressed by coordinator assertions/mutation tests. No runtime claim from
the review. Native182PASS5ignored, zero fail/filtered24.56s. Selected1116PASS,
1skip, zero fail (1117total). GPU ownership suite6PASS including the optional
real GPU case. Selected web build passed app.67809847d3.js, but it is a dirty
local manifest on normal HEAD25ab, NOT a deployed feature-commit build.

Implementation ported as the same small change into selected
`.air-agents/releases/ground-ui-20261013`, preserving its newer specialization.
Primary native/water/diagnostic WIP is not part of the scoped shared commit.
Executable SHA256ECD918BC9E85E55E0AC468D5AEE9817EF3EA344C53FDD222EEC78AA9D32CEF15.
Local evidence `.air-agents/orbit-base-loads-20261016/report.json` and
`glass-base-loads-{build,js-tests,native-tests,marker-gpu,selected-final-tests,selected-build}-20261016.log`.
Repeat without first-tile profiling completed exit0, passedtrue120samples:
GPU38.237184ms (p9539.366656), whole glass21.724160ms. This confirms the candidate
cost without per-tile timing scopes, still not gameplay FPS. Primary39affected
JS tests passed after test hardening. Scoped source commitb6486cab was exported
without primary native/water WIP: clean1105PASS1skip0fail (1106total), web build
PASS. The export used the existing optimized shared WASM pkg artifact; a clean
source tree is not a fresh WASM compilation. Later commit changes only evidence.
Web/M4/DX12 image/performance and normal native FPS remain
open, as do the original game/world/water/platform goals. No public deploy.
