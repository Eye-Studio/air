# Complete Smooth Optical Depth Candidate

## Scope And Source
This is an ISOLATED candidate, not a deployed renderer change. Local source is
.air-agents/release-validation/menu-route-96812632; the private checkpoint uses
the canonical paths listed below. Public runtime remains3ff2ca6d and main docs
head dfde135d. The full project goal and final Earth FPS remain open.

- shaders/webgpu/atmosphere-optical-depth.mjs: one shared WGSL producer and
  complete loop-free consumer; version3/distance-horizon-v1.
- tools/candidates/complete-optical-depth-model.mjs: independent CPU model and
  direct16384-midpoint reference, not an admitted runtime owner.
- tools/candidates/complete-optical-depth-consumer.mjs: strict actual-source
  transform preserving the canonical terrain/body visibility prefix; first
  graph target is SpecularSolarLighting ONLY.
- tools/stage-complete-optical-depth.mjs and tests/complete-optical-depth-gpu.html:
  authenticated smooth-model fixture, not world geometry or frame performance.
- tools/stage-complete-optical-depth-compile.mjs and matching compile page:
  actual current-main modules/layouts, not a stub shader compile.

## Physical Contract
The medium is exp(-max(altitude,0)/scaleHeight), truncated at the atmosphere
outer radius. Optical metres are stored, not RGB transmission or visibility.
This deliberately replaces legacy four-point smooth integration with a
converged physical model, including proper vacuum entry clipping. It is NOT
bit-equivalent to the old quadrature or its outside-shell sampling policy.

The exterior table covers non-ground-crossing rays. Below datum, density is
exactly one: an interior-start ray adds its analytic exit distance to the
outward exterior table value. A ray entering the inner sphere uses twice the
surface exterior value plus the inner chord minus the reverse outward tail.
Thus arbitrary origins below datum and outside the atmosphere are covered
without assuming any solid terrain-interior radius. The ACTUAL world visibility
prefix still runs first and retains its negative blocked sentinel.

Version3 uses distance-to-top coordinates concentrated toward the horizon,
sqrt-height mapping, rationalized span/offset arithmetic, and a dedicated
zero-path top boundary. The earlier cosine mapping generated a measurable
boundary halo on a synthetic Moon-radius atmosphere; the mapping was fixed,
not hidden by widening the error budget.

Only near-outside-shell discriminants use compensated f32 pairs. A measured
Moon-radius tangent initially returned13.7884m instead of5.24535m; the corrected
GPU value is5.23802m, transmission error7.30e-6 through extinction .001.
Bit-masked products avoid assuming a fused fma. WGSL permits reassociation and
does NOT guarantee fused fma; this remains adapter-tested numerical behavior,
not a portable exact-arithmetic certificate.

The model key includes f32 radius/thickness/scale height, dimensions, source
quadrature, version and mapping. It does NOT include camera, Sun or viewport.
A256x128R32Float table costs128KiB. Four explicit texture loads need no
float32-filtering feature. Large optical depths cannot generally use f16.

## Executed Evidence
CPU general comparison:10032transmission checks, maximum0.000227024.
Moon top-boundary checks through extinction .001: maximum0.0000156214.
An under-resolved table fails the SAME .003 budget as a negative control.

Actual RTX3060Ti smooth-kernel GPU:4models x530queries=2120, zero failed/invalid
queries or GPU errors. Models are Earth, a compact body, Mars-scale and a
SYNTHETIC atmosphere at Moon radius (not a claim about the real Moon).
Maximum native GPU RGB transmission error:0.000150481.
A wider extinction test1e-6/1e-5/1e-4/.001, evaluated on GPU depth with CPU exp,
has maximum0.000396529. It is distinct from native GPU RGB evaluation.
These are sampled errors, not a continuous/global proof.

Omitted producer causes1631numeric failures; retaining a previous model's table
causes1230. Normal recovery passes again. These are NUMERIC negative controls,
NOT an implemented renderer generation/ownership guard.
ROOT evidence directory:
docs/evidence/planet-regression-isolation-2026-10-30/
complete-od-v3-{normal-report,normal-rows,omit-report,stale-report,recovered-report,
assets,producer,consumer}.*. The pre-fix boundary failure and V2 baseline are
retained separately, not relabeled as accepted final source.

