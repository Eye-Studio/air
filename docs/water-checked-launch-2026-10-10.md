# Checked Water Launch And Travel

## Post-Review Guard Candidate (Current)

Independent Codex Aristotle01a1259f-a95c-7583-b50d-93002d2eafdf reviewed9b180cf8
and found two P2 cases: flat radius210 edge launch back-crosses outside the disk;
large f32-origin correction with actual storm spectrum lets the JS Newton solve
choose a later crossing across an intervening air interval. The latter specific
witness was refused by CPU f32 emulation, not an executed WGSL failure. Reviewer
completed/closed; no files edited or GPU/browser access. This prevented promotion.

Post-review guards in the selected checkout add disk membership at both
launched origin and recovered crossing. A disk is convex, so its endpoints bound
the straight segment. Admission also requires initialDerivative + curvature *
(t + 1e-6) < -1e-7; global wave Hessian norm times horizontal direction squared
keeps the ideal height-field segment monotone and prevents later-root selection.
ray-water.js emits waterWaveCurvatureBound from the shared wave-model coefficient,
not a duplicated spectrum. Custom JS fields MUST supply a finite nonnegative
global curvature bound; only the built-in flat field defaults to zero. No bound
means refusal. This is not an outward-interval certificate of f32 trig/derivatives.

New regressions cover the exact disk-edge witness, actual max-storm witness,
missing custom bound and rotated travel. Full889PASS/assembly11/all15 Naga and
SPIR-V PASS; direct compose81503 words. Build app.0f02f5fa09.js and
character.b438c2262a.js, CSS unchanged; source9b180cf8 plus local changes.
Loaded exact bundles in SAME IAB2/tab18 surface QA; real pipelines compiling.
All runtime figures/images below apply to PRE-GUARD9b, NOT this newer candidate.
Guarded surface actual all pipelines READY11:58:08.609Z, errors[], Joltactive/
waits0, all full groups n120. Shaded/sign/status/shaded captured: visible primary
launch green, weighted status mostly green/cyan with some far orange, no wide
magenta refusal region. No dense original snow. GPU10.94/p9511.34ms initial
steady shading, CPU9.10/p959.70, packet4.30, present11.90/p9512.70. Same fixed
QA scene; not a repeated controlled performance comparison or M4/100Hz proof.
Evidence water-guard-surface-shaded/sign/status.png, -logs.json and
-shaded-return.txt in the primary cpu-refit-fused-20261010 evidence folder.
Guarded underwater actual all pipelines READY12:06:27.700Z, errors[],
Joltactive/waits0. Same QA/time/camera and app0f02/characterb438. Initial
shaded/sign/status/shaded inspection: launch green, terminal cyan, no broad
refusal region. Actual camera pitch revealed dim green bed and curved blue
Snell window; no above-ground object-through-water witness in this view.
Steady initial GPU12.26/p9512.65ms, CPU9.10/p959.80, packet4.30, present
13.10/p9514.21; not a matched performance gain or M4 measurement.
Evidence water-guard-underwater-shaded/sign/status/window.png, -shaded.txt
and -logs.json in the same evidence folder. Same tab now ordinary game warmup.
Guarded ordinary game all stages READY12:14:30.503Z, errors[], Joltactive/
waits0. Actual UI FOV55/Pro/analytic shadows/reflections/reflection shadows,
mono/third-person/auto animation. After all groups reached120 samples, front/
above/lower show opaque exterior suit and black visor. Front GPU12.45/
p9512.91ms, CPU9.30/p9511.30, packet4.30, present13.50/p9514.71.
Different live wave/date/random view: not a paired speedup. Distant wave bands
remain. Core-only earlier ~100FPS excluded. Evidence water-guard-normal-
front-full.png/txt, above-full/lower-full.png and -logs.json.
Public50c unchanged at this gate; promotion/public runtime not yet verified.
Source7565c972 committed/pushed; loaded dist predates commit with dirty9b
manifest, not clean7565 build provenance.

Independent follow-up by the same reviewer completed/closed: both exact prior
witnesses now return zero/invalid; CPU f32 disk witness also refused. Former
later-root guard value +4.826559 fails the negative monotonic threshold.
All13 targeted CPU tests pass, including rotated travel; both shared consumers
use guards. No concrete remaining regression in this bounded review, not a
f32/trig interval certificate. Reviewer did not edit files or use GPU/browser.

## Selected Candidate, Not Public Acceptance

Production source lives in the managed perf-web-release checkout after 01030fe9.
Public runtime is still 50c37194. Primary main-tree shader WIP is not this candidate.
The full platform goal remains active; this milestone is not M4/native acceptance.

## Shared Method And Invariants

shaders/webgpu/water-secondary-geometry.mjs owns waterSecondaryLaunch for both
initial and child staged water rays. Project the estimated interface onto the
current height field along waterUp, apply the existing 1e-5 clearance, round each
nonzero displacement outward to an adjacent f32, then test the actual field sign.
Four bounded attempts; refusal is existing UNSUPPORTED, never a sky miss.
Fresnel/Snell, wave model, root search, geometry, sample counts and depth unchanged.
The direct builder's QA launch view calls the actual shared launch and checks its
residual independently. It only diagnoses primary reflection/transmission origins.

