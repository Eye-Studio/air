# WebGPU compile phase telemetry

`rhi/webgpu-pro-pipelines.js` emits one `[WebGPU] compile-timing` JSON record per
real pass attempt, including failures. It measures stage source selection/bypass,
createShaderModule, assertShaderClean/getCompilationInfo, layout creation and
pipeline creation separately. Records retain null for unstarted phases; totalMs
also includes report scheduling and other overhead. Awaited times are host wall
time including backend queues, NOT GPU execution time or isolated compiler CPU.

`[WebGPU] graph-timing` separately measures actual shared transport graph builds,
which can precede stage timing. Cached graph access emits no new build record.
This avoids interpreting a cached stage assemblyMs of0 as a full generator cost.
Failure rethrow, async deduplication, stop gates, shader source and descriptors
are unchanged. No new settings, render passes or shader variants.

Ten new executable tests cover real factory/prefix behavior, controlled phase
costs, report scheduling exclusion, pending async work, sync fallback, failure
and falsey graph failure, cache identity and deduplication. Full clean source
1121PASS/0FAIL/1skip,1122tests. Unrelated line-light test remains outside scope.

Integrated v37 browser evidence (not standalone source-branch acceptance):
DirectLighting WGSL check18.4ms vs pipeline await50078.8ms; GlassLighting16ms
vs56542.8ms; SpecularLighting16.2ms vs58283.6ms. Fifteen stages completed with
no console errors. Archive in primary `.air-agents/webgpu-compile-phase-browser-20261017/`.
Graph timing was added after that boot and is only mock-validated so far.
The API await includes backend lowering/compilation/queues; it does not identify
which compiler or driver subsystem caused the delay. No startup/FPS improvement
is claimed. Native timing parity and the full engine/game goal remain open.
