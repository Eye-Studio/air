# GPU Pass Profiling (2026-10-10)

## Method
Browser diagnostics: `?framePerf=1&gpuPassPerf=1`. The second flag alone
does not enable timestamps. Adapter must expose timestamp-query; unavailable
is not zero. rhi/webgpu.js wraps the command encoder only in this opt-in mode.
Real compute/render pass beginning/end queries use an eight-slot asynchronous
readback ring. No queue completion wait on the gameplay path. Caller-owned
timestampWrites are preserved. Each slot supports 96 passes, resolves only
initialized queries, and keeps its labels until readback finishes. Overflow
is shown explicitly. Repeated labels aggregate within one frame.

2026-10-25: valid gpuStagePerf=direct/glass/specular with both flags selects
240 passes/slot (3856 total queries for eight slots); default remains96.
See docs/direct-solar-visibility-2026-10-25.md. Large/stereo views may still
overflow: never report truncated per-stage sums as the complete transport cost.

env/browser/presenter.js displays per-label median/p95 and bounded sample
counts. rhi/webgpu-glass-transport.js names direct/glass/specular/glossy groups
separately. A transport group contains several staged dispatches; its timing
is NOT a measurement of each dispatch. Unlabelled passes use their API name.
Timestamp instrumentation itself has cost: compare uninstrumented frames
before claiming a speedup. Runtime estimates are from the local NVIDIA host,
not MacBook Air M4 or native Metal.

## Verification
tests/gpu-pass-timing.test.mjs covers default encoder identity/two-query slots,
compute/render aggregation, caller queries, WebIDL receiver forwarding,
initialized-query ranges, overflow, asynchronous busy-slot label ownership,
and presenter finite/nonnegative measurements. Readback rejection, cancellation
and query-ring exhaustion are also tested. Six focused tests pass;
clean release candidate full suite: 801 pass. Build passes.

native/tools/validate-pro-passes.mjs in the release tree was stale: missing
water-wave model, water secondary module registration, water and motion chunks;
comment words were treated as function calls and three builtins were absent.
The corrected script assembles all eleven entries. Assembly is not compilation.

## Limits
First actual local fixed-day lab run:120 samples, CPU9.60ms median,
GPU24.31ms/p9524.84ms. Tiled transport aggregate23.79ms/p9524.26ms;
primary trace0.23ms, output0.07ms, remaining individually below0.14ms.
This isolates the dominant category, not its individual lighting/reflection
groups (that first loaded bundle used a shared label). No errors observed.
New labels require a second run. Cold warmup included specularLighting83.2s
and glossyExpand30.9s; do not call loading time steady-frame GPU time.

Second actual run (app.8cb912ed94, same tab/camera):120 samples,
GPU24.31ms/p9524.78ms, direct8.13ms, glass6.36ms, specular4.78ms,
glossy4.52ms. Console errors absent. Saved image shows opaque authored BACK,
not a verified front/visor witness. Output canvas1280x720. The screenshot is
at .air-agents/evidence/lab-gpu-profile-20261010.png in the main workspace.
Subsequent screenshot has CPU11.20ms median; CPU9.70 in prior HUD read is
not a stable improvement claim. Diagnostics themselves are not a speedup.

Next bounded hypothesis: ray-glass-transport-builder.js prepareMain stores a
whole zero-initialized GlassContinuationPixel even for non-glass pixels.
Expand overwrites each used parent before lighting; compose checks base.isGlass.
Investigate base-only prepare writes with poisoned/reused scratch and actual
glass/water images before promotion. This change is NOT implemented here.

No quality-reducing switches, altered sampling, shadow proxies, or changed
shader arithmetic in this instrumentation milestone. Not a complete FPS fix.
Retain visible image/console/runtime and M4/all-scene acceptance gates.
