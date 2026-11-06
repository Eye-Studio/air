# Compact GPU Queries: Executed, Cost Not Admitted

Successor to `docs/sky-query-layout-2026-11-06.md`. Active queue compaction and
GPU indirect dispatch are now IMPLEMENTED and executed. They are not an ordinary
renderer switch or a proven FPS fix. The complete original goal remains open.

## Implementation

`tools/sky-query-compaction-candidate.mjs` builds a QA-only compact producer and
resolved consumer from the canonical shared functions. Origins/directions,
terrain intersection, four-density optical depth and twelve-step sequential
scatter/transmittance reduction retain their original math. The generic root
module is unchanged. New selector builtins are only atomicAdd/atomicLoad/
atomicStore; unknown calls still reject. Ordinary generated shader bodies do
not change and existing assembly succeeds.

Each first eligible sky record atomically reserves one queue slot. Slot0 is
reserved for the ONE current-view camera/Sun query, written by invocation0
before record0 sky eligibility. The first counter starts at1; its record map
stores slot+1, with zero invalid and1 explicitly rejected as the reserved Sun.
Volume records reserve twelve CONTIGUOUS slots, counter starting at0; their map
stores base+1. Thus every record still reduces its twelve samples in canonical
order even though atomic allocation order between records is nondeterministic.
Raw queue hashes need not match across new runs; mapped semantic bits must.

`rhi/webgpu-body-query-batch.mjs` has opt-in GPU-only
`compaction:{records,initialCount}`. It owns a16-byte atomic counter/overflow
buffer,4bytes/map record and16-byte indirect args in addition to the existing
buffers, all in the preallocation budget/device limits. Fresh maps/args start
at zero, counters are explicitly initialized; no previous-frame reuse.
Compaction primitives are captured before allocation, and producer count cannot
exceed the captured map-record capacity even if caller options mutate later.

Producer bindings add group3:4counter/5map. A separate one-workgroup finalizer
binds3:3admission/4counter/6args, writes `[ceil(active/64),1,1,active]` and clamps
to admitted capacity. Zero generation or an overflow flag suppress dispatch.
The ceiling uses division/remainder, not overflow-prone count+63 arithmetic.
Root dispatch is `dispatchWorkgroupsIndirect`, not a CPU-read count. The fourth
args word is a readback witness, not consumed by the indirect command.

Owner order is producer -> finalize -> root, on the same encoder and immutable
device/view/snapshot/frame. A partial finalization cannot certify the root or
downstream work. All recorded paths require a caller completion fence before
retirement; owner never submits or fetches its own fence. Default CPU/direct
GPU behavior is preserved. `dispatch` still describes CAPACITY, not the actual
GPU-produced indirect extent. Native Rust/Metal owners are not implemented here.

The diagnostic graph modes are now declarative in `skyQueryQaModes`, rather
than nested selection branches. Counterfactual profiles change only their
intended stage. No game setting/profile selects these prototypes.

## Actual GPU Evidence

Pinned Earth217 input, original GPU Prepare+Expand records, real Dawn/D3D12
RTX3060Ti, driver32.0.16.2114. Complete captured sky output still matches all
262,144float words, including inactive poison, with zero live nonfinite values.
5,087sky records have15,261positive RGB values/alpha1. Color SHA remains
`02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d`.
Validation/uncaptured/device-loss errors0; child exit0.

Actual copied GPU counters and indirect arguments:

| Queue | Active | Groups | Launched Threads | Old Capacity Threads |
| --- | ---: | ---: | ---: | ---: |
| First | 5088 | 80 | 5120 | 131072 |
| Volume | 61044 | 954 | 61056 | 786432 |

First args `[80,1,1,5088]`; volume `[954,1,1,61044]`; overflow0. QA reads these
AFTER submission only. GPU scheduling never uses these CPU readbacks.

Four actual GPU controls leave EVERY color word poisoned: omitted first-root
writes; wrong volume-ready generation; finalizer returning without writing its
fresh zero arguments; explicit overflow flag. Overflow is a shader mutation
control, not an observed OOM. NoFinalize first args remain allzero; overflow
args become `[0,1,1,0]`. Missing upstream roots prevent volume admission.

52artifacts/logs/report are retained in
`docs/evidence/sky-query-compact-20261106/` (~1.43MB compressed).
`verify-sky-query-compact-readback.mjs` checks hashes/extents, the pinned input,
all maps, unique full live coverage, first request/root bits against SAME-run
noncompact queries, finite volume coordinates/canonical Sun direction, ready
tags, untouched tails, counters/args and colors. Rehashed semantic mutants fail.
This is independent offline consistency, not GPU attestation or scene acceptance.

## Performance Gate

All SEVEN passes are timed, including two finalizers. After ten discarded
rounds, ten measured rounds rotate/reverse reference/direct-split/compact order.
Every sample color remains exact. Observed within-run medians in milliseconds:

| Canonical Reference | Direct Split | Compact Split |
| ---: | ---: | ---: |
| 1.540096 | 2.949120 | 2.228224 |

The timing regime changes during the series. Stable-looking late samples still
put compact around1.90..2.36ms versus reference1.31..1.70ms. Clocks/occupancy
were NOT sampled; do not claim a controlled25% gain over direct split from the
mixed medians, nor infer why the kernel stalls. Compact never beats the matched
reference in this run. Cost gate remains REJECTED. Finalizer samples quantize
to zero at the observed ~.065536ms granularity; they are not proven free.

Working pipeline creation observed: compact first46.596ms, generic root1524.324ms,
compact volume43.690ms, color160.349ms, shared finalizer7.242ms; total1782.202ms.
Reference9989.443ms. Root/finalizer are each reused, not compiled per tile or
per queue. These are observed different-source timings, not universal startup,
cache reuse, full Solar, browser/native or FPS acceptance.

## Limits And Next

198focused Node tests pass/0skip/0TODO, including46owner,11compact-source and
42retained-readback tests. Ordinary pass assembly succeeds. One Codex worker
implemented/reviewed owner/source/readbacks on disjoint assignments; coordinator
integrated GPU runs and hardened producer-record snapshots. Cursor breaker
remains in force. All owned diagnostics and worker assignments are terminal.

Actual GPU/Naga execution and source/owner/readback tests cover this fixed mono
secondary-sky fixture. Full Solar opaque lighting, arbitrary scenes/cameras,
ordinary image/FPS, native hosts and Metal remain separate gates. Capacity
allocations/poison uploads are still diagnostic-style; this does not establish
production pooling or whole-frame CPU/memory cost. The two removed empty launch
regions are real, but that alone did not solve execution cost.

Do NOT repeat packing, shared Sun, compaction, typed-origin or old camera/header
variants unchanged. Next needs generated-code/hardware attribution comparing the
canonical inlined sky with the standalone view-query kernel, before another
algorithm change. Existing profiling routes: docs/nsight-short-shaders-2026-11-06.md
and docs/nsight-source-associations-2026-11-06.md. Those historical native traces
are NOT already profiles of these new Dawn kernels. No security/driver/counter
settings were changed. No QA-only deploy is appropriate; public runtime remains
the last accepted revision.
