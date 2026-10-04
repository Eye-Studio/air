# GPU boundary neighbor construction

Latest implementation uses64B/nine phases, indexed frozen solid cells and
parallel block prefixes. Read docs/liquid-boundary-static-spatial.md before
using this API. The48B/seven-phase and scan-only timing sections below are
historical checkpoints, not the current contract or matched benchmark policy.

## Static Topology Reuse (2026-10-04)

Optional staticCache on the same RHI owner uses sort.z=countF/sort.w=1 in
the existing48B packet. Bindings7/8 readonly cache bring the layout to nine
bindings/eight storage. Two4B unused-cache fallback allocations bring owned
buffers from five to seven; normal graph algorithm remains unchanged.
Cached offset storage contains n+1u32 offsets, then four bitwise position
words per solid. Host requires exact size/count/countF, matching f32 support,
nonempty matching staticRevision, STORAGE usage and buffers disjoint from
positions/private scratch/each other. Caller owns an admitted complete prior
graph, frozen cache resources and fence retirement; public raw metadata is not
a cryptographic completeness proof. Cache graph/positions are GPU-copied.

Bin verifies every solid's four words against its cached snapshot, so a moved
wall, rebase or reordered solid fails even if the caller forgets to change
revision. Changed support/count/revision requires a new cache, not relabeling
old buffers. Do not feed failed topology or alter cache in flight.

Reuse skips bitonic sorting. F rows enumerate all current particles; B rows
enumerate current F plus cached IDs filtered to B. Sorted old fluid IDs are
discarded, not reused. Row count/fill use the same padded distance test and
validate cached bounds/order/self. Final forces/densities/reaction terms are
always recomputed from current geometry; no physical coefficient is removed.
This first candidate still has O(F*N) dynamic work, not a realtime spatial
index. Next use persistent solid-cell directory plus fresh small fluid index
to replace that scan, without dropping static reactions or required neighbors.

Same IAB2/tab8: ?csr&rhi&neighbors&captured&staticReuse passes37actualGPUcases,
errors[]/console[]. Full51804capture moved F by11mm while keeping cached B:
4404816edges/maxdegree124, max force error1.5571e-9N against freshly staged
independent f64 oracle. Asymmetric moved-F reaction case also passes. Four
cache controls (solid moved1mm, sentinel, row bounds, duplicate/order) reject
and restore frozen forces exactly. Existing edge/visit/domain controls pass.

Append &gpuProfile for5warmup+30samples. One static GPU seed/snapshot copy
before warmup; cold initialization/upload/diagnostic copies/pressure/optics
are excluded. Reuse median40.763392ms/p95107.544576ms; fresh same-shader
normal median61.603840ms/p9582.182144ms. Reuse repeat47.18592ms/p95109.248512ms
shows variability, not a41ms guarantee. The repeat artifact is
.air-agents/boundary-static-reuse-timing-repeat-20261004.json. Variance and
differing tails prohibit gameplay FPS or universal improvement claims.
Both remain too slow.
Count/fill reuse family medians16.646144/17.301504ms dominate; replacing the
dynamic all-pairs scan is the next measured action.

Evidence: .air-agents/boundary-static-reuse-gpu-20261004.json and
boundary-static-reuse-timing-{once,normal,reseeded}-20261004.json. Reseeded
profile is historical instrumentation, not the once-prepared lifecycle.
Full1484tests40.204s pass; nine focused owner/oracle tests pass. Cursor7f601a15
timed out240.753s with one allowed shader/no violations; integrated once and
added packed solid snapshots/metadata guards, no paid retry. Curie bounded
source review found no concrete defect under prior-complete-cache/frozen-input
contract; closed. Review is not GPU/runtime evidence. Native reuse execution,
force/mass root coupling, moving glass films/puddle and scene FPS stay open.
No gameplay hook or public deployment was made for this candidate.

## Ownership And Algorithm

