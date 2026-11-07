# Mixed World-Domain Field Feasibility

## Result

The wider actual GPU projection ranges preserve useful partial domains from the
prior CPU projection model. This continuation is **CPU analysis of retained GPU
outputs**, not GPU complete-field execution, skipped work or FPS acceptance.
No ordinary renderer/default, iteration budget, terrain detail or deployment changed.

| Normal-input measurement | Result |
| --- | ---: |
| Intervals and original-root-parameter points | 1140 |
| Supported complete mixed fields | 1054 |
| Positive whole intervals | 21 |
| Positive original-root points / containing intervals | 0 / 0 |
| Actual canonical loops / trace-sample events | 4192 / 4204 |
| Events in positive whole intervals | 1066 |
| Events outside the tiling / unsafe positive events | 0 / 0 |
| Canonical-event field escapes | 0 |

The byte-pinned CPU projection baseline has the same 21 positive whole intervals
and 1066 overlapping events: both deltas are zero, not recalled estimates.

Each normal/changed group has 5334 actual retained GPU observations: 5029
supported, 305 unresolved; zero radial/height/field escapes or non-unit source
weights in supported rows. Changed world Y+16 gives 1049 positive intervals and
four positive **original-root-parameter** points, not roots of the changed ray.
Only normal inputs enter the canonical-event overlap check.

Trace events include retry proposals and may move backward or pass a first root.
1066 overlaps are not 1066 removable accepted steps. This selected twelve-ray
heavy cohort is not representative full-frame timing. No whole-ray rejection or
fixed step-budget cut follows from these counts.

## Method

`tools/relief-world-domain-field.mjs` requires an owned v3/parent1 source snapshot
and matching point/world frames. It consumes independently validated actual GPU
position/coordinate ranges and packed outward F32 T intervals. Controls remain
recorded but cannot become terrain positives. Unsupported projections, out-of-core
source ranges and uncertain finite-parent domains stay unresolved.

The source-bound cover is built from source data only. Rounded unit-weight
support removes parent dependence only for finite parents; geographic/parent
models establish that condition over the GPU box. Altitude uses the original
world ray/T with the **CPU correlated radial model**, never a box diagonal or
observed radial value. F32 subtraction and maximum interval root tolerance are
retained. Arbitrary reassociation and all-platform certificates remain open.

`tools/probe-relief-world-domain-field.mjs` pins GPU report/artifact bytes,
regenerates world inputs/WGSL, verifies uniform/source frame bytes and replays
projection validation. It loads the captured camera/body uniform and source
generation, composes fields, checks supported observed samples and applies the
canonical-step analyzer including kind/count/poison controls. Every supported
overlapping interval is checked against actual canonical observed fields. No
observed field or radial value constructs a bound.

Independent Codex review found a vacuous-success risk: all fields could become
unresolved while violation counts stayed zero. Separate gates now require both
safety and nonzero support/positive interval/event coverage. Nonnegative,
internally consistent counters are mandatory. Regressions cover all-unresolved
and zero-overlap evidence, safety failures and allowed changed original-root
points. Passing this gate is not renderer activation or performance acceptance.

## Next Gates

Port correlated radial/complete-field support and source-cell rectangle lookup
to a bounded GPU experiment with uncertain canonical fallback. The wider GPU
projection did not erase overlap: do not repeat angular-margin/node-size sweeps
or the rejected all-level query per sample without amortization. Live source/frame
ownership, actual first-root/image identity and whole-component A/B/A cost remain
required. No per-ray CPU QA tables belong in the game. The full original goal
including performance, geography, water, refactoring and platform readiness stays open.

## Evidence

```text
node tools/probe-relief-world-domain-field.mjs FRESH_OUTPUT.json
node --test tests/relief-world-domain-field.test.mjs tests/relief-world-domain-field-readback.test.mjs
```

`docs/evidence/relief-world-domain-field-20261107/report.json.gz` retains all
mixed rows, canonical event overlap, observation summaries, source/input pins and
baseline comparison. Decompressed size 2406602 bytes; SHA-256
`b1a61aadfd8b895d5379887b3eb7601e5a7742dc269f3b605c4a13df569f88c3`.
The retained test recomputes the entire report, not just counts. The prior actual
GPU run is in `docs/relief-world-domain-gpu-2026-11-07.md`. No new GPU/browser/native
job, counter/security change or paid Cursor call occurred in this continuation.

87 focused/related tests pass, zero skipped, serialized; actual output is in
`tests.log.gz` alongside the report. The unchanged Pro-pass assembly check
succeeds, not new compilation/execution of ordinary game pipelines. Historical
unrelated audit-pin failures were not refreshed; no full-suite green claim.
