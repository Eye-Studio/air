# Invocation-local relief validation candidate

`shaders/webgpu/relief-header-invocation-cache.mjs` is OFF and unregistered.
It replaces only the canonical `globalReliefEnabled` wrapper with a private
tri-state cache (unknown/invalid/valid). The header predicate and every field,
ray intersection, tolerance, fallback and optical function remain byte-identical.
Readonly storage is required; namespace or wrapper drift rejects. Private state
is zero initialized for every invocation, not shared across pixels or frames.
Invalid packets are cached as invalid, not accidentally promoted by a bool flag.

Motivation: canonical atmosphere performs up to12visibility queries which reach
packet validation repeatedly. This is not evidence that the compiler fails to
hoist/CSE it, or that validation dominates the measured30ms. No speedup claim.
No API, resource binding, history key, precision or quality setting changes.

Three source/Naga checks pass:
`node --test tests/relief-header-invocation-cache.test.mjs`.
GPU output equivalence, cost and shader preparation time are NOT measured.
Before registration require same-source full-RHI comparison with malformed and
valid packet controls plus moving frames; reject if cost regresses. Do not
activate simply because the source is smaller or the cached bool is plausible.

Independent source review also confirms existing global max-height shell already
unions actor/camera maxima (`engine/terrain/point-relief.mjs`); another broad
sphere rejection is redundant. A tighter parent-footprint exclusion requires
cheap complete bounds and certified absence of BOTH point supports. Current
interval research does not establish a fast production solution.

## Live GPU Comparison

The existing tools-only device adapter now accepts explicit `headerCache:true`.
Driver flag `AIR_SOLAR_HEADER_CACHE_RHI=1` requires the isolated observed-size
solar diagnostic setup. Only one alternate atmosphere pipeline is compiled;
its resource layout is unchanged. Six ABBAAB cohorts retain12warm/24measured
frames, followed by four0.25m camera shifts with independent candidate/reference
HDR readbacks. All stored quality labels remain unaccepted/defaultOFF.
One owned run is live (handle in agent-status.md). Do not edit its sources or
restart on a polling timeout. Current seven related source/adapter/Naga tests
pass, but GPU output/cost acceptance is still pending.

Offline `tools/helpers/header-cache-result.mjs` rejects incomplete24-frame
cohorts, truncated timestamps or missing moving controls. A provisional narrow
workload gate requires the existing HDR statuses, at least5% median frame gain
and no more than5% worst candidate/cohort P95 regression against canonical.
It always reports productionAccepted=false. Two adversarial evaluator tests
pass; this does not independently revalidate HDR bytes or source provenance.
## Completed: Useful-Speed Gate Rejected

Child26576 exited0 after324.051825s. GPU archive:
`evidence/solar-header-cache-observed-20261113/gpu.zip`.
ABBAAB cohort medians: canonical59.703296/59.637760/59.965440ms,
cache59.113472/58.916864/59.113472ms. Median-of-cohort gain0.9879%,
P95ratio1.00321. This does not meet the provisional5% useful-speed gate.
Every static stored-HDR comparison and all4camera-control pairs are exact.
Independent archive test recomputes HDR metrics and raw timing result; no new
GPU rerun is warranted. Candidate remains unregistered/OFF and is not promoted.

Independent review found no current invariant/dispatch bug. Predicate purity
is true in the captured source, but not authenticated against future predicate
body changes. Do not promote this source helper without that additional contract.
Malformed-packet GPU controls and other platforms were not tested. The exact
source snapshot is retained; the shared field is SHA-referenced to the previous
observed-view archive. This closes this candidate trial, not engine performance.
