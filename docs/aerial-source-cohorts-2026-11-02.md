# Aerial Field Source Cohorts

## Material Delta

Research only, based on public compiler-fix runtime8570b3d6/docs78d8f733.
Previous turn closed the zero-city-texture lead using actual GPU evidence.
The old sky/surface split is already cost-rejected; it was NOT repeated here.

The existing aerial field always compiles a full-version terrain producer and
resolve, even when the active immutable terrain packet admits single-point-v3
or point-pair-v3-v4 source specialization. This candidate applies the SAME
already-shared admitted source transforms to those two aerial modules. It does
not change atmosphere quadrature, density, lighting, ray resolution, field
resolution, geometry, height data, interpolation, resource ABI or pass count.

## Ownership

shaders/webgpu/ray-aerial-field.js builds/validates canonical full source first,
then specializes the completed producer and resolve. Default full output remains
byte-identical. Unsupported overview/parent-fine capabilities fail closed.

rhi/webgpu-pro-pipelines.js opt-in aerialSourceSpecialization defaults FALSE.
Each admitted clear source bank owns its producer/resolve and compile promises.
Preparation captures an explicit source capability; active source changes do
not silently publish its result. Runtime requires matching published bank, not
only ready pipelines. Publishing another bank returns changed=true so RHI resets
temporal/motion/exposure history. Missing/unpublished bank uses canonical
atmosphere, not stale source data or a missing atmosphere.

rhi/adaptive-aerial.mjs tracks one prepared key and one published key; stale
completion/failure cannot publish a changed source. No unbounded key cache or
same-key automatic failure retry. Disposal drains the current attempt.
Browser opt-in requires loopback +framePerf=1+aerialSourceSpecialization=1.
Ordinary/public default stays unchanged. Native does not own this aerial field
runtime yet; source portability is not a native-parity claim.

## Evidence And Review

Nine source-cohort tests PASS, including SIXTEEN complete/pruned actual Naga
modules for single/pair x line on/off x producer/resolve. Integration/owner tests
cover pending source changes, stale success/failure, same-key retry, stop,
publication fence, full/single/pair selection and rollback.

Actual SAME Chrome3/tab1570325110 created both production-layout producer
pipelines without errors. Full62002B/f8ff5fd7 semantic5.4ms/total37ms;
single55641B/c72af92f semantic10.7ms/total3548ms. Cache/order/clocks NOT
controlled: this does NOT prove a compile speedup, cold startup or GPU frame gain.
No scene buffers were dispatched by this creation-only gate.

Independent Averroes implemented source-key lifecycle/tests, then reviewed
integration. Its P1 found ready-bank publication bypassing history invalidation;
coordinator added explicit published-bank gating and source-change return values,
with integration regression tests. Full tests/build AFTER this fix are separate
pending gates; the earlier full run2884PASS/7skip/0fail predates that fence.
Assembly PASS; no public/default promotion or FPS fix claimed.

Next: final checks, actual enabled-terrain field output/poison controls and
ordinary same-owner full-field versus specialized-field image/frame cost.
Do not infer those gates from pipeline creation or source length reduction.
