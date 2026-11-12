# Optional GPU Work Identity Validation

OFF QA/debug option `workIdentity`, requires typed guarded parallel queues.
`relief-work-identity.mjs` records six vec4u words (96B, not a hash) for each
request. Radial writes identity before resetting work; ordered subsequent passes
complete evaluation. Controller compares every request word before consuming
work. This authenticates bytes, not only ray/epoch. Epoch additionally owns the
immutable world/view uniforms, field, sidecars AND shader graph/policy.

Exact96B sidecar is optional validation, not a claimed free runtime feature.
It adds one capacity-sized buffer and bindings; current cost is unaccepted.
The uninstrumented fast path still relies on enforced reset/evaluate/consume
ordering and immutable generations; these tests do not silently protect that
path when the validation option is disabled.

## Actual Hardware Tests

RTX3060Ti/D3D12 PID23196 terminal0/13.929s, seven variants; errors0/19resources
released (includes diagnostic readback). Earlier PID2720/18.771s tested the
same shaders without preserving pre-consumption work; newer run adds that
observation, not a repeated unchanged timing claim.

- Normal273clear/12077queries.
- Known inside-root control272clear/1UNKNOWN. The substituted root exactly
  matches independently captured NEWgraph scalar control values below-1000m.
  This is a discriminating negative-field control, NOT a certified first root.
- Stale-work skips ALL field passes while fresh request/state/epoch9 is uploaded.
  Pre-consumption readback contains272positive completed old rows,273mismatching
  identities. All273requests reject toUNKNOWN, no global fault needed.
- Capacity512, stale control epoch and round exhaustion remain fail-closed.
- Changed root273clear/12069queries.

The stale test necessarily includes epoch mismatch. It does not independently
GPU-qualify same-epoch changes of each origin/direction/time/depth/base/sample
word. Source comparison covers all words; per-word GPU controls remain open.
Popper found no mapping/race defect under unique writer and separate-pass order.

## Evidence And Limits

Archive evidence/relief-work-provenance-20261112.json.gz108642B,
SHA256f731294eb1f6a811036c693e2a89e75808a6a6b1df37c9f73ca57d6d6df394ad.
Three tests pin sources and raw stale work/identity/negative-root records;
ten focused tests including prior queue paths PASS. Transform collision/repeat
guard is host-only, resulting compiled shader bytes remain exactly archived.

Captured report has a known accounting bug: stale-work says evaluatedQueries273,
but actual FIELD evaluations are0 because all field dispatches are omitted.
273 is reservations only. Future writer corrected; immutable capture retained
without relabeling. Stale controller processing is still real GPU work.

Mixed scenario times are not throughput comparisons; changed-root variant was
41.812ms, not acceptable runtime cost. No warm-clock A/B, images, full-RHI,
native/Metal/mobile or whole-game FPS acceptance. Next qualify validation cost
and full consumers, preserving explicit debug-versus-fast-path contracts.
