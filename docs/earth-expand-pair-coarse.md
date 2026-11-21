# Earth Expand Pair Coarse (Opt-In Candidate)

Status: OFF source candidate only. Not a default, cost, GPU, visual, native, or
FPS acceptance. Nearest-body Expand cutoff remains rejected; do not retry it.

## Proof Scope

Measured single-region coarse-fetch elision
(`docs/regional-parent-elision-release-2026-11-07.md`,
`shaders/webgpu/regional-parent-elision.mjs`) skips `globalReliefCoarseHeight`
only when regional fine weight is exactly `1.0` and the interpolated fine value
is normal. Under those guards the original
`mix(coarse, fine, weight)` cannot depend on coarse.

Actual final dry `point-pair-v3-v4` Specular Expand WGSL keeps that same pinned
`globalReliefPrimaryHeight` text. Specialization forces
`globalReliefSampleHeight` to return primary only, and `globalReliefField`
selects parent height solely through that sampleHeight call before actor/camera
mixes. Therefore the same unit-weight normal-fine case is equivalent: the final
selected parent cannot depend on coarse, and actor/camera terms never reintroduce
coarse through parentHeight. Zero/subnormal/NaN/missing/transition fallbacks,
normals, blend/boundary/two-owner order, root limits, field ABI, and
Direct/Glass/Solar modules stay untouched.

Historical ledger notes retained: three-site coarse form rejected (driver crash);
all-stage regional elision failed cost (Expand-only admitted); nearest-body
cutoff rejected (no useful Expand gain). This candidate reuses the measured
single-call Expand rewrite only.

## Opt-In Wiring

Flag `earthExpandPairCoarse:true` (default/undefined/false OFF). Requires dry
`point-pair-v3-v4` world graph. Applies only to `specular-expand.wgsl`.
`regionalParentElision` alone must not enable pair graphs (keeps historical
production oracle). Helper `elideEarthExpandPairCoarse` guards cohort,
primary-only sampleHeight, and field parent selection, then calls
`elideRegionalCoarseParent`.

## Checks And Open Gates

Focused: `node --test tests/earth-expand-pair-coarse.test.mjs` (generated source
identity + negatives). No npm build, Naga-as-visual, GPU/browser, install, or
deploy in this task.

Still required before any default/promotion: actual pair Expand component cost
vs both controls; bit-exact/finite pair field outputs; ordinary browser image +
frame-time; native parity; startup; no Lighting/Solar regression from Expand-only
admission. Assembly/Naga success is not those gates.
