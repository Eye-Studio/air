# Root Arithmetic Context And Seed Repair

PROGRESS, not production activation or a browser-FPS fix. Supersedes the unknown
cause/old-first-chunk distance failure for the original-field seed candidate in
`relief-root-continuation-2026-11-11.md`. Its old captures remain unchanged.

## Decisive Controls

`tools/relief-root-context-gpu.mjs` executes actual authenticated saved fields,
uniforms and10240 identical strip rays. Each variant has independent root-only
scalar and inline begin+advance pipelines, without counters or post-hit queries.
Owner21372 exited0 in6.793s, no GPU errors:

- Root-only scalar matches old scalar bits for every successful ray.
- Inline begin+advance matches the earlier two-dispatch split bits exactly.
- Thus counters/secondary queries are not sufficient to explain the difference;
  an intermediate storage round trip is not required to cause it.

This isolates the changed initialization/loop arithmetic context, not a specific
backend instruction or proven compiler defect. Independent bounded read-only
Codex review confirmed the source equations were copied, not intentionally
rewritten. Cursor remained disabled by the existing timeout breaker.

## Seed Repair

`shaders/webgpu/relief-root-continuation.mjs::seedReliefRoot` keeps initialization
and the first canonical bounded loop in ONE function. It preserves the original
source's step-limit declaration (including non-v3 limits). Existing root APIs and
source bytes remain intact. Only exhausted rays need later `advanceReliefRoot`.
Advance still clamps each call to1024 steps; seed follows the canonical source
limit. No ordinary RHI imports or backend resource contracts were changed.

Owner2564 exited0 in7.576s: both seed variants restore ALL original successful
root bits. Owner27592 then ran seed + serialized tails, same field/rays:

| Variant | First-Hit Bit Differences | Final Hits / Misses | Reference Bit Differences |
| --- | --- | --- | --- |
| Original field | 0 | 7168 / 3072 | 0 |
| Parent-direction field | 0 | 7168 / 3072 | 1405 |

The reference remains the extended SAME ORIGINAL scalar solver, not an analytic
first-zero oracle or same-variant parent reference. Its match qualifies this
original-field numeric fixture only. Parent cross-variant differences remain a
FAILED comparison, not silently ignored. The combined owner exits1 as designed;
stderr/GPU errors are empty. Mixed-tail chunk and completed-state readbacks are
byte-identical. No new residual evaluation of seeded outputs was needed to claim
the original final bit equality; no parent residual acceptance is inferred.

## Retry Boundary Execution

First owner4468 exited1 because no retry occurs on the very first step; this
absence is retained, not called success. Successor26832 checks at most64 one-step
advances, retaining only before/at/after witnesses. On step45, two rays in EACH
variant pause with retry=true. Actual separate GPU submissions retain old
trace/t/f bytes, then execute the conservative attempt and clear retry at step46.
Epoch0 and stale-epoch guards reject pending states even with zero budget.
Owner exits1 solely for the retained split-distance gate; execution errors empty.

## Retention And Open Gates

- `docs/evidence/relief-root-context-20261111/captures.json.gz`:5382078B,
  SHA256 ec321f400860e570c9297243a7ee3605aaf3062e9136dddb0a0720f86d80bbdc.
- `docs/evidence/relief-root-retry-20261111/captures.json.gz`:5592365B,
  SHA256 c1ea93458a93fe9b0862eb9e527b553c1e8535f186e0b1b2081668d0e9ecea69.

15focused tests pass, zero skips, including Naga and independent recomputation
from authenticated raw GPU readbacks. `tests/relief-root-context-evidence.test.mjs`
checks successful-root bits, membership, full scalar equality, failed parent gate
and real retry boundary/epoch controls, rather than trusting report.passed.
All5 GPU owners and reviewer are terminal; no extra terminals/user tabs touched.

NEXT: pin actual per-view field/uniform/source resources and integrate bounded
rare-tail repair into primary output. Then compare full-frame output against a
completed reference, measure its incremental cost, and investigate actual browser
streaming/RAF/settings responsible for reported3FPS. No full-frame or browser
acceptance yet. Do not globally raise the loop budget, reduce detail, activate
the rejected parent candidate, or redeploy unchanged runtime9d1f8d7a0.