Up-directed correction is NOT optical travel. Independent Codex Turing review
01a1257f-579f-73a3-8dd0-930285f3f04b executed four original-accounting cases:
root errors +/-0.0002m, incidence mu=1/0.01. Old dot(origin-interface,ray) either
counted root error as absorption or lost up to about 0.001m grazing water travel.
A changed subtraction anchor alone is insufficient for an off-ray displacement.

waterSecondaryLaunchAdvance recovers the launched water ray's backward height-
field crossing in local meters using analytical wave gradients, up to four Newton
iterations. Admission requires negative forward derivative below -1e-7, nonnegative
finite t and residual/derivative within 1e-6 ray meters. Air contributes zero;
both initial and child consumers check validity before using t as skipped water
travel. Failure retains UNSUPPORTED. Removed obsolete WGSL rounded-dot helpers.
This is bounded numerical admission, NOT an interval-certified unique crossing.
Highly curved/grazing waves, all descendant refusals and radiance conservation
still require actual scene evidence. Refusal contributes black in existing bounded
transport; do not describe this as complete physical multi-bounce transport.

## Reproducible Checks

node --test tests/water-launch-path-accounting.test.mjs
covers four exact flat cases, sloped travel, air/tangency/nonfinite refusal,
curved sinusoid versus independent bisection, and both generated consumption sites.
tests/water-secondary-launch.test.mjs covers signed interface errors, planetary
f32 representability, rotated moving fields and refusal. The supplied-hit legacy
expandWaterSecondaryGeometry JS reference remains unchanged and is not the new
production wave-aware oracle.

Reflection emitter original eight hashes stay pinned: only the complete current
water module is replaced by frozen tests/fixtures/water-secondary-before-checked-
launch.wgsl for that independent emitter contract. Exact original kernel fixture
and single replacement assertion prevent silently repinning unrelated helpers.
Current final build: app.5906c3d170.js, character.0c2ab58b2c.js, styles.1eb65c50da.css.
Final full886 tests passed; path5 independently passed.
All15 direct/glass/specular/glossy stages passed Naga parse/validation/SPIR-V
generation; direct compose81247 words. This is not native GPU execution.
Final assembly11 passed after removing dead helpers. No native runtime gate this turn.

## Runtime Evidence And Limits

Earlier side-only candidate app.b6a4db81d0.js: actual full Lake QA pipelines ready,
errors empty; primary launch view became green and previous dense noise greatly
reduced. Evidence water-checked-launch-shaded/sign/status.png and -logs.json in
.air-agents/evidence/cpu-refit-fused-20261010 under primary checkout. That version
still contained the path-accounting defect above and is NOT accepted for release.

Final accounting candidate full Lake surface QA pipeline ready11:24:09.036Z
(atmosphere), same IAB2/tab18. Loaded final script identity verified, errors[],
Jolt active/waits0, all full groups n120. Shaded/launch/status/shaded roundtrip
captured: primary visible water green, terminal palette mostly green/cyan with
some far orange, no widespread magenta. Previous dense snow is greatly reduced;
not all-noise causality or numeric all-child census. Source final build above.
Settled returned shaded GPU10.88/p9511.14ms,CPU9.10/p959.81ms,packet4.30ms,
present11.90/p9512.60ms. Not a controlled speedup or M4/100Hz measurement.
Evidence water-checked-path-shaded/sign/status.png, -logs.json and
-shaded-return.txt under the same primary evidence folder. Cold boot/reflection
compilation still takes minutes and is a separate unresolved startup problem.
Underwater full pipeline ready11:31:29.800Z, errors[], active Jolt/waits0.
Shaded/sign/status/shaded roundtrip executed: initial upward Snell-window view
is blue sky, launch view green and weighted terminal view cyan (air/SKY).
This initial view has no above-ground object witness and cannot alone prove
object visibility through water. Actual mouse pitch down then back showed dim
green textured lake bed and a curved blue Snell window bounded by green reflected
bed. Captured underwater-shaded/sign/status/window.png and -logs.json with
water-checked-path prefix. Fixed initial view GPU12.12-12.58ms; later tilted view
GPU11.34ms with rolling mixed view window, not a controlled speedup.
Ordinary Lake full pipeline ready11:40:45.658Z, errors[], Joltactive/waits0,
no QA/splitter. UI confirmed Pro/analytic shadows/reflections/reflection shadows
ON, mono/third-person/auto animation, FOV55. Front/above/lower opaque exterior
suit/black visor captured. Animated surface still has distant wave bands; this
is not a claim that every alias/noise/breaking-wave requirement is solved.
Settled returned front GPU11.67/p9512.06ms,CPU9.40/p959.91,packet4.30,
present12.60/p9513.50; changing live waves/time/view/random props means this is
not a controlled comparison against earlier release13.11ms or QA10.88ms.
Evidence water-checked-path-normal-front/above/lower.png, front-settled.png/txt
and -logs.json. All normal transport groups n120 in the returned view.
Current same tab remains ordinary Lake, ready, marked handoff.
Do not restart on observation timeout or count core-only timings as full quality.
Next: independent corrected travel source review before promotion; object-through-water witness remains an
open broader optics gate. No deployment or Telegram
diagnostic sent. Root-exhaustion classification and deeper transport still open.
