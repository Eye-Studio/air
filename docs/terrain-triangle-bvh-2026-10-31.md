# Explicit Terrain Triangle BVH

## Status And Material Delta
Shared-source candidate only, not installed in the active renderer or deployed.
Local-DDA replacement is now CLOSED at the bounded cost gate below. Do not
spend more host-integration work on this unchanged one-triangle-leaf traversal.
This changes explicit triangle traversal representation; it is NOT another
nearest-body, scalar guard, header cache or deferred-normal retry. It does not
replace global relief root marching. That would additionally require explicit
mesh authority/coverage, seamless LOD and matching physics/material ownership.

Current whole-frame priorities remain Solar11.010ms, Atmosphere10.093ms,
Expand8.192ms, primary Trace6.881ms in the recorded fixed QA scene. These groups
do not establish how much time this triangle index could save. No FPS claim.

## Shared Implementation
- `engine/terrain/triangle-bvh.mjs`: platform-neutral static builder; owns copies
  of Float32 positions and Uint16/32 indices. Frozen descriptor, mutable owned
  typed payload. Preorder stackless nodes are eight f32 words: lower.xyz,
  escape, upper.xyz, original triangle ID (-1 internal). Original-order triangles
  follow in 16-word records. No world positions or browser imports.
- Median-of-medians centroid partition bounds construction to O(n log n).
  At most524288 triangles; all encoded indices remain exactly representable.
  Reject nonfinite/overflowing bounds, invalid indices and zero-area triangles.
- Leaf bounds enclose all four vertices of the canonical tolerance-expanded
  barycentric domain, with arithmetic allowance and outward f32 rounding.
  This is NOT a proof against arbitrary ray cancellation/relaxed GPU arithmetic.
- `shaders/webgpu/terrain-triangle-bvh.mjs`: same WGSL candidate for all hosts,
  patch-local coordinates, canonical triangle/normal/AABB predicates, caller
  min/max, finite node budget and explicit invalid status. No active binding.
  Equal-distance ties use the lowest original triangle ID, not DDA visit order.
- `tools/terrain-triangle-bvh-fixture.mjs` + stage tool and GPU page retain
  canonical DDA, BVH, independent full-scan and underbound-negative controls.

128x128 cells:32768 triangles,4194272 payload bytes; coordinator focused run
58.89ms CPU construction (worker49.85ms). Not per-frame/GPU cost. Maximum
512x512 cells costs67108832 bytes, before upload/transient builder allocations;
ordinary multi-patch residency/native buffer limits still need a real budget.

## Verification And Unresolved Compatibility
Ten focused Node tests PASS with actual Naga, including three fixture pipelines,
topology/escape/coverage, input mutation, expanded bounds and maximum allocation.
Reproduce from the candidate source with AIR_WGSL_VALIDATOR pointing at the
existing `native/target/debug/wgsl-validate.exe`:
`node --test tests/terrain-triangle-bvh.test.mjs tests/terrain-triangle-bvh-shader.test.mjs tests/terrain-triangle-bvh-fixture.test.mjs`.

Actual WebGPU:4294 synthetic authored-grid rays,3209 hits; independent readback
poison, per-ray completion/index/validity and error scopes. BVH versus full
triangle scan: ZERO distance/normal word differences. Underbound root control
loses3209 hits, proving discrimination. BVH tested7308 triangle leaves versus
8794112 in brute force; this is a workload count, NOT a timing comparison with
the current DDA or a scene speedup. Device errors empty; device destroyed.

Strict DDA compatibility remains FAIL:561 changed words in95edge/75grazing
queries. No hit/miss changes; maximum distance difference0.0000762939453125,
normal component difference0.03762917220592499. Other4096 authored rays match.
The expanded predicate may accept neighboring-cell triangles that DDA never
visits, and equal-distance ownership differs. Do NOT waive these cases or
silently change the normal policy to call the gate green. First reduce the
boundary cases and adjudicate canonical ownership versus the intended mesh.
No whole-frame cost experiment or renderer integration before that decision.

