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
