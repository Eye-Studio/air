# Masked Canonical Fallback: Cost Rejected

## Question And Method

Previous separated-cache cost failed: consumer alone exceeded its reference.
This experiment isolates the hypothesis that duplicating canonical recovery
inside the fast shader was responsible. It does NOT tune source cells, spans,
numeric margins, quality or iteration limits.

`tools/relief-domain-mask-stages.mjs` builds two fixed-source stages. Fast keeps
cache validation/stepping but contains no canonical recovery function or binding8.
Positive hits and budget exhaustion defer the ENTIRE query, including any other
terrain candidate. Completed misses publish the body result BEFORE a16B
completion packet at group3/binding12. Packet tags are frame/source/ray/status.
Fallback uses the unchanged canonical root except diagnostic loop counters. It
skips only matching completed packets with a finite existing root; missing,
stale, deferred or poisoned packets run canonical tracing. No CPU ray selection.

Actual graph is producer -> fast -> canonical fallback in one encoder, with
separate pass boundaries. Producer/data/ownership qualifications remain those
in docs/relief-domain-cache-gpu-2026-11-07.md; this does not implement an ordinary
live resource publisher, frame-tag rollover or a renderer feature toggle.

## Actual Execution And Correctness

Final guarded child14768exit0/16.946297s, Dawn0.6.2/D3D12 nonfallback hardware
required. Exact adapter identity not retained. GPU/device/wrapper cleanup0;
existing6GiB/120s/256MiB limits, no security/counter/clock/TDR changes.

8completed queries,4deferred hit queries; four canonical recoveries451loops.
All12roots are bit-identical to the pinned expected-root model. Fast1739+
fallback451=2190iterations versus4192reference. Cache field evidence unchanged:
243supported/202positive records,2661positive canonical-event overlaps, zero
field escapes/unsafe events/root-containing positives.

Invalid source table, zero direction, stale frame/source tags and missing
producer preserve canonical behavior. Omitting fast leaves its completion
buffer entirely poisoned; fallback recalculates ALL12queries/4192loops. A
different fallback frame tag likewise rejects the old completion packet and
recalculates all12queries. This mask is an INPUT to fallback, not a final
presentation-ready flag; final root publication requires fallback completion.

Readback validation lives in `tools/relief-domain-mask-readback.mjs`. It checks
completion identities/tails, exact roots, completed/deferred recovery behavior,
full canonical baseline calls/overflow/tails, and includes recovery work. The
independent review caught missing baseline validation; repaired with mutants.

## Actual GPU A/B/A Cost

Six endpoints measure producer0/1, fast2/3, fallback4/5. Combined0to5 includes
ALL three passes and both gaps; it does not hide canonical recovery.

| Same-Run Fixed Twelve-Query Work | GPU Time |
| --- | --- |
| Reference A before | 9.830400ms |
| Producer | 2.097152ms |
| Fast cache consumer | 8.323072ms |
| Masked canonical fallback | 2.555904ms |
| Combined B | 12.976128ms |
| Reference A after | 9.437184ms |

Mean reference9.633792ms; B/mean(A)=1.3469387755, about35% SLOWER. COST REJECTED.
Even fast+fallback10.878976ms already exceed reference, before producer cost.
Splitting recovery therefore does not rescue this variant on the selected
batch. This is evidence about the whole selected component, NOT full-scene FPS
or a universal result for other workloads. Do not compare its absolute12.98ms
against the previous job's17.83ms as a speedup: that job's reference was also
slower, and clocks/environment were not fixed between jobs.

Host pipeline creation: fast2546.67ms, fallback1800.89ms, producer7377.16ms;
reference1570.09ms. These are not controlled cold compile/cache acceptance.
Shader separation helps observed compile size/time, not demonstrated frame cost.

## Measurement Failure Kept Separate

Initial child772exit1/19.2204s stopped on the ZERO-DIRECTION control: its
zero-work fallback resolved equal timestamp endpoints. Strict timing reader
rejected the unmeasurable phase instead of producing a misleading0ms ratio.
The corrected runner measures substantive normal/fallback/A/B/A work only in
masked mode. Zero/stale/omission controls remain checked for correctness but
are excluded from cost ratios; timing validation was NOT weakened. Failed raw
receipt/artifacts remain in the unmeasurable-zero-control subdirectory.

## Reproduction And Decision

Main evidence: `docs/evidence/relief-domain-masked-gpu-20261107/`,84pinned
artifacts plus raw report/guard. Report SHA256:
`4ff0ef0f6ae1ce6f5962216ed1a2873e8e58905018e3f53bbd6d32ad3b0ec74f`.
Revalidate: `node --test --test-concurrency=1 tests/relief-domain-masked-readback.test.mjs`.
Hardware uses the same pinned fixtures and guarded wrapper with the full chain
`-Standalone -ReliefStepObserver -DomainSkip -DomainRecovery -DomainCache -DomainMasked`.
40focused/related tests pass/0skip; Pro-pass assembly succeeds. No full npm,
native/Metal, visual-frame or ordinary performance acceptance.

Do NOT activate, repeat unchanged, or sweep metadata/span/cell values. Both
cache/recovery integration forms now fail their own same-run component cost.
Next return to representative captured-frame/query-tile profiling and identify
the expensive canonical work/occupancy before another algorithm change. The
selected12ray batch must not substitute for a representative full-frame gate.
Keep every source-quality/first-root/platform/game requirement intact. This
diagnostic branch commit is NOT a production game deployment.
