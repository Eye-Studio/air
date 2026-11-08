# Sky Radiance Field Lifecycle

`engine/render/sky-radiance-field-state.mjs` adds a backend-neutral state owner
for the previously qualified local radiance representation. No browser/native
render graph uses it yet; this is lifecycle implementation, not runtime or GPU
resource acceptance. The complete goal remains open.

## Identity And Absence

`describeSkyRadianceField` captures an immutable exact dependency descriptor:
body identity/center/radius, F64 world anchor, orthonormal frame, Sun direction/
enable/intensity, atmosphere enable/density/thickness, model revision and field
resolution. It does not round planetary positions to F32 or introduce an
unqualified movement tolerance. Unknown/incomplete/nonfinite inputs fail closed.
Feature, indirect or atmosphere OFF produces no descriptor and triggers absence.
Clouds/new medium dependencies require an explicit descriptor/model revision
extension before integration, not implicit reuse of an old key.

The key is not a spatial error certificate. Query positions/directions still
need an independently qualified domain and exact fallback. Two different world
anchors never reuse each other's field merely because their heights are close.

## Preparation And Retirement

`createSkyRadianceFieldState({build,retire,maxResources})` injects platform
adapters. At most one build runs at a time. Supersession aborts its signal but
waits for actual settlement before starting the latest requested build. Even
an A-to-B-to-A transition cannot resurrect an aborted A completion. Ready fields
are acquired only with the current exact key; pending/failed/disabled states
return null, so callers retain canonical transport rather than stale lighting.

Identical failed requests do not automatically retry each frame. Explicit
`retry()` is needed; changed inputs may start a new request. A successful build
must hand off a uniquely owned usable resource. Build adapters retain cleanup
responsibility for allocations made before a rejection. A late successful
allocation is retired, never silently leaked or published.

Acquisition creates an idempotently released consumer lease. The caller MUST
release it only after its actual GPU completion fence; the retirement adapter
must also safely handle submitted use. Invalidating a current field removes
the owner's reference without destroying consumer-held resources. Disposal
waits for preparation, outstanding consumers and asynchronous retirement.
Leaking a lease therefore prevents disposal: it is not forcibly invalidated.

The default resource cap is3 (configurable1..8), counting ready, pinned and
retiring resources plus the single reserved build slot. A retiring resource
continues consuming its slot until its retirement promise really settles.
Allocation resumes only after a slot is freed. A retirement error quarantines
the owner: no more allocations or acquisitions, error visible in status,
and disposal rejects with an aggregate error. Recovery requires the adapter's
device/resource recovery path; `retry()` does not bypass quarantine.

`idle()` means no active build/retirement promises, NOT ready or all consumers
released. Inspect phase and acquire result before use. `dispose()` is the full
ownership drain. These are host contracts, not evidence of GPU fence correctness
in an actual frontend; such adapters still need implementation and tests.

## Verification And Next Gate

`tests/sky-radiance-field-state.test.mjs` covers exact dependency keys, immutable
snapshots, malformed/disabled inputs, key reuse, pinned retirement, serialized
stale completions, failure/retry, OFF during preparation, asynchronous disposal,
cleanup errors, A/B/A races, memory caps and quarantine. Tests use deterministic
deferred promises, not a GPU. Existing sky interpolation and retained actual
GPU reference tests run alongside them.
Final focused run:23 passed/0 failed, including11 lifecycle cases. Independent
worker review of the final cap/quarantine version found no concrete findings
under the stated adapter/fence contracts and independently passed all11 cases.
The full Node suite was not rerun for this isolated unactivated owner module.

Next: connect actual field bake/texture adapters and submission fences, then
qualify invalidation and fallback on changing real frames. Below-hemisphere,
night/terminator, wider spatial error limits and coupled Earth image/full-frame
cost are still required before default activation or deployment. This owner
does not solve four-ray aperture variance or authorize removal of occlusion.
