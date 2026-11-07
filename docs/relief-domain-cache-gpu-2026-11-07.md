# Separated Domain Cache: Cost Rejected

## Architecture Actually Executed

`tools/relief-domain-cache-producer.mjs` derives interval requests on GPU from
the actual query buffer. A broad-source sphere clipped by the body shell only
schedules work; every record independently evaluates the existing rounded
world/radial/source/broad bounds. One source-cell physical span defines a
proposal. Capacity is64slots per query from the32x16source-grid shape; truncation
only loses acceleration coverage and leaves canonical fallback, not geometry.

`tools/relief-domain-cache-consumer.mjs` contains NO inline interval evaluator.
It validates generation tags, full query bits, capacities, header/record state
and actual half-open T membership after an index hint/neighbors. Only positive
whole-domain records enable skipping. Hits and exhaustion rerun canonical
tracing, including recovery-loop accounting. Original field/local-trace
functions and the reversed recovery root are byte-identical.

Shared ABI `tools/relief-domain-cache-abi.mjs`:64Bheader contains origin,
direction, lattice and frame/source/ray/readiness tags;32Brecord contains T/field
ranges and identity/status;16Badmission contains frame/source tags, count and
capacity. Producer and consumer execute in separate compute passes in ONE
command encoder. No intermediate mapping, CPU interval table or observed-value
substitution. The pass boundary, NOT slot0header readiness alone, completes
publication. Current QA uses separately uploaded immutable identical captured
resources; a real shared live-source publication owner is NOT implemented.
Tags must not be reused while old bundles remain live; rollover/lifecycle is an
open ordinary-host obligation, not something this encoder proves.

## Executed Correctness And Controls

Initial owned child25168exit1/14.4561s exposed a generator bug: a dangling
`@compute` attribute survived old-entry removal. It is fixed with a unique
attribute removal and regression; failed report/stages remain retained.
Compiler diagnostics now serialize message/type/line/column, not empty objects.

Corrected child27828exit0/23.0177s passed, followed by cost-enabled child24668
exit0/16.5503s. Dawn0.6.2/D3D12 required a nonfallback hardware adapter. No exact
adapter identity strings are retained by this runner; do not borrow another
run's adapter receipt. GPU/device/wrapper cleanup errors0. Existing6GiB/120s/
256MiB guard, no counter/clock/security/TDR changes or global process cleanup.

Final run:12ready headers,243supported/202positive records;2661of4204canonical
events overlap positive cache domains. Field escapes, unsafe positive events,
outside events and positive expected-root intervals all0.1000cache attempts,
196skips,804fallbacks,1739fast loops+451recovery loops=2190total vs4192reference.
Four recoveries restore12/12bit-exact roots. Counts are not timing or image proof.

Invalid source-height table, zero direction, omitted whole dispatch, stale
frame tag, stale source tag and missing producer all retain canonical roots/
steps or explicit poison as appropriate. Stale/missing cache enables zero skips.
Full extents/padding/identity, original expected-root fixtures and timestamps
are revalidated in `tools/relief-domain-cache-readback.mjs` and retained tests.

## Actual GPU A/B/A Cost

Timestamp-query feature is requested only when available. Producer uses
indices0/1; consumer uses2/3. Combined0to3 includes the inter-pass gap and
canonical recovery; it does not count just the cheap consumer or saved loops.

| Fixed Twelve-Query Component | GPU Time |
| --- | --- |
| Reference A before | 13.959168ms |
| New producer | 2.686976ms |
| New consumer including recovery | 15.138816ms |
| New producer-through-consumer B | 17.825792ms |
| Reference A after | 13.041664ms |

B / mean(A) =1.3203883495: about32% SLOWER. COST REJECTED; no ordinary activation
or deploy. Consumer ALONE already exceeds mean reference13.500416ms, so merely
optimizing producer arithmetic cannot explain away this failure. This does not
identify the GPU instruction/register/occupancy cause. Do not claim a measured
full-scene FPS regression/improvement: it is one fixed query component, not a
frame, and excludes CPU hierarchy preparation/upload/lifecycle costs.

Host pipeline creation in final run: reference1569.12ms, observed1599.95ms,
consumer4411.29ms, producer6987.16ms. Earlier corrected producer10407.28ms shows
variation. These are not controlled cold-start/caching measurements or fast
startup acceptance. Separating passes reduced observed monolithic compilation
but still misses the intended small/fast-shader direction.

## Verification And Next Gate

`docs/evidence/relief-domain-cache-gpu-20261107/` retains68pinned GPU artifacts,
report and guard. Raw report SHA256:
`e8cc40575091887d1135fc9af9024763627fb2994c54b6943b6f8a9e74051b01`.
The failed-entry-attribute subdirectory retains its actual failure receipt.
Reproduce retained evidence with
`node --test --test-concurrency=1 tests/relief-domain-cache-readback.test.mjs`.
Hardware uses pinned fixtures and existing guarded wrapper with
`-Standalone -ReliefStepObserver -DomainSkip -DomainRecovery -DomainCache`.

Independent review accepted pass-order/data bounds under the immutable full-
dispatch contract and caught all-zero timestamps being treated as0ms. Timing
reader now rejects unmeasurable producer/consumer intervals; zero regressions
are included.43focused/related tests passed;4readback tests passed again after
that fix. Pro-pass assembly succeeds, not full npm/native/Metal/image acceptance.

Do NOT activate/repeat this unchanged cache variant or sweep slot/span/margin
values. Next isolate consumer/recovery GPU cost and eliminate duplicated hit
recovery from the fast ray kernel if that is supported by measurements, e.g.
separate masked canonical fallback/compact work. Require exact first roots,
stale/omitted safeguards and ALL producer+consumer+fallback A/B/A cost before
ordinary activation. No relief quality, budgets, scene scope or original goal
requirements were reduced to make this experiment pass.
