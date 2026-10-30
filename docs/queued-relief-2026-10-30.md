# Workgroup-Local Relief Queue: Numeric Candidate

Implementation: tools/candidates/queued-relief-check-entry.mjs generates a
fixture-only64lane kernel with256disjoint cases per workgroup. Lane0 initializes
one workgroup atomic counter, then ALL lanes cross one uniform barrier before
any bounds exit. Each claim owns its ray/cursor privately, advances one canonical
step per loop turn, writes one terminal result, then claims another. No barriers
inside the divergent loop, global queues, extra storage bindings or scratch ABI
changes. Query/advance counters reset for EVERY claim. Zero quantum deliberately
retires after one advance only in the negative-control fixture.

Tests cover source scope, one uniform barrier placement, per-claim counters,
randomized CPU ownership for0/1/63/64/65/255/256/257/1440cases, and real Naga of
the full shader. Coordinator fixture integration retains RayCase/cases/results
declarations; both scalar and queued modules are separately compiled. RHI host
dispatch must match32cases/group for scalar and256for queue. The manual GPU
runner validates those explicit divisors, poisons every output and has bounded
readback/resource cleanup tests. It does NOT measure timings or FPS.

## Actual GPU Gates

Chrome/RTX3060Ti,1440rays over6packets =8640comparisons per gate. Same packets on
both arms: globalv1, flatv3, ridgev3, overlappingv4, disjointv4, actual verified
Copernicus513-square DSMv3 over SYNTHETIC100m planetary parent. Not streamed
ordinary ETOPO/camera composition, not universal terrain or native acceptance.

1. Queue vs original scalar: strict FAIL, same4root-bit differences as the
   unqueued cursor (one unique ray repeated across four quanta,1ULP/7.629um).
   All query counts agree. This known cursor rounding limit is NOT erased.
2. Queue vs unqueued RESUMABLE algorithm: PASS, all8640roots/query counts
   bit-identical, zero repair differences/errors. One-advance control changes
   4756cases and restored inputs recover every result. Thus queue scheduling
   added no observed differences beyond the separately recorded cursor limit.

Evidence in coordinator ROOT docs/evidence/planet-regression-isolation-2026-10-30:
queued-relief-v1-report.json and queued-relief-v2-cursor-reference-report.json,
each with.jpg and-errors.json. Full scalar/cursor gate: resumable-relief-v1-*.
Never call the second comparison a bit-exact pass against the original scalar.

Reproduce: tools/resumable-relief-fixture.mjs --queued [--cursor-reference]
--real-root <existing verified DSM directory> --stage <existing served dist>.
Reuse /tests/resumable-relief-gpu.html and press Run once. No full-game warmup.

## Open Acceptance

No timing result yet; compaction could still lose to atomic cost, registers,
reduced group residency or memory patterns. Next bounded timestamp benchmark
must compare the same rays/data, alternating order after warmup, and distinguish
instrumented root-query cost from full-frame GPU/FPS. Do not build a full game
candidate before a useful root-query gain is observed.

Production SpecularExpand also owns primitives, independent explicit terrain
patches, strict nearest-hit ties, material and normal completion. This queue
ONLY performs global-relief roots; it cannot replace traceScene wholesale.
Actual shared browser/native group mapping, poison/edge/stereo/tile ownership,
immutable relief frame, resize/menu retirement and image/performance gates remain.
No ordinary default/source or production deployment was changed.

Final source suite:2502PASS/0FAIL/1skip,2503total53.011s with actual Naga.
Targeted queue/cursor/fixture/runner suite21PASS. These do not replace the
explicit GPU numeric results or the still-open performance/game acceptance.