Independent worker review confirmed that DDA early stopping/visited cells and
globally nearest accepted triangle are not equivalent, even when t is not an
exact tie. Review also found a harness nonfinite-output false-PASS possibility;
finite-output checks and bounded map/queue waits were added. WGSL now rejects
infinite rays/ranges, overflowing squared ray length, and nonfinite/reversed
node bounds. Focused10tests/Naga and the actual GPU run were repeated after
these changes: same561DDA differences, zero brute differences, errors empty.
Next diagnostic must retain both winning triangle IDs, accepted barycentrics,
DDA visited cell order and stop crossing for the170 differing cases. Do not
silently remove tolerances or relabel this incompatibility as harmless.

## Boundary Diagnosis And Cost Closure
Actual198 boundary rays now record DDA cells/order/stop crossing and both
winning triangle IDs, plus independently enumerated accepted triangles and
canonical u/v/guard values. Instrumented DDA matches a separately executed
uninstrumented DDA bit-for-bit before the completion marker is published.
All step markers are present, no overflow, errors empty.170 differ: every BVH
winner belongs to a cell DDA never visited;119 equal-t bits,51 unequal-t bits.
140 BVH winners are nominal-inside triangles,30 need the barycentric guard;
154 DDA winners are nominal-inside,16 need the guard. This is not merely an
exact-t tie, nor proof of Jolt's unknown edge policy. Strict compatibility FAIL
remains recorded. Exact DDA compatibility is not itself geometric authority.

Before any expensive host integration, actual alternating AB/BA GPU timestamps
used the same authored32x32 grid, uninstrumented original DDA versus unchanged
validated BVH, four warmup and16 measured pairs, eight dispatches per batch:

| Workload | Queries/Dispatch | DDA Median ms/Dispatch | BVH Median ms/Dispatch |
| --- | ---: | ---: | ---: |
| Interior/general4096 rays repeated8 | 32768 | 0.094208 | 0.425984 |
| Boundary/grazing198 rays repeated64 | 12672 | 0.172032 | 0.434176 |

BVH is about4.52x and2.52x slower in these isolated workloads. Interior outputs
matched in the separate numeric GPU gate; boundary outputs are intentionally
reported as incompatible, NOT equivalent quality. Quantized/unlocked GPU
timestamps, no hardware clock capture; repeated rays alter cache/coherence.
These are not actual resident transport, whole-frame timing, native or FPS.
No missing query samples/errors; device destroyed. General BVHs/planet mesh LOD
are not disproved, only this replacement of an already regular-grid DDA.

Decision: CLOSED/no renderer integration, no unchanged repeat, no production
promotion. Further edge migration is not the next performance task for this
candidate. It replaces only explicit local DDA, NOT expensive global relief
root marching. A future planetary mesh/LOD authority is a genuinely different
representation with its own image/physics/secondary-transport contracts.

Current focused suite:18PASS with actual Naga. New sources:
`tools/terrain-dda-trace.mjs`, `tools/terrain-bvh-boundary-fixture.mjs`,
`tools/terrain-bvh-boundary-summary.mjs`, `tools/stage-terrain-bvh-boundary.mjs`,
`tests/terrain-bvh-boundary-gpu.html`, `tests/terrain-bvh-cost-gpu.html`.
Evidence adds `terrain-bvh-boundary-{report,records,summary}.json`, screenshot,
`terrain-bvh-cost-report.json` (raw pairs and order) and screenshot/console.

Evidence under `docs/evidence/planet-regression-isolation-2026-10-30/`:
`terrain-bvh-dda-first-*`, `terrain-bvh-brute-control-*`, console receipt.
Fixture geometry/rays are synthetic, NOT captured resident terrain or real
secondary transport. Primary/global relief, photographs, ordinary image,
rebase, stereo, native, performance and public acceptance remain OPEN.
