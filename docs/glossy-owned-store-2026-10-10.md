# Glossy Expansion Owned Stores

## Rejected Performance Candidate And Invariants
Experiment after ef04bf65f4fe7c2aa8de50897ee06c086072c1f3; not public.
It did not improve measured glossy time and was REMOVED from current source.
Exact patch is in scoped .air-agents/glossy-owned-store-candidate-20261010.patch;
main fixtures preserve
the actual tested generated shader. Do not repeat this as a promised speedup.
The experimental shaders/webgpu/ray-glossy-transport-builder.js expandMain loaded only base into
a zero-initialized local continuation. Original glossyStageExpand and all ray,
Fresnel, water, weighting, bilateral, attenuation and sampling arithmetic stay
unchanged. Stores only rayCount/centerHitDist/centerIsEmissive/blurAmount and the
complete sample structs below expanded.rayCount. ABI remains5344 bytes/pixel;
12 lighting lanes and prepare -> expand -> lighting -> compose order unchanged.

Expand reads base, writes sample0 before reading its center hit, then overwrites
samples1..rayCount-1. It never consumes input samples or other old pixel headers.
Prepare owns isGlossy/usePassThrough/atmosphereDist/base; expand leaves them intact.
Lighting and composition gate every consumed sample by current rayCount. Active
water samples require full geometry/metadata/four terminal leaves, not just color.
Inactive slots may remain poisoned; they are not observable. Compiler lowering
of by-value locals/compose loads remains a performance question, not a guarantee.

## Evidence
Cursor job glossy-expand-owned-stores-review-20261010-v1-4ab63170 completed
read-only/exit0/no file changes in71.732s. Confirmed selective-store proposal and
inactive-read guards; no GPU/image test. Git revision verification was unavailable
to that worker, and its old3232-byte estimate is wrong: actual current ABI5344.
Coordinator base-only local narrowing is additionally checked by host/GPU tests.

Main diagnostic tools (not yet in clean scoped checkout):
tools/glossy-owned-store-fixture.mjs, tools/glass-base-store-fixture.mjs and
native/tools/glossy-continuation-fixture.mjs. Export selects exact source root,
helpers and matching water secondary geometry rather than main-WIP dependencies.
Every seed poisons all6 scratch samples with NaN colors/weights/geometry and
finite invalid statuses. Original WGSL and independent CPU reference retained.
Actual Vulkan RTX3060Ti/NVIDIA617.14: five pipelines compile/execute;144 cases,
12 reused tiles, view16x9, scratch80160 bytes PASS. Existing RGB tolerance unchanged;
not exact full geometry-bit equivalence or a whole water/scene proof.
Executed mutant omitting sample0 store FAILS at case4 with NaN/exit1 as required.

Selected source SHA25652b82274d7ddaf29d332eb14ede72a828d282caa086efdcd3b08f2c191a4afd2.
Expand SHA256ec347645cf2f173a6e3c8cfa59dd64b1aae9e0dc13fa8d901c8c838f8a09e92e.
Main evidence .air-agents/evidence/glossy-owned-store-20261010.json/.log and
glossy-owned-store-negative-20261010.json/.log. The selected source lacks the
native canvas-Y adaptation, irrelevant to this controlled fixture's ports.

Reproduce from main working tree with fresh paths:
```text
node tools/glossy-owned-store-fixture.mjs <scoped-source-root> <fresh.json> --tiled
native/target/debug/glass-continuation-probe.exe <fresh.json>
```
Repeat with --stale-sample-control and require exit1; do not accept its NaN.

## Runtime Gate
Same IAB17 fixed lab-front route and seed; baseline appfdc272d552,
candidate app15354c6015/characterc130c3edeb. Baseline GPU16.32ms/glossy4.52ms,
render640x360/output1280x720/Pro on/DOF off/FG0/GPU refit1. Main archive
.air-agents/evidence/glossy-owned-store-browser-20261010/ baseline.txt/.png.
Actual candidate app15354c6015 reached gameplay/errors[] after warmup.120-sample
GPU16.25ms/p9516.65, glossy4.52ms/p954.72, CPU6.40ms/p957.40. Baseline glossy4.52
was unchanged; total0.07ms delta is not meaningful speedup evidence. Same rear
suit/floor image, candidate.txt/.png/candidate-errors.json archived in same folder.
Source change and its two implementation-specific tests were reverted via patch;
normal/default shaders remain baseline. Experimental full host suite856 PASS
does not establish benefit. M4/native/other scenes/all eyes remain open.

## Next Measurement
rhi/webgpu-glass-transport.js adds optional gpuStagePerf=<direct|glass|specular|glossy>
only when framePerf=1 AND gpuPassPerf=1. It splits just the selected transport's
compute pass into per-tile stage passes labelled <kind>-stage-<stage-id>, preserving
every dispatch/binding/dynamic offset/depth and tile-before-stage order. Other
groups/default execution retain the original single grouped pass. No shader,
ray count or quality change. Timing instrumentation has overhead, so its frame
time must not be compared as an optimized game. Existing96pass timing budget
can truncate larger/stereo scenes: require no truncation before using aggregates.
tests/transport-stage-timing.test.mjs checks strict route gating and identical
event sequence for partial tiles; eight timing tests/build PASS. GPU scheduling
and stage timing runtime acceptance are still pending.
Same IAB17 now app4ed32c025c and URL adds gpuStagePerf=glossy, compiling. Preserve
the live handle; next capture rolling120 stage timings/image/errors and select
the actual dominant stage. Do not restart the candidate on observation timeout.
