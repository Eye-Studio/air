# Full GPU Queue Negative Integration

Actual RTX3060Ti/D3D12 PID11480 terminal0/14.433s. One pipeline bank runs all
variants; five new epochs reset inputs, ray state and controls. No readback
between waves. All guarded field/controller shaders unchanged from prior run.
No GPU/device/compiler errors;17owned resources released.

| Variant | Clear | UNKNOWN | Reserved Queries | Evaluated Queries |
| --- | ---: | ---: | ---: | ---: |
| Normal |273|0|12077|12077|
| Output view capacity512 |66|207|5721|5721|
| Stale input control epoch |0|273|273|273|
| One-round limit |0|273|819|273|
| Root0 origin.z+1000m |273|0|12069|12069|

Capacity binds only512case records for each controller output; physical buffers
remain distinct and larger. Dropped children set sticky UNKNOWN. Stale epoch
propagates a generation fault. Round exhaustion leaves546queued children, which
are not silently declared clear. This harness conservatively marks the entire
generation UNKNOWN while any queue is pending; per-ray partial completion is
not implemented. Changed input is saved and changes query count, not merely an
epoch header. No arbitrary user scene or full image acceptance follows.

The `queries` field counts reservations, including still-pending children.
`evaluatedQueries` counts submitted input intervals. They coincide only after
drain; do not report819evaluated queries for the truncated run.

GPU times146.538/16.843/2.425/.918/25.035ms are different workloads and clock
states, NOT comparable speedups.32forced waves and control-log copies remain.
Parallelizing the single-invocation controller is a performance candidate,
not a measured explanation of all overhead. Scope full-RHI/image/FPS remains OPEN.

Archive evidence/relief-gpu-queue-negatives-20261112.json.gz84646B,
SHA25686376e4ee859684dc8b43669871af986d7040b3c0fe27d2a312c98d99ca7b8b2.
Contains sources, diagnostics, initial inputs/control, raw outputs/timestamps
and report. Two offline tests reconstruct controls, pending/fault state,
per-ray completion and reservation conservation, and verify changed input.
Five focused tests including prior positive path PASS. Source/view ordering
still protects work provenance; no new standalone work-epoch tag exists.

Independent Popper review found no false-clear defect. Changed ray0 moves from
45queries/23leaves to37/19; every other ray state is unchanged. This is input
sensitivity, NOT a known-intersection/blocked control. A stale-work versus fresh
metadata association negative and known-intersection control remain required.
