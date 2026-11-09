# Composed Indirect Output Reference

Owner follow-up: `indirect-continuation-owner-2026-11-09.md` adds bounded tiling,
496B browser snapshots and explicit RHI integration. It is not default scene or
full-frame performance acceptance.

## Method

The canonical secondary-hit reference now qualifies sampled lit-hit radiance:
`docs/indirect-hit-reference-2026-11-09.md`. This follow-up checks the final
linear HDR output of the ten-stage graph, including sky, lane order, physical
weight and staged alpha. The full goal remains active.

`shaders/webgpu/indirect-sky-reference.mjs:buildIndirectSkyReference` wraps the
existing `buildDiagnosticPointSkyRayGraph` without changing its five WGSL modules
or layouts. IDs/resource roles are namespaced only. A sixth inspection kernel
multiplies the phase-free2x2 output by the existing source-derived analytic
phase coefficient. Four immutable actual lane origins/directions are used;
there is no interpolation or new spatial admission. The point graph's exact
body-root pipeline is byte-identical to the main graph's root and reused.

The inspection's scaled ray normalization is extracted from the original
diagnostic wrapper, not independently reimplemented. Nonfinite/zero rays or
missing table alpha leave output poisoned. Config64B and actual immutable G0
remain the same through all stages. Seven source tests include all six Naga
modules; this is not execution evidence by itself.

`tools/helpers/indirect-sky-reference-runner.mjs` owns the diagnostic host setup
through the caller's queue-fenced resource scope. Each case resets4view/48Sun
requests/readiness, NaN-poisons all roots, phase-free alpha and F32 radiance,
executes separate ordered stages, and retains raw input words/config/output.
The normal-frame producer/reuse owner is not used for arbitrary diagnostic rays.

`compareIndirectComposedReference` sums canonical hit and alternate point-sky
radiance in the original four-lane order, applies actual stored diffuse*.25,
adds staged RGB and preserves alpha. Finite F32 sums/expectations/errors/budgets
are mandatory. The comparison permits one rgba16float ULP/channel plus1e-6
absolute for the alternate phase factoring. This accounts for storage precision;
it is not bit-exact monolithic sky integration. Missing-root controls must leave
all output poisoned even though the independent reference is lit.

## Actual Result

Owned D3D12 child21360/session89894 exited0 in40.979841s, errors0 including
teardown. All nine cases passed. Twenty-seven graph/hit-reference/sky-reference
validation scopes were null. Two sky lanes and two secondary hits were retained
for each active case, with15/45/75degree Sun changes, Sun off, atmosphere off,
both missing-root controls, and noGI. All four valid sky-reference nodes completed;
noGI rays correctly left the separate sky output poisoned.

Maximum composed absolute RGB difference was8.1002712e-5, within the per-channel
storage budget. Canonical completed-hit difference remained0 in F32. Sun-off and
noGI outputs were exact; both omitted-root outputs stayed NaN. Raw reconstructable
inputs, shaders/requests, all outputs/scopes and process receipt are indexed in
`docs/evidence/indirect-composed-reference-20261109`. Archive tests independently
reconstruct all expected outputs and reject a black-sky substitution in the
sky-only original-Sun case.

The independent hit oracle prepared in20.799s; additional sky-reference gather/
resolve/inspection pipelines took13-52ms, with both root stages reusing the
existing root pipeline. Cache was not cleared. These are diagnostic preparation
times, not startup/FPS benchmarks or added production passes.

Independent preflight caught an overflow acceptance bug: finite3e38 references
could overflow an F32 sum, making both error and tolerance infinite. Finite sums,
expectations/errors/budgets and overflow tests fixed it BEFORE this GPU run.

Independent final audit found no false acceptance or overclaim in the raw run.
Final full Node suite5676pass/38skip/0fail119.011s; standard shader assembly
passes separately. No Cargo generation overlapped snapshot tests. Initial
full5664pass/38skip126.723s predates the sky follow-up and is not the final gate.

## Remaining Gates

The sky oracle is an alternate phase-factored, source-derived staged point graph,
previously qualified against canonical samples, not a new execution of the slow
monolithic canonical integrator. Its relation to the ten-stage unfactored integral
is covered by source identity/derivation and this controlled numeric comparison.
This is one actual surface/four rays, not arbitrary-camera scene-trace equality,
field interpolation admission, full camera image, actor/cloud/point-data support,
native parity, cold startup or frame-performance acceptance.

No scene/default renderer activation, new web/native build or production deploy
is claimed. Public remains38d29799d. Next: bounded frontend ownership/tiling,
same-frame camera/geometry lifetime, then producer-inclusive full-frame cost and
visual verification before release. Keep water/terrain/optics/mobile/XR and all
other original goal requirements intact.