Full private Node/Naga suite:2722total/2721pass/0fail/1skip/59.853s;
ROOT .air-agents/complete-od-v3-final-tests.log, exec7059 terminal0.
No ordinary source was enabled and no native application was started.

## Closed Production Compiler Gate
The new stager independently verified72source files against actual runtime
3ff2ca6d, rejects additional discovered ray scripts, and uses its exact resource
contracts plus texture22/uniform23(16B). No source from the dirty root is silently
attributed to that release.

Sequential current-main canonical SpecularSolar:87474bytes,
SHA758557e95df33d2b145b33d9b14f2fc2c88c9f69b3a704df2f8c376f868aa631,
semantic35.5ms/total96991.7ms. Candidate91989bytes,
SHAfc76b529e4879aac5b854dfbf99457f4b1f20df3eb80afb8769a9c270040282b
completed134572.6ms, semantic18.8ms, errors[]. Both pipelines are TERMINAL PASS,
but the candidate is38.75% SLOWER to compile in this pair. No compile-speed or
demo promotion is justified. Resources were destroyed and the same browser tab
returned to the public GROUND menu; no compiler remains live.
This is distinct from the CLOSED old partial-domain/inline-fallback candidate
in docs/atmosphere-optical-depth-gpu-2026-10-29.md. Do not rerun that old pair.
Driver cache/clocks are uncontrolled; no universal regression or cold-start
speedup claim follows. The failed acceptance gate is sufficient to keep this
unchanged R32 kernel OFF and avoid RHI/native integration work for the demo.
Raw production-compile.json and screenshot preserve the actual observed result.

## Header-Certificate Audit Correction
An independent next-step audit initially missed the existing per-view producer
in docs/relief-frame-certificate-2026-10-29.md. It is the SAME exact-header
certification idea, not a new optimization:2560numeric comparisons and controls
pass, but wholeGPU54.2638/56.2299ms (~3.5%) and minute-long startup did not
establish demo acceptance. Invocation-private header caching is also closed.
Do not implement or rerun these unchanged scopes. Consult the decision index
before assigning another renderer decomposition.

## Closed Solar Parent Trial
tools/candidates/solar-parent-erp.mjs widened radius envelopes and enabled the
parent ERP derivative bound for arbitrary directions, with an explicit starting
height guard. Field/root/budget and point blend were unchanged. Independent
geometry tests and Naga passed, but the cheap diagnostic did not justify a
production compile trial.

The diagnostic uses5052AUTHENTIC captured origins/field/uniforms but overrides
directions with the captured Sun vector. It is explicitly COUNTERFACTUAL, NOT
actual solar or volume-transport queries. Reference/candidate both use79004
queries, maximum31,1hit; root bits equal/errors[]. ABBA0.372736->0.405504ms is
SLOWER. Earlier grazing-control79004queries also gave no query reduction;
its timing variation is not evidence of traversal savings.
Keep the candidate tools-only; do not repeat or promote this unchanged scope.

## Remaining Gates
No RHI/native residency owner, atomic model/table publication, stale-generation
dispatch policy, model-argument coherence proof or ordinary graph admission is
implemented. Every opticalDepthToSun caller's radius/shell/scale must match the
same immutable table generation; incompatible/unready models need a canonical
PIPELINE chosen before dispatch, not an inline reference loop.

Production pipeline compilation is not actual scene HDR/visibility validation.
The R32 compile gate is CLOSED/NOT ACCEPTED; don't treat the missing host owner
as the next task for this unchanged candidate. A genuinely different pipeline
or representation needs a new bounded cost gate before broad integration.
Need moving camera/Sun, night/dusk/orbit/clouds/reflections/terrain, real
whole-frame GPU and native/backend checks before any default enablement.
A smooth-kernel pass is NOT a startup or FPS fix; public3ff remains unchanged.

## Primary References
The table architecture was checked against Hillaire's
[A Scalable and Production Ready Sky and Atmosphere Rendering Technique](https://sebh.github.io/publications/egsr2020.pdf)
and its [author reference implementation](https://github.com/sebh/UnrealEngineSkyAtmosphere).
The formulas here implement this engine's simpler density-floor model; no
vendor shader source was copied. Numerical portability limits follow the
[WGSL floating-point contract](https://www.w3.org/TR/WGSL/), including non-fused fma.
