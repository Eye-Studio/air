# Exact Point Trace Summaries

## Status

Isolated candidate, NOT ordinary game admission or a deployment. Previous goal
turn completed and rejected the Glass solar split; this is a different target:
repeated 4x4 point-height reductions inside the actual terrain ray traversal.
No ray, sample, retry, field interpolation, geometric bound or root tolerance
is removed or approximated. No new compute pass or storage binding is needed.

## Implementation

`engine/terrain/point-trace-summary.mjs` builds six exact f32 values per 4x4
node block: height min/max, signed east-difference min/max and signed
north-difference min/max. Subtractions round to f32 before the unchanged
reduction trees. Output is independently owned and node data is not mutated.

`tools/candidates/point-trace-summary.mjs` appends tables to a copied v3/v4
packet after all existing descriptors/nodes. Diagnostic metadata uses reserved
point-frame contract scalars d+34/d+35 (offset/stride6). Table starts align to
four floats and must be exactly representable in f32; total storage is bounded
to128MiB. Actor/camera descriptor and node locations remain unchanged.
The strict source transform substitutes only the canonical reduction block in
`globalReliefPointLocalTrace`; all later geometric and signed slope calculations
remain byte-for-byte unchanged. Missing/out-of-range metadata returns an invalid
local certificate, not an unchecked storage read. This is NOT a stale-data guard.

The largest1025-square field requires25,067,616 extra bytes (23.91MiB); a real
513-square field needs6,242,400 table bytes plus alignment. Existing game buffer
capacity is smaller than worst-case extended packets: do not feed this format
to the ordinary RHI without the resource-budget and publication work below.

## Executed Checks

Focused13Node tests pass, including actual Naga validation of both complete GPU
fixture modules. Independent CPU bit-pattern oracle covers every block of
rectangular grids, signed zeros, cancellation, steep gradients, subnormals,
boundary blocks, validation, ownership and maximum dimensions. Packet tests
check unchanged old bytes, v4 descriptor stability and malformed contracts.
Final full development-tree suite:2606pass/1skip/zero failures,59.996seconds.
This is not a clean release build or native GPU acceptance.

Actual Chrome/RTX3060Ti gate v4:392rays per scenario, four scenarios,1568total;
roots AND trace-step counts are bit-identical. Actual summary-path calls are
nonzero in all scenarios; console/GPU errors are empty. The reference binds the
untouched original packet, not the candidate's extended storage.

The fourth case uses SHA-verified Copernicus DSM513x513 nodes from the existing
Moscow window (SHA7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a),
including interior/blend/outside rays. Its parent is SYNTHETIC100m, not the
ordinary streamed ETOPO/GLO30 composition. Other scenarios are flat/ramp/ridge.

Omitted-table contract changes12/70/114/142 ray results or step counts. A stale
flat table changes0/80/92/101; restoring the proper table repairs every result
exactly. These controls establish test sensitivity; they do not implement
generation ownership for the live game.

Paired timestamp-query observations, alternating AB/BA, four warmup trials,
24measured samples each,16dispatches per timed batch (values per dispatch):

| Field | Reference | Summary |
| --- | ---: | ---: |
| Flat | .968704ms | .907264ms |
| Ramp | 2.820096ms | 2.666496ms |
| Ridge | 1.368064ms | 1.277952ms |
| Real Moscow DSM / synthetic parent | 1.722368ms | 1.669120ms |

The real-node query reduction is about3.1%, NOT a whole-frame FPS improvement.
Finite clocks capture P5 before admission and P0~1905..1920/7001MHz during the
active batch; clocks were not locked or synchronized per GPU sample. No universal
speedup claim. First small-fixture pipeline observations5.296/4.919s and later
warm22.6/18ms are cache/order uncontrolled, not game shader cold-start evidence.

Evidence: `docs/evidence/point-trace-summary-2026-10-30/`. v1/v2/v3 retain the
development of untouched-reference/controls/real-node coverage; v4 is the final
16-dispatch timing method. Generated large JSON stays outside Git.

## Reproduction And Remaining Gates

Run `node --test tests/point-trace-summary.test.mjs tests/point-trace-summary-fixture.test.mjs`
with AIR_WGSL_VALIDATOR for Naga. `node tools/point-trace-summary-fixture.mjs --stage --real`
requires the existing verified Moscow asset; omit --real for synthetic cases.
Use the existing HTTPS server and `tests/point-trace-summary-gpu.html`, then its
single Run button. Buffers/device are destroyed after the bounded run.

Before ordinary admission: shared generation-owned nodes/table publication and
rollback, immutable tables across per-frame rebasing, buffer capacity/device
limits, replacement/repair and cancellation tests, v4 actual GPU acceptance,
real streamed parent plus ordinary full-frame A/B and image/console checks.
Native must consume the SAME derived packet/shared WGSL, not a separate equation.
No ordinary source/setting was switched on by this candidate.

Codex worker Aristotle implemented only the CPU builder and seven tests, then
reviewed integration. Findings drove untouched-reference and stale/repair
controls; generation ownership remains explicitly open. Worker closed. Cursor
executor breaker remains in force; no paid retry or fabricated delegation.
