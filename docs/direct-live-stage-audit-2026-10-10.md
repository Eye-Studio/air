# Live Direct-Light Stage Diagnosis

Private selected perf-web-release tree atop c27879b8. Current normal Lake
GPU direct group4.36ms/total8.91ms and CPU6.30ms motivated this diagnostic;
these are prior source measurements, not a new performance gain.

## Implementation And Invariants

rhi/webgpu.js owns directStageProfiling and its idle-only boolean setter.
Both framePerf=1 and gpuPassPerf=1 plus timestamp-query support are required
for live controls. Initial gpuStagePerf=direct selects the existing split mode.
rhi/webgpu-frame-targets.js forwards the override to the same transport owner.
env/browser/app.js reuses one parameterized diagnostic panel implementation
for direct and specular, with independent pressed-state controls.

No shader/source arithmetic, ABI, quality, samples, scratch, pipelines, device,
dispatch dimensions or tile-major dependencies change. Grouped is still default.
Only pass boundaries/timestamp labels change. Rolling histories are not reset;
wait for fresh samples before comparing. Split overhead is not a speedup.
Actual host tests cover direct manifest/read-only modes/depths, identical
commands/resources, independent DOM state/removal and rejected setter states.
Focused14PASS; full992PASS/one explicitGPUskip.
Assembly11PASS, build app.e5a9b288c2/character.644b5c442d, actual loaded same tab.

## Independent Source Hypothesis

Codex shader worker Ohm completed a read-only selected-tree audit, no builds
or edits. Shadow-only intersectBox(...).t in ray-shadow-directional.js,
ray-shadow-local.js and ray-line-lights.js discards normals/material fields
constructed by ray-scene.js. A distance-only extraction might remove work;
the compiler may already eliminate it. This is NOT an accepted optimization.
Do not reuse ray-intersections.js intersectBoxDistance blindly: its max/final
predicate differs. Preserve exact axis/slab order, parallel threshold1e-5,
conditional tMin, miss sentinel and0.001 predicates, all rays/bias/samples/finite
light bounds/box filters/blocker order/posed triangle tests. Required next gates:
GPU differential oracle with permitted edge/exception inputs, frozen scene HDR
and complete shadow-mode images, warmed A/B/A stage AND grouped/full-frame
timing. Reject if measured work/cost is unchanged. Native benefit remains unproven.

## Actual Runtime Checkpoint

Same IAB2/tab19, normal Lake/FOV90/Sun elevation85/mono/third-person Auto,
Jolt DEM active/waits0. All enabled groups ready19:17:22.121Z. Existing default
effects remain enabled; core-only startup timing excluded. Actual saved n120:

| Mode | GPU median/p95 ms | CPU median/p95 ms | Direct median ms |
| --- | --- | --- | --- |
| grouped | 9.44/9.83 | 6.30/6.70 | 4.88 |
| split | 9.18/9.70 | 6.30/6.71 | prepare1.57 + lighting2.49 + compose0.39 |
| grouped return | 9.31/9.64 | 6.40/9.22 | 4.65 |

Same device/pipelines/camera, clock/auto pose/waves continue. No causal FPS or
frozen-image equality claim. Controls/pressed states, live stage labels and
their removal on return verified. No available console/GPU errors in any arm.
Rear exterior character/projected legs and existing shoreline/water bands seen;
this is diagnostics acceptance, NOT Lake optics/full-body shadow acceptance.
Ignored primary evidence .air-agents/evidence/direct-live-20261010/
grouped,split,grouped-return.{json,png}. All modes retain full quality. Direct
prepare is a substantial cost; focus investigation on it as well as lighting.
Do not enable split by default on these small, non-frozen differences.

Cold compilation still costly: glassLighting49.33s, glossyExpand39.58s,
glossyLighting72.95s, indirect7.83s. Do not mix cold startup with warm throughput.
M4/native/other scenes/frozen pixel equality remain OPEN. No new public deploy.
