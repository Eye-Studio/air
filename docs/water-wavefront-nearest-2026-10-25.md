# Staged Water Nearest Query

This note records checkpoint4031358b. Current link/counter follow-up and live
evidence: `docs/water-wavefront-stop-counters-2026-10-25.md`. Do not apply the
16-byte-link description or old timings below to that newer implementation.

Status: experimental, opt-in. Default traversal is unchanged. This is not a
production lake release, live-storm acceptance, or platform-parity completion.

## Implementation

- `engine/water/nearest-wavefront-contract.mjs` owns the shared ABI and bounded
  allocation plan: 112-byte query, 16-byte FIFO link, 96-byte candidate result,
  32-byte queue header. Device limits are read explicitly, including prototype
  getters. The tested 32,768-query plan adds about 11 MiB without the oracle.
- `shaders/webgpu/water-nearest-wavefront.mjs` splits authenticated launch,
  box traversal and exact original-query fallback. The original launch prefix,
  traversal order, visit/triangle budgets and generic UNKNOWN policy remain.
- `shaders/webgpu/water-nearest-wavefront-candidates.mjs` computes precise
  candidates independently, then resolves each query's FIFO in original order.
  No stage declares more than eight storage bindings. The expected generation
  words are NOT triangle-range bounds. This error in the partial worker draft
  was corrected before runtime testing and has a permanent source regression.
- `rhi/water-nearest-wavefront.mjs` encodes reset/authentication/collection/
  intersection/resolution/fallback into the parent's existing encoder. The
  parent retains the immutable geometry lease and one-active-frame contract.
  No additional submission, normal-frame readback, or CPU queue polling occurs.
- `rhi/water-cascade-reflection-admission.mjs` selects this owner only when
  `wavefrontNearest=true`. `rhi/water-reflection-queue.mjs` provides bounded
  manual queue/oracle readback. `engine/water/nearest-wavefront-compare.mjs`
  compares every defined word, not selected sample hits.

Overflow, malformed linkage, unresolved candidate/tie and incomplete traversal
retain the exact original query. They must not become fabricated CLEAR/sky.
Owner/frame/slot stamps and per-query FIFO ordering survive global atomic
interleaving. Allocation failure rolls back; failed retirement fences retain
buffers and allow disposal retry. Optional reference execution is QA-only.

Host QA route (same existing tab): `/ground/?qa=lake-surface&lakeSurface=spectral`
plus `lakeGeometry=cascades&lakeGeometryReflections=1&lakeWaveContinuation=1`
and `lakeWaveSky=1&lakeTime=12.5&primaryDirect=projected&framePerf=1`
and `gpuPassPerf=1&frameCapacity=1&lakeWavefrontNearest=1`.
Add `lakeWavefrontCompare=1` for the original-query oracle, or
`lakeWavefrontCapacity=1` to force overflow. Never use oracle timings as the
candidate's performance. Traversal-work diagnostics cannot be combined with it.

## Real GPU Evidence

Existing Chrome/NVIDIA Ampere tab, visible/focused; canvas 1689x1221, internal
844x610, pixelScale 2, AA/reflections on, SSR off, Hs 3 m, fixed wave time 12.5 s.
Build app `94d0de461b`, character `49fbe47a11`, styles `fc33aee7e2`.

| Run | Accepted Frames | Median GPU ms | p95 GPU ms |
| --- | ---: | ---: | ---: |
| Original query | 120 | 32.374784 | 34.2786048 |
| Staged, no oracle | 120 | 26.476544 | 27.3973248 |
| Staged repeat, no oracle | 120 | 26.411008 | 27.394048 |

About 18.2% lower full-frame GPU time in this fixed diagnostic workload.
All 56/56 candidate pass scopes are timed. This is NOT display FPS, cold-start
time, per-frame live FFT cost, M4/native/VR evidence, or the 10 ms target.
Collection median 6.750208 ms; precise intersections and resolution each
0.065536 ms; exact fallback 2.031616 ms. Child clearance remains 6.22592 ms.
Do not add independent pass medians and call the sum a frame distribution.

Normal queue: 15,770 reservations, capacity 65,536, six original-query fallbacks,
zero overflow. Original oracle versus staged result: all 1,655 records / 36,410
defined u32 words bit-exact, zero changed records/words. Only implicit alignment
words 14/15 are excluded; explicit pads, counters and float bits are checked.

Forced capacity one: 1,654 fallback requests and 1,654 overflow reservations.
Again all 1,655 records / 36,410 words exact. All six complete linear HDR/GBuffer
SHA256 fingerprints match the prior control, normal candidate and overflow run.
Internal original/projected frame comparisons are exact. No browser error logs;
actual screenshot inspected (large QA overlays obscure part of the image).

Raw displayed evidence: `docs/water-wavefront-evidence/`. Queue/oracle JSON and
full texture hashes establish this fixed-generation equivalence only. They do
not prove complete recursive water transport, underwater/shore quality, live
folded stability, final post-optics image or broad adversarial GPU coverage.

## Verification And Remaining Work

Primary component: 169 tests PASS, zero skip/fail, including actual Naga checks.
Assembly and web build PASS; existing terrain CommonJS-in-ESM warnings remain.
Build/assembly/Naga are separate from driver execution and image acceptance.
Clean selected Git-tree export: 169 tests, 141 PASS, 28 explicit Naga-unavailable
SKIP, zero failures. Exported code blobs match the tested source. Knowledge
entrypoints receive only scoped new paragraphs against the checkpoint parent;
unrelated accumulated primary documentation is not bulk-staged.
The three dirty browser host changes are preserved as a focused patch, not a
whole-file overlay onto the older public host. Reverse-check of this patch
passes on the tested primary; application to the old public host is unproven.

Cursor candidate/resolver implementation timed out with a partial file. It was
reviewed and repaired by the coordinator, not counted as a completed review.
Codex comparator specialist completed two scoped files and nine tests. All
integration, GPU execution, full-frame comparisons and timings were coordinator
checks. No paid automatic retry was performed.

Next: adversarial GPU queue lineage/linkage coverage and live-generation
acceptance; then apply the bounded split to child-clearance cost without
changing optical semantics. Keep the experiment default-off until these gates
and clean game integration are demonstrated. Full lake optics/performance,
small-volume liquid, native/M4/VR and public release gates remain open.
