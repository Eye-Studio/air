# Actual Trace Event Overlap

## Question And Method

The preceding correlated radial/field model found531positive leaf intervals,
not531saved steps. This checkpoint measures their overlap with actual canonical
trace-sample calls before committing to GPU traversal changes. The preceding
continuation made concrete source/evidence progress; this performs a new GPU run.

tools/relief-step-observer-stage.mjs admits the two reviewed complete body-query
source hashes only. It reversibly inserts counters and records immediately after
the initial and next globalReliefTraceSample calls. All other functions remain
byte-identical. It does not substitute a CPU solver or the transformed stepper.
Per invocation, group3/binding4 stores at most2048vec4(t,field,kind,0) events;
binding5 stores root calls, loop iterations, event count and overflow. Private
invocation IDs avoid cross-ray writes. Capacity guards precede accesses.

tools/relief-step-observer-dawn.mjs runs exactly the12pinned cohort rays through
both the untouched and instrumented root stage. It checks exact reference and
captured roots, then zero-direction and omitted-dispatch controls. The existing
owned standalone guard routes -ReliefStepObserver exclusively, requires pinned
RootQueries, and retains6GiB/120s/256MiB caps without changing host GPU policy.

tools/relief-step-overlap.mjs counts sample events separately from loop steps.
It retains conservative-retry proposals, which need not be monotone in t. It
accounts for all unused slots/tails, explicit outside-model observations and
near-surface events inside a model-positive interval. CPU checks separately
cross-reference the older query counters and field interval values.

## Actual Result

Owned child25744 exited0 in5.776s. GPU errors, wrapper failure and cleanup errors
are absent. No timestamps, counter access, security or clock settings changed;
no browser or extra app window opened. Thirteen lossless artifacts are retained.

| Cohort | Loop Iterations | Trace-Sample Events | Events In Positive Intervals |
| --- | ---: | ---: | ---: |
| Eight selected expensive misses | 3741 | 3749 | 2618 (69.8%) |
| Four positive-hit controls | 451 | 455 | 257 (56.5%) |
| All twelve rays | 4192 | 4204 | 2875 (68.4%) |

Initial samples account for the difference between events and loop iterations.
Every selected root matches both untouched and captured roots exactly. Every
loop count equals the preceding full-query counter capture, not merely the sum.
No event is outside the model coverage. No positive-interval event is within
the canonical trace tolerance, and all observed fields in positive intervals
are contained by their field bounds. Overflow is0. Root/stat tails and unused
event slots remain poison. Zero direction records no events and returns-1;
omission leaves all roots/stats/events poisoned.

This is actual overlap for a SELECTED heavy cohort, not a representative estimate
for all11463rays, GPU occupancy, renderer cost or FPS. The packing is a diagnostic
batch, not original wave scheduling. Instrumentation can alter GPU cost/IR;
reference root and old iteration identities do not establish timing equivalence.
These2875events are not already skipped work. The portable/model/source admission
limits from the preceding receipt remain; no rejection/acceptance flags change.

## Evidence And Continuation

docs/evidence/relief-step-overlap-20261107 contains13compressed raw artifacts,
report.json.gz, guard.json and derived crosscheck.json. The latter retains each
old/new loop count and0positive-field-bound escapes. The original field model
remains pinned to
789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30.
The raw normal event buffer is393280B/SHA
e0d2eba8cbd3949a46e55aafc493e0c059952d26ebf465a06973eb885bcd9f20.
The exact384B selected query bytes and untouched/instrumented stages are kept.

Reproduce using the existing pinned Capture/OriginalCapture/RayDump/DawnModule/
RootQueries arguments and a FRESH OutputDirectory:

```text
native/tools/profile-dawn-sky.ps1 -Standalone -ReliefStepObserver ...
```

The overlap justifies assessing an amortized shared GPU partial-segment bound,
with ordinary tracing for uncertain regions. CPU per-ray interval tables remain
QA data, not a proposed game implementation. Do not repeat unchanged old4x4,
descriptor/context/queue variants that already failed cost. Any new candidate
still needs admitted source/error domains, root/image and ALL-pass cost gates;
this is not a deployment or browser/native/Metal/FPS/full-goal acceptance.

Verification:179focused/related/retained tests pass,0fail/0skip. tests.log.gz
retains the final run. Independent retained tests pin13raw artifacts, reconstruct
untouched/instrumented stage identity, exact roots, prior per-ray counters,
positive-field containment, controls and poison. Analyzer replay is consistency
evidence, not a new GPU run. Ordinary pass assembly succeeds; old34historical
audit-pin failures were not rerun/refreshed. One reused Codex specialist authored
the factory and independent retained checks; coordinator owns the runner,
overlap analysis/validation and actual GPU acceptance. Cursor's paid executor
breaker was not retried.
