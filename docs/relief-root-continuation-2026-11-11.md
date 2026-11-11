# Bounded Relief Root Continuation Candidate

Successor: `relief-root-seed-context-2026-11-11.md` isolates the arithmetic-context
change and repairs original-field first-hit bits with a canonical monolithic
seed. Final original-field seed+tail output matches the extended scalar fixture
exactly; real retry-boundary execution is now witnessed. Historical failures
below remain retained. Production integration/browser FPS are STILL OPEN.

Status: inactive shared-WGSL candidate, NOT a delivered FPS fix. Public/LAN
runtime remains 9d1f8d7a0. No production RHI/native queue was changed and no
deployment was repeated. User browser tabs were untouched.

## Implementation

`shaders/webgpu/relief-root-continuation.mjs` appends begin/advance/save APIs
without changing the original root API or any original source byte. It extracts
the canonical initialization and root-loop equations using fail-closed anchors.
The 96-byte state consists of six aligned vec4 lanes: ray origin/minT,
direction/maxT, interval/length/tangent speed, trace, cursor/result/retry, and
status/total steps/epoch/view. Status is PENDING/HIT/MISS/INVALID, not a negative
distance masquerading as a completed miss. Each advance accepts at most 1024
steps. Retry, cursor and field are retained across advances. Epoch/view mismatch
invalidates before terminal reuse; completed and zero-budget calls are idempotent.

The host must pin actual uniforms/field/source/origin/view resources through
completion; matching numeric tags alone DO NOT provide that guarantee. This
host ownership and rare-tail queue integration are not implemented yet. The
generator is not registered with ordinary rendering and does not increase the
production loop limit.

## Actual GPU Results

Tools `relief-root-continuation-gpu.mjs` and `relief-root-residual-gpu.mjs` use
the previously retained 10240 GPU-generated horizon-strip rays and actual
production field/modules. Uniforms were repacked from captured JSON, not captured
raw game UBO bytes. These are offscreen numeric tests, not browser FPS.

| Variant | First Chunk Pending / Hits | Final Hits / Misses | Maximum Steps |
| --- | --- | --- | --- |
| Original field | 930 / 6652 | 7168 / 3072 | 2488 |
| Parent-direction field | 4 / 7164 | 7168 / 3072 | 1148 |

Both recover the completed scalar reference's hit membership, including the four
remaining parent-direction misses. Mixed chunks [1,7,31,985] produce byte-identical
final states to chunks of 1024. Seven poisoned guard records remain untouched.
Zero budget, clamped oversized budget, terminal idempotence, wrong epoch/view
and sticky invalid-state controls execute successfully. First/final snapshots
have no pending retry witness: pausing specifically during conservative retry
is still an OPEN execution gate, not implied by source tests.

Exact distance gate FAILS: 1419 original-variant successful roots differ from
the old scalar bits (maximum delta 2.11962890625m). Parent first-chunk differences
are 1761, maximum delta 10.458984375m. Cause is not yet established. The historical
report's parent `referenceRootBitDifferences:0` was NOT computed and must not be
read as equality. Future harness code compares both variants and admits t==0;
the stored original execution/report remains unchanged.

Independent actual GPU field evaluation checks every final hit, using both full
and trace fields. Authenticated successor owner9156 exited0 in1555.84ms:
7168 hits per variant, zero residual failures, maximum0.04998779296875m under
the unchanged canonical tolerance. Admission uses HIT status (including t==0),
rejects no-hit/unwritten fixtures, and authenticates originating state/generator/
field bytes. These residuals do NOT prove earliest-root correctness or erase the
failed exact-distance/image gates.

## Review And Retention

Independent bounded Codex review found zero-distance residual omission and
unauthenticated originating-input use in the first residual tool. Both were
fixed; a new authenticated GPU run passed. It also identified the missing
parent-distance comparison described above. No Cursor task was dispatched:
the existing paid-provider timeout breaker remains closed. Worker is closed.

All owned jobs are terminal: setup9788 exit1 (missing layout binding), strict
distance25340 exit1, complete19528 exit1 (retained distance-gate failure, not a
GPU crash), first residual23744 exit0, authenticated residual9156 exit0. Failed
attempts are retained, not overwritten. Original continuation compiles measured
304.5/355.1/346.2/446.7ms; these small-query times are not full-game compile times.

Authenticated archives use the existing local-query parent blob store:

- `docs/evidence/relief-root-continuation-20261111/captures.json.gz`: 4951915B,
  SHA256 f3cf03354446ac78fab9bde4c4d1c9d52e47e37c7e3f832585ee1c16ca4522bd.
- `docs/evidence/relief-root-residual-authenticated-20261111/captures.json.gz`:
  1011545B, SHA256 c2839439ca5ff54c10649556767b17639d92e57b33a1617d706cc6b9c3b466c3.

11 focused tests pass without skips, including actual Naga validation, source
invariants, archived readback recomputation, origin identity and negative residual
controls. Neither source assembly, Naga, residual success nor this test count is
full-frame image/performance acceptance. Browser 3FPS and NVIDIA full-scene
compilation remain OPEN; current tools have no Browser Use connection and no
CDP/browser-policy bypass was attempted.

Next: resolve distance/first-hit semantics and prove retry-boundary execution,
then integrate resource-pinned bounded tails and measure real full-frame images,
cost and browser workload before activation. Do not reduce terrain detail,
relax tolerance or globally increase every ray's iteration budget.