engine/water/boundary-neighbor-parameters.mjs packs the shared48B ABI.
shaders/compute/liquid-boundary-neighbors.wgsl is the single GPU source;
rhi/liquid-boundary-neighbors-gpu.mjs owns five persistent private buffers.
Seven phase families clear/bin/bitonic-sort/count/serial-scan/fill/finalize
produce sorted unique self-inclusive symmetric CSR. Fill uses a27-cell
minheap merge; no fixed per-row neighbor cap. Cell width is twice the padded
support radius. Per-axis FMA residual correction verifies classification.
Admission padding32f32 eps differs from host16eps; extra zero-kernel pairs
are permitted, not exact host graph identity.

Limits:65536particles, power-two sort capacity,16medges,2m candidate visits
per row, local coordinates within4096m and cell magnitude1048574. Derived
squared radius must be normal. Budget/domain/nonfinite failures reject the
whole graph, never truncate it. Finalization writes offsets[0]=0xffffffff;
the indexed force consumer rejects this and restores frozen forces exactly.
Private graph buffers are not independently published scene state.

The caller owns submission, frozen positions and uniform retirement after its
fence. No host particle readback or CPU graph build is used between graph and
force dispatches. Bind offsets to exactly(count+1)*4 bytes, including in the
force owner. Scratch reuse is serial; do not overlap encodings or mutate inputs.
Enclosing and per-family timestamp modes are mutually exclusive. Capacity1
has no sort pass and rejects requested sort-family timestamps.

## Actual Evidence

Reuse tests/liquid-boundary-energy-gpu.html?csr&rhi&neighbors&captured on the
source server. Same IAB2/tab8 actual31cases pass with errors[] and no observed
console errors. Captured snapshotfe5a1561...frame159 contains483fluid+51321solid
records; GPU graph4404774edges/maxdegree125, force error1.5571e-9N. Dense700
case has490000edges, no row truncation. Edge budget1, visit budget1 and local
domain4097 controls reject graph and restore frozen force bit-for-bit.

tests/boundary-neighbor-validation.mjs checks all rows/self/reverse edges,
distant extras and modeled f32 completeness for every row up to700particles.
Large capture completeness is sampled24rows, NOT a universal rounding proof.
CPU fixtures/oracles are diagnostic references, not the runtime GPU builder.
Diagnostic graph copies occur in the same command buffer; CPU mapping only
occurs after force completion. This is not an upload/readback-free benchmark.

Append &gpuProfile:5warmup+30samples on the same captured geometry. Eleven
nonoverlapping intervals: four force phases followed by seven graph families.
Linear fill baseline totalmedian53.542912ms/p95112.06656ms; heap totalmedian
58.130432ms/p9582.706432ms. Fill family median32.44032->24.510464ms, but force
and sort timings also vary substantially. NO overall performance improvement
or gameplay FPS claim; graph remains too costly for every game substep.
Browser timestamp quantization can produce zero intervals. Enclosing baseline
median54.591488ms is separate instrumentation, not an identical phase profile.

Evidence: .air-agents/boundary-neighbors-{gpu,heap-gpu}-20261004.json,
boundary-neighbors-timing-{enclosing,phases-baseline,heap}-20261004.json.
Final full1483JS tests39.776s pass after heap/timing exclusivity edits;
eight focused host/oracle tests also pass. Actual heap GPU31cases and
35profile runs passed. Cursor3a2424a5 timed out240.748s with one allowed WGSL
candidate; integrated and repaired metadata/self/failure guards, no paid retry.
Aquinas source review found no concrete initial defect; Bohr heap review found
the dual timestamp ambiguity, resolved with explicit rejection/regression.
Both reviews are source-only and both workers closed.

## Remaining Delivery Gates

Native GPU neighbor execution is not wired; previous native force CSR probe
does not prove this builder. Fixed floor quadrature is CPU-staged diagnostic
geometry. Avoid rebuilding immutable solid/solid neighborhoods every substep:
next inspect persistent solid topology versus dynamic fluid/solid work, with
explicit invalidation for moving glass/rebase/support changes. Preserve the
four energy coefficients and reaction terms, not only fluid forces.
Mass-aware force kick/root rollback, pressure/CCD/moving-wall rigid reaction,
visible connected films/puddle/pouring and actual scene performance remain open.
No gameplay integration or public deployment was made for this checkpoint.
