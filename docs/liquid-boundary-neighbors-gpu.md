# GPU boundary neighbor construction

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
