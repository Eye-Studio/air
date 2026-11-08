# Moving Lab Optics: Cost And Quality Failure

## Executed Scenario

`tools/optical-game-gpu.mjs` adds explicit `lab-motion` and `lab-profile`
scenarios. The point-default scenario remains pixel-identical and has a fresh
source-qualified receipt in `optical-lab-tool-qualified-20261108`.

`tools/helpers/optical-lab-fixture.mjs` uses the canonical Lab serializer, not
newly invented lamps or a reduced scene: 31 non-player spheres, eight boxes,
two finite line lamps, original emissions and full-capacity bindings1/6/12.
Actual parquet/wall images and authenticated astronaut texture inputs load.
The real 94,800-triangle FBX is skinned at two animation times using the shared
importer/skinner and refitted through the shared full-mesh BVH builder.

64 frames at512x320 use aperture diameter.3m/focus4m: frames1-16 hold still,
17-32 translate the root,33-48 switch to a second posed mesh (camera translates
in eight steps at41-48),49-64 return to pose0 and hold. Fixed zero render origin
does NOT qualify origin rebasing. The real controller, private presented-pose
history, GPU input owner, shared optical view and output owner execute, but the
host is a controlled RHI wrapper, not the browser app's complete RHI/post/UI.

## Observations

Execution has no GPU errors and disposes owned inputs/graph memory to zero.
Only the first frame requires global invalidation. Captured current/prior
correspondence responds to actual root/camera changes and stops in the final
stationary hold. Every indexed vertex in all five captured BVHs matches the
recorded posed mesh/root bit-for-bit. Geometry was not simplified for the run.

**Quality FAIL:** inspected actual display-transfer images show severe grain
during motion, with visible residual grain after16 stationary recovery frames.
Eliminating sparse translated copies is not sufficient to ship acceptable DOF.
The current one-fresh-physical-sample temporal path is not quality-accepted.

**Cost FAIL:** uninstrumented optical-view/presentation GPU interval median is
17.760256ms, already above a10ms budget before ordinary post/UI/simulation.
Median producer costs by16-frame phases are:

| Phase | GPU Encoder ms | CPU Pose/Plan ms | CPU BVH Refit/Upload-Call ms |
| --- | ---: | ---: | ---: |
| Initial hold | 15.335 | 13.025 | 5.998 |
| Root movement | 15.794 | 11.773 | 6.041 |
| Pose/camera | 17.957 | 10.785 | 6.024 |
| Recovery hold | 18.874 | 10.839 | 6.112 |

These are one controlled run, not stable performance rankings, total frame
times or ordinary FPS. CPU encode/queue overlap is not captured; do not add
the columns and advertise a game FPS. The timestamp interval includes encoded
staging/view/presentation commands but EXCLUDES queue.writeBuffer transfers
enqueued before the encoder, CPU preparation, readbacks and ordinary app work.
Adapter selection required a nonfallback high-performance D3D12 adapter, but
adapter identity was not saved: do not claim a portable/device-specific budget.

## Pass Attribution

The profiled control uses the existing bounded profiler on frame32 only,
without changing pipelines, bindings, dispatch sizes or shader source. There
are624 labeled dispatched passes. Raw timestamps reconstruct a17.039360ms
encoder region; major groups in this sample are SpecularExpand3.604480ms,
DirectLighting3.080192ms and SpecularLighting2.686976ms (40 passes each).
Observed timestamps are quantized in65,536ns increments. Small/zero groups
and the reported zero between-pass interval are NOT proof of zero cost; group
rankings need bounded repeated/A-B evidence before an optimization is accepted.
The profiled run's64-frame median17.301504ms is not a speedup claim.

`optical-lab-motion-qualified-20261108` stores exact current sources, raw
timestamps, pass names, full mesh/material inputs and five scene/focus/resolved/
BVH/uniform/PNG captures. Its `priorArtifacts` retain the actual pre-profiling
control (including its original tool source), with identical payloads shared
instead of copied. All30 captured images/buffers are bit-exact with profiling.
Receipt tests authenticate every artifact and report pin, recompute every
captured triangle, all64 interval timings and the624-pass attribution. They do
not merely trust counters or convert host wall time into GPU measurements.

## Next Work

The full Node suite passes5,089 tests with38 skips and no failures; the final
strengthened artifact/report-link receipt also passes all three tests.
This is a QA-only change, so the preceding web/native runtime builds are not
replaced. No web build, runtime activation or production deployment occurred.

The runtime is deliberately unchanged in this milestone. Do NOT promote this
candidate based on error-free execution. First remove demonstrated duplicate
CPU traversals without weakening mutable-packet validation: support currently
revalidates/transforms/scans the65,691 posed vertices and284,400 indices in
multiple consumers. Fuse bounds/finiteness/word-change scans as the first
ownership-neutral candidate; a later shared private snapshot requires a
single-use staging token and cannot trust public typed arrays/generations.

Use the captured moving scene to measure the CPU/GPU effects, including image
parity. GPU tracing/lighting also exceeds the target; the noisy physical path
must not replace a fast production reconstruction merely because it is more
physically explicit. Preserve shape/energy/occlusion/transport/motion gates and
all three DOF methods; no aperture reduction, geometry dropping or fake history.
Ordinary browser image/FPS, Earth/water/indirect/native and all original goal
gates remain OPEN. Browser Use remains unavailable. No production deployment.
