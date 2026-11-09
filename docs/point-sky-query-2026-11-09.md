# Staged point-sky queries

## Shared Implementation

`shaders/webgpu/point-sky-query-graph.mjs` builds five WGSL stages from the
canonical point integrator and existing body-query protocol:

1. `firstGather`: table-node origin/direction and biased view requests.
2. `firstRoot`: unchanged canonical body-query kernel with real relief/terrain.
3. `volumeGather`: canonical point-path prefix and12 Sun requests per node.
4. `volumeRoot`: the exact same root source/layout/pipeline, different buffers.
5. `resolve`: canonical phase-free integral and optical-depth arithmetic,
   consuming current recorded roots instead of invoking terrain traversal.

G0 remains the actual immutable scene. G1b13 is64B origin/east/up/north,
G1b12 is RGBA32F output. G2 holds first/volume results, readiness and admission;
G3 is the existing32B ray/4B result/readiness/tag protocol. The manifest describes
every live binding, resource role, dispatch and dependency for thin hosts.
Non-root stages retain no body traversal; root stages retain no atmosphere
integration. Phase factoring changes floating-point scatter rounding; this is
not a claim of bit-exact canonical integration.

Count, dimension, matching-tag, finite-root and request-readiness guards protect
all dependencies. Host must poison roots and output, clear readiness each new
execution, keep scene/config stable and submit separate ordered dispatches.
Readiness is request generation, not completion. No ordinary scene selects this
graph yet; browser/native automatic allocation/publication is not implemented.

`tools/scene-sky-bake-gpu.mjs` now exports the common retained-scene loader.
Both old and new probes share source-byte checks,496-to512B padding and the
same F64-to-F32 config calculation; no copied fixture authoring.

## Actual Validation

The retained run in `docs/evidence/point-sky-query-20261109/` uses the real
20.6MB global-relief buffer/current camera reference with resident terrain
explicitly absent. Canonical functions/constants, scene/config packets and
reference bytes are authenticated before GPU execution. The reference's prior
process cap failure remains recorded; its numerical readbacks are not relabelled
as startup/performance acceptance.

Owned D3D12 child25856 exited0 in7.360s, no GPU errors. Sixteen complete graph
executions include per-execution NaN texture/result poison and readiness clears.
Every physical output is retained and byte-identical to the other cohorts.
Maximum component relative error against canonical point sky is5.15684e-7;
relative L1 is1.03619e-7. Missing first-root, missing volume-root and mismatched
generation controls all leave2048 table nodes poisoned/unpublished.

The root pipeline is compiled only once and reused for the volume batch. In
this run its host module/pipeline preparation took6.069s; gather/resolve jobs
took16/25/45ms. Driver cache state was not cleared, so these are observed job
times, not portable cold-start guarantees. Earlier first observation finished
in13.357s with~9.269s root preparation; no matched cold speedup ratio is claimed.

GPU timestamps cover a start marker, poison/reset commands, five graph stages
AND inspection/phase reconstruction. They exclude compilation, CPU encoding,
output copies/readback and ordinary scene work. The recorded last12-cohort
median is19.202ms; prior diagnostic runs were around15.925ms. No stationarity
or matched monolithic A/B performance gate was passed. This is TOO EXPENSIVE
to enable as an unconditional per-frame producer for the100FPS objective.

The view-root stage dominates (~14-17ms); it certifies2048 misses in this one
retained geometry. Zero hits here is NOT a universal upper-hemisphere skip or
proof for other positions/directions. Real visibility must not be removed.

Source tests8PASS, complete Node suite5549PASS/38skip/0fail117.935s, then4archive
testsPASS. Six retained WGSL modules pass Naga; actual GPU pipelines also ran.
Independent source review found no actionable defect; its missing all-cohort
and runtime-omission evidence was subsequently added. Count/viewport GPU
negative controls, moving/spatial qualification, native and visual gates remain.

## Next Action

Separate geometry-dependent view roots from Sun-dependent radiance lifetime.
Any reuse must require exact geometry/camera-reference/config/source/residency
identity, not a loose camera-distance tolerance or stale tag. Establish the
actual root uniform/storage dependency contract and prove Sun-only reuse with
changed-Sun GPU controls before host integration. Alternatively change the
physical decomposition only with explicit actual-ray-miss evidence; do not
silently replace view roots by -1 because this fixture happened to miss.

Public remains38d29799d. No game FPS fix or deployment is claimed; the complete
project objective, including water/terrain/native/optics/clouds, remains active.
