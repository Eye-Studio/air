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

Private checkpoint, not public promotion. Clean final-host, ordinary/default
grouped, glass-active and underwater scene gates still pending. Browser adapter
identity not exposed; don't borrow a separate native probe's GPU identity.
No100Hz/all-scene/M4 claim. Public848 remains unchanged until release acceptance.
