# Exact Point-Interval Addition

## Rejected Direction

A proposed nearest-bound box cutoff was reviewed and removed before building
the game. The current nearest API treats a later ambiguous or invalid candidate
inside the original finite query as UNKNOWN, even after a nearer hit. A box
cutoff at best.upper can hide that failure. Fewer tested triangles is not by
itself proof that the existing validity/ordering contract was preserved.

The canonical nearest function is unchanged. Its pre-proposal SHA-256 is pinned
in `tests/water-triangle-nearest-source.test.mjs`:
`eac032326a252b7708a78e82de5e56c75cc966a714a87a836e79f65566704ad9`.
No nearest-pruning option remains in the source factory. The rejected mutation
is generated only inside `tests/water-nearest-pruning-gpu.mjs` as a negative
control. That fixture's invalid-far input deliberately is NOT accepted producer
geometry; it checks the strict query failure policy, not a hidden production
mesh defect or proof that all conventional nearest-BVH pruning is invalid.

## Evaluated Change, Not Retained

Candidate `occupiedIntervalAdd`: after normal
admission, compute the lower scalar operation once. If both operand intervals
have bit-identical endpoints, the old upper call has exactly the same operands,
result bounds and validity. Return the already computed lower interval. Invalid
scalar results are the same zeroed-invalid record as before. Opposite signed
zeros are not collapsed. Non-point intervals retain the old upper computation,
validation and output assembly. This introduces no tolerance/range/geometry or
optical branch change, and no extra GPU pass.

This candidate was later removed from the engine because the actual scene did
not improve. It survives only as a generated QA function in the arithmetic
fixture. The restored canonical add function matches committed109cc718 exactly
and is pinned by SHA-256468239564cb62a2013f8d267f617f46a5baa84623b4e7e8dc5f778c7d4cdd1d8.

## Verification

- 114 selected Node tests pass, including Naga for actual nearest/wave/endpoint
  closures. The nearest function hash proves removal of the rejected change.
- Actual Chrome GPU arithmetic fixture: 8,963 interval pairs, 26,889 add/mul/div
  operations, 20,437 admitted and 6,452 rejected. All bound bits and validity are
  identical to original add/four-corner hull implementations; GPU errors0.
  `.air-agents/interval-add-gpu-20261024.json`.
  Final QA-only candidate wrapper also executed and passed all26,889operations;
  tracked result: `docs/water-point-add-qa-2026-10-24.json`.
- Fresh preceding app635336bbce, fixed lake time12.5/camera/844x610, 120 serial
  accepted frames: GPU median56.229888ms/p9559.1986688ms, nearest31.424512ms,
  child13.565952ms. `.air-agents/interval-add-before-20261024.json`.
  Tracked full profile: `docs/water-point-add-before-2026-10-24.json`.

Actual negative-control GPU execution passes all13cases, including tie, interval
overlap, wrong side/position, original finite-range tie, budget exhaustion and
malformed node/near vertex. In the deliberately invalid-far case, original is
UNKNOWN0 while the pruning mutant reports HIT2/triangle96; the oracle catches
the forbidden change. Ordinary valid near-first work would shrink97->33 tested
triangles, but that alone does not justify weakening the current contract.
Raw `.air-agents/water-nearest-prune-rejected-gpu-20261024.json`.
Tracked full report: `docs/water-pruning-negative-evidence-2026-10-24.json`.
The first fixture attempt had nodeCount/leafCapacity fields swapped and failed
closed; its separate raw result is retained as
`.air-agents/water-nearest-prune-fixture-invalid-metadata-20261024.json`.
Those test fields were corrected, not engine tolerances or expected results.

Built candidate appcc738c352e/characterf9dd0c149f actual120-frame GPU:
median56.885248ms/p9560.0375296ms vs baseline56.229888/59.1986688ms.
Nearest32.047104ms/child13.697024ms. No improvement was demonstrated (~1.2%
slower in this A/B, within plausible run variation), so there is no speedup claim
and no reason to retain the extra branch. Raw after-profile:
`.air-agents/interval-add-after-rejected-20261024.json`. Both settings snapshots
match; all51passes timed and consoleerrors0. No post-change pixel readback was
taken for the discarded candidate. The two earlier proven optimizations remain.
Tracked after-profile: `docs/water-point-add-after-2026-10-24.json`.
Final restored source build2cfe06d0c5 succeeds (two existing terrain warnings).
That restored bundle was not separately re-run on GPU; exact engine interval
module restoration to109cc718 and nearest-function hash were verified instead.

The checkpoint saves arithmetic QA/regressions, this note and raw evidence;
it is not a whole experimental engine snapshot. The negative-pruning harness
and nearest source-hash regression remain in the primary integration tree,
pending their complete shared shader dependency closure, not in this scoped
checkpoint. Do not claim the13-case harness is runnable from the checkpoint alone.

Next inspect32-triangle leaf granularity, without weakening nearest UNKNOWN/tie
policy. These rejected alternatives must not be repeatedly reimplemented merely
because their standalone tests pass. Complete lake
transparency/underwater/breaking/shore effects, public
delivery, native/M4/VR and the10ms target remain open.
