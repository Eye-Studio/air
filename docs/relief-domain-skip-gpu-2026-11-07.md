# Live Domain Skip Experiment

## What Actually Ran

`tools/relief-inline-domain.mjs` adapts the previously executed world/radial and
source-rectangle stages into callable functions. Exact function bodies and
reversible entry/resource adapters are tested. Raw world frame comes from the
same immutable scene/source bindings as canonical tracing, not CPU per-ray
tables or precomputed observed bounds. Only the shared source-cell table is
added at group3/binding6. This is tools-only, not an ordinary graph feature.

`tools/relief-domain-skip-candidate.mjs` injects bounded proposals into the pinned
body-query root. Proposal length derives from one source-cell physical span;
this chooses work, not a safety margin/proof. An uncertain proposal is cached
until its end instead of retrying interval math at every canonical sample.
Positive whole-domain bounds require broad-ball support and the exact pure
source core. Actual endpoints are additionally sampled; uncertain cases keep
the existing trace/retry/rate logic. The1024step budget remains unchanged.

Two guarded standalone Dawn0.6.2/D3D12 nonfallback hardware jobs executed:

| Mode | Child/Exit/Wall | Fast Loops | Recovery Loops | Exact Root Differences | Candidate Compile Host |
| --- | --- | --- | --- | --- | --- |
| Direct skip | 7220/0/45.4695s | 1729 | 0 | 4/12 | 33802.0934ms |
| Canonical recovery | 25404/0/51.2898s | 1729 | 451 | 0/12 | 38072.3405ms |

Both had1054attempts,196accepted skips,858uncertain fallbacks. Reference4192
iterations; recovery total2180iterations, including all451recovery iterations.
Four hit rays each recover once; eight complete misses do not recover. No
GPU/device/wrapper cleanup errors; existing6GiB/120s/256MiB ownership caps hold.
Clock/counter/security/TDR settings unchanged. This runner required a hardware
adapter but did not retain its identifying strings; do not substitute another
run's adapter receipt. No timestamp queries or frame-time measurements here.

## Rejection And Recovery Semantics

Direct skip is REJECTED: all four original hits changed. Differences range from
about0.001m to0.602m in this batch. Fewer iterations are not root equivalence.
`ok=true` in that raw report means diagnostic execution/control checks passed,
NOT quality acceptance; `skipAnalysis.exactRoots=false` and differences remain
retained. Do not silently loosen tolerance or rewrite the failed receipt.

Recovery only accepts a tagged completed miss from the fast attempt. Positive
hits AND iteration-budget exhaustion rerun the unchanged canonical algorithm
from the original ray/limits. A separate recovery buffer records calls/loops.
The canonical recovery function is byte-identical after reversing its rename
and counter insert. This restores all12bit-exact roots here, not universal
miss correctness, image identity or performance acceptance. Preserving a loop
budget alone never proves equal progress/completeness.

Invalid source-height table produces zero skips and canonical fallback roots/
loop counts. Zero directions return miss with zero counters. Omitted dispatch,
every output tail, accounting identities and recovery pads are independently
revalidated by `tools/relief-domain-skip-readback.mjs`; the live runner and
retained tests now share that checker instead of duplicated weaker checks.
Independent review tightened disabled-domain attempt accounting, added explicit
zero/omission corruption mutants and pinned all12reference roots against the
earlier expected-root model rather than only same-run observed output.

## Scope Of The Pure-Core Guard

This PINNED specialized source already contains exact-weight-one parent elision
in `globalReliefField` and `pointFusionField`. Whole pure-core projection plus
bounded broad distance bypasses both parent-distance branches and makes the
elided field-value bound usable without the earlier CPU parent-height range.
It does NOT prove all trace auxiliary execution parent-free: a4x4local window
at coordinate479 reaches481and can cross the blend belt. Source packet
admission/immutability is still required; no general parent-finiteness or
arbitrary-reassociation certificate is promoted. The extra broad9ULPwidening
is conservative slack on the inherited operation-tree length envelope, not an
independent proof of an arbitrary builtin evaluation.

## Evidence And Next Decision

Retained directories `docs/evidence/relief-domain-skip-gpu-20261107/` and
`relief-domain-recovery-gpu-20261107/` include every report-pinned artifact and
guard. Raw report SHA256 respectively:
`9bfd86afc9cb16547805de74bd3e91a5fb22d83c4bf44d927ca5bdf4db433cd6`
and `b5c1d222219bc907d911e1918ee5dc384b3f1e6ce8bc6b008f1521d6231fadce`.

Revalidate with `node --test --test-concurrency=1 tests/relief-domain-skip-readback.test.mjs`.
Hardware wrapper uses existing pinned fixtures plus
`-Standalone -ReliefStepObserver -DomainSkip`; add `-DomainRecovery` only for the
second algorithm. Both switches are explicit guarded QA modes. No ordinary
pipeline, game settings, terrain detail, iteration budget or deployment changes.
37focused/related tests pass,0skipped; after review32affected tests pass again.
Pro-pass assembly succeeds, not a new ordinary pipeline/full-suite/native/Metal
or visual/FPS check. GPU jobs are terminal; no live profiler remains to wait on.

NEITHER algorithm is accepted for production. The recovery root batch passes,
but33-38second compilation fails the intended fast-start direction, and actual
whole-component GPU/image/scene cost is missing. Do not infer FPS from loops.
Do not repeat the direct skip or alter numeric margins/proposal lengths in a
parameter sweep. Next evaluate compile/runtime cost of the separated domain
work architecture rather than injecting this large interval evaluator into
each ray's root loop. Preserve canonical hit/exhaustion recovery and require
actual full-component A/B/A cost + first-root/image gates before activation.
