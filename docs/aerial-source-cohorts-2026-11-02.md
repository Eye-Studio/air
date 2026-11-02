# Aerial Field Source Cohorts

Successor comparison COMPLETE: docs/aerial-source-comparison-2026-11-02.md.
HDR/omission/repair and actual source identity pass; whole gain1.49..1.58%
FAILS predeclared2% gate. No default promotion/unchanged retry. Pending gates
below are historical.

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

## Final Build Checkpoint

Runtime checkpointd3955b55810481b7145e9e846387535706d08d4c includes the publication
fence fix. Coordinator full run2891total/2884PASS/7skip/0fail47.385s; assembly
PASS; browser buildPASS125.7s. app7ce3a0ce4c/character135645a70b/stylesbe87a848e6.
Build metadata says dirty=true because of an unrelated pre-existing untracked
evidence screenshot; tracked runtime source is checkpointd3955b55 unchanged.
This is a private candidate, not a publishable clean-release receipt.
Raw final logs are in docs/evidence/aerial-source-cohorts-2026-11-02/.

Staged ONLY unique bundles and private /ground/aerial-source-cohorts-runtime.html
on the existing HTTPS4173 server. Real Earth with fixed QA, adaptive relief,
aerialField=1 and aerialSourceSpecialization=1 is now loading in SAME Chrome tab.
No new server/tab/native application or public deployment. Do not claim its
pending ordinary/source-field GPU dispatch or frame-time gate from this build.

## Actual Earth Execution

SAME loaded private artifact reached actual Earth terrain/atmosphere/reflections
readiness, fixed day/camera/seed and four imagery layers. Explicit aerial
preparation completed producer2846ms/resolve3429ms, errors[]. This is an actual
startup observation, not a cold-cache comparison. The UI does not retain a
source-capability identifier per compiled field; exact single-vs-pair attribution
in this runtime remains weaker than the separately pinned pipeline fixture.

After preparation, one loaded owner ran OFF/ON/OFF, each240submitted frames and
120GPU timestamp samples, no query truncation or foreground/background/upload
skips. ON actually dispatched aerial-field-produce/resolve instead of canonical
pro-atmosphere. Whole encoder medians42.074112/36.962304/41.418752ms, P95
52.8285696/46.2061568/51.9143424ms. ON producer1.703936ms, resolve3.2768ms.
Control1 canonical atmosphere9.404416ms. Observed field ON is10.76..12.15% lower
than these canonical controls, BUT this is NOT the required comparison against
the OLD full-source aerial field. Do not attribute that existing field-method
gain to the new source specialization. No aligned clock trace/foreground FPS
or universal speedup claim. Console errors[].

Original JPEGs before/ON/reverse are retained and visually inspected, without
editing. No obvious scene disappearance was seen; this is NOT lossless HDR,
motion, day/night or source-switch image acceptance. No omitted-producer
negative control or full-field-vs-specialized output capture was run here.
Those remain OPEN, not inferred from the prior field implementation's tests.

Returned through the actual Menu button after OFF2; scene menu appeared.
No terminal job or worker remains. Existing HTTPS server unchanged.
No public deployment/default promotion. Next acceptance MUST compare the same
full-source field with the specialized field, with retained source identities,
same data/view and HDR/poison controls before claiming an optimization.
