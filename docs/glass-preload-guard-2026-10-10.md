# Glass Inactive Preload Guard

## Method And Invariant

Shared shaders/webgpu/ray-glass-transport-builder.js moves the exact original
`isGlass < 0.5` guard before the aggregate base read in expand and lighting.
Prepare still writes the complete528-byte base, continuation ABI3024 unchanged.
Bounds/capacity guard precedes marker read; no writes intervene before the base
read. Active bodies remain byte-exact excluding the relocated guard. Do not
replace the predicate with a complement: NaN comparison behavior matters.
No geometry, shadow, Fresnel, attenuation, atmosphere, samples or depths changed.
Marker-only stores remain a separate unimplemented experiment requiring actual
producer/consumer poison/reused-tile positive and negative GPU controls.

## Evidence

Baseline clean f377791471d668addbba5025f5096b8bb066268f/appf3f2a23704,
candidate app9058e04e88, characterb438 unchanged, SAME IAB2/tab18 local4188.
Query `?qa=lake-surface&framePerf=1&gpuPassPerf=1&gpuStagePerf=glass` fixes
camera/date/waves/scene seed. All groups READY13:10:08.963Z baseline and
13:18:42.679Z candidate; errors empty, Jolt terrain active/waits0.
Rolling120-sample medians: GPU10.94->9.57ms/p9511.34->9.63; glassPrepare
0.79->0.85, Expand1.51->0.13, Lighting0.13->0.07, Compose0.13->0.07ms.
CPU9.10->9.10, first candidate present11.90->10.45ms. Observed local diagnostic
GPU saving1.37ms/~12.5%; split-pass overhead included, not ordinary throughput.
Independent decoded full-PNG slice x480:1100/y200:620:781200 RGB channels EXACT.
Primary evidence directory .air-agents/evidence/cpu-refit-fused-20261010:
glass-stage-f377-baseline.png/txt/-logs.json and
glass-stage-preload-candidate.png/txt/-logs.json. Do not use provider clip x/y.

tests/glass-base-store.test.mjs pins original f377 active-entry SHA256 and guard
order/predicate/complete store. tests/transport-stage-profiling.test.mjs exercises
the actual four-stage glass manifest,24dispatches/6tiles and unchanged offsets,
depths/layouts/order. Focused7/full914 PASS0fail0skip. Actual generated four tiled
glass shaders Naga parse/validation/SPIR-V PASS, separately from browser evidence.
Build PASS. No native gameplay/Metal/M4 verification or full-frame RGB claim.

Codex Helmholtz01a125eb-cc3b-74f3-9adf-f19e24d88490 source ownership review
identified pre-guard aggregate loads; CLOSED, not patch/GPU acceptance.
Cursor glass-preload-two-line-review-20261010-d93475d9 completed61.016s/exit0,
one final/no changes/no violations/no source findings. It read selected absolute
paths; its Git shell was blocked, so coordinator diff/hash verification matters.
Earlier broad Cursor ownership review timed out121.101s/no report; no finding
accepted from that isolated attempt. No paid automatic retry.

## Remaining Gates

Clean5f04/app4eb7280fcb/characterb438 completed SAME-tab actual local gates:
ordinary Lake full groups READY13:28:33.299Z/errors[]/Joltactive/waits0;
FOV55/mono/third-person/auto-animation/Pro/analytic shadows/reflections and
reflection shadows ON. Front/above/lower opaque outward suit/black visor
inspected. Front GPU12.45/p9512.72ms, CPU9.50; random ordinary scene is NOT
a paired speedup. Evidence normal-5f04-lake-front.png/txt, -above.png,
-lower.png, -errors.json in the primary evidence directory above.

Underwater all groups READY13:37:14.353Z/errors[]/Joltactive. GPU10.81/
p9511.27ms, CPU9.20. Captures underwater-5f04.png/txt/-errors.json. Slice
x480:1100/y200:620:781200 RGB channels exact against archived checked-path
underwater app5906c3d170. This upward Snell-window QA sees blue sky through
water, NOT shore/bottom visibility or complete water optics.

Active glass orbit-near all groups READY13:46:01.538Z/errors[]. GPU6.19/
p956.68ms, CPU7.00, glass2.95ms/n120. Actual torus/ribs/Earth limb inspected;
orbit-5f04-glass.png/txt/-errors.json. No matched orbit-speedup claim or proof
of perfect torus optics. These gates accept this scoped transport regression,
not the whole game/engine goal. Browser adapter identity not exposed; never
borrow a separate native probe's GPU identity. M4/native/all-scene100Hz,
cold-start latency and full water/torus optics remain open.
