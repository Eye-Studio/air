# Exact Early Stops Without Repeating Traversal

Historical counter checkpoint c712c332. The current budget-prefix continuation,
including changed handling of budget-ended traversal, is documented in
`docs/water-wavefront-budget-prefix-2026-10-25.md`.

Experimental staged nearest remains default OFF. This follow-up is based on
component checkpoint `4031358b`, not the public game. Full lake quality, 10 ms
frame budget and native/M4/VR acceptance remain open.

## Measured Motivation

The original staged implementation ran live Hs 3 m waves with the old query as
an independent oracle in the SAME parent encoder. Three manual snapshots:

| Queue Serial | Requests | Defined Words Compared | Different Words |
| --- | ---: | ---: | ---: |
| 754 | 1303 | 28666 | 0 |
| 2361 | 4937 | 108614 | 0 |
| 3214 | 1055 | 23210 | 0 |

All 7,295 records / 160,490 defined words agree. The status advanced past
sample time 289 s and 3,480 accepted frames; no browser errors or geometry
rejection. Status time is not the exact time of each asynchronous readback.
The screenshot shows actual displaced waves, with intrusive QA overlays; it
does not establish realistic crests, transparent underwater optics or foam.

Separate live run WITHOUT oracle: 120 accepted serial parent frames, GPU median
29.261824 ms / p95 38.4172032 ms, 58/58 scopes timed. Exact fallback alone had
median 4.489216 / p95 12.4780544 ms. Child clearance median 6.22592 ms.
These describe the PRE-counter implementation, not this new revision, and are
not a matched performance A/B against another dynamic time window. Producer
FFT/geometry timing is separate; one captured producer record is not a timing
distribution or an additive total-frame measurement.

## Shared Implementation

`engine/water/nearest-wavefront-contract.mjs` expands FIFO links from 16 to
24 bytes by appending `visits` and `tested`. At 65,536 candidates this adds
512 KiB, bounded by the same actual device limits. Query and final hit ABI
remain 112 and 96 bytes respectively; the manual result comparator is unchanged.

`shaders/webgpu/water-nearest-wavefront.mjs` stores these counters immediately
before precise intersection, after the same increments, skips and box checks
as canonical `waterTriangleNearest`. Incomplete traversal, capacity overflow
and malformed lineage still use the exact original query fallback.

`shaders/webgpu/water-nearest-wavefront-candidates.mjs` marks a computed result
with `0x80000000 | state` in the INTERNAL candidate publication word and copies
the snapshot counters. An unwritten/failed candidate has no publication bit.
This bit is not an admission result: the same numeric high bit in the separate
admission buffer still means "run original fallback".

The resolver checks owner/serial/slot, triangle, counter copies, positive and
monotonic snapshots bounded by the completed traversal. A genuine computed
UNKNOWN or interval tie now publishes a ZERO payload plus counters at that
candidate. It must not copy partially computed intersection data or the final
traversal counters. This matches the canonical early return of `result`, not
`hit` or `best`. HIT/CLEAR still receive completed traversal counts. No new
optimistic CLEAR, budget reduction, tolerance change or nearest-distance pruning.

## Regression Harness

- `tests/water-wavefront-resolve-fixture.mjs` supplies 44 synthetic contexts:
  positive HIT/CLEAR/inactive/UNKNOWN, stale lineage, cycles/truncated FIFO,
  unpublished output, copied-counter mismatch, nonmonotonic counters and ties.
- `tests/water-wavefront-resolve-gpu.mjs` dispatches the ACTUAL shared resolver.
  Negative controls remove real guard/counter code. This tests the resolver,
  not full launch authentication, collection or exact-fallback execution.
- `tests/water-wavefront-resolve-fixture.test.mjs` checks fresh ABI-sized inputs
  and that the oracle rejects stale, wrong-state, payload and stop-counter data.
- Reproduce: `node tools/build-water-wavefront-probe.mjs`, serve trusted HTTPS,
  open `/tests/water-wavefront-resolve-gpu.html`, press Run resolver regressions.

Before the counter change, actual GPU passed 37 cases and rejected two lineage
mutants. Final current harness passed all 44 cases and rejected FOUR actual
shader mutations: old link serial, old candidate serial, copied counter guard,
and zeroed UNKNOWN stop counters. Browser/GPU errors were empty. Source/Naga/RHI
component checks: 172 PASS, zero failure/skip. Assembly passes independently.
Clean selected Git-tree export: 172 tests, 144 PASS, 28 explicit unavailable-
Naga skips, zero failures. Selected code blobs match the tested primary; scoped
knowledge paragraphs are integrated separately, without bulk dirty-doc overlays.
Build app `0d2028db96`, character `b76acc5631` passes;
the two pre-existing terrain CommonJS-in-ESM warnings remain.

Current fixed 12.5 s original-query oracle: all 1,655 records / 36,410 defined
words exact; full internal original/projected HDR/GBuffer comparison exact.
Original-query fallbacks reduced from six to one, without changing final hits.
Current capacity-one test: 1,654 original-query fallbacks/overflow reservations,
all 1,655 records / 36,410 words exact. All SIX full texture fingerprints in
both current normal/overflow runs equal the old fixed control, not just samples.

Current changed-shader LIVE oracle (separate from the previous revision above):

| Queue Serial | Requests | Defined Words | Fallback Requests | Different Words |
| --- | ---: | ---: | ---: | ---: |
| 683 | 3235 | 71170 | 89 | 0 |
| 2171 | 354 | 7788 | 12 | 0 |
| 2911 | 896 | 19712 | 2 | 0 |

All 4,485 records / 98,670 words exact. Latest status advances past 287 s and
3,120 accepted frames; no browser errors. This is three full-record snapshots,
not comparison of every live frame or complete final-post image acceptance.
The 3,235-request snapshot also has 89 records reaching the configured visit
limit. Aggregate coincidence with fallback count is not per-record proof of
why each fallback occurred; instrument actual stop reasons before claiming it.

Changed shader WITHOUT oracle, same fixed12.5s camera/settings/resolution:
120 accepted frames, all56/56 scopes timed. GPU median26.312704ms,
p95 27.5939328ms. Previous staged repeat26.411008ms is effectively unchanged;
DO NOT claim a new meaningful speedup from this counter change. Remaining exact
fallback median2.031616ms is unchanged despite reducing six calls to one: one
unfinished request still imposes the long traversal. Native/M4/VR and current
no-oracle LIVE distribution are unmeasured for this revision.

The counter implementation remains experimental infrastructure for exact early
stops, not an accepted new performance win or a public default. The useful next
target is avoiding a repeated bounded prefix while preserving the original
UNKNOWN payload/counters and checking earlier precise UNKNOWN/ties first.
Do not raise budgets or convert these requests to CLEAR to obtain a speedup.

Raw displayed evidence: `docs/water-wavefront-live-evidence/`. Files without
`counter` describe the PRE-change code; `counter-*` are current. The final
44-case/four-mutant result is `wavefront-counter-resolver-final-gpu.json`.

## Review And Remaining Gates

Cursor read-only lineage review timed out after 182.4 s with no report/changes;
not a review PASS, no paid retry. A separate bounded Codex source review of the
counter optimization completed with no findings. It explicitly did not run GPU
or tests. Coordinator owns actual compilation, dispatch, image and timing gates.

Next inspect exact partial-traversal stop certificates to avoid repeating
budget-ended prefixes, as well as child-clearance traversal and live performance;
current tests do not complete recursive transport, shore breaking/foam/spray,
wetness, underwater quality, native/M4/VR, clean game integration or deployment.
