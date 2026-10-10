# Checked Water Launch And Travel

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
Current same tab moved to lake-underwater QA for the next gate; compiling.
Do not restart on observation timeout or count core-only timings as full quality.
Next: underwater and ordinary views before promotion. No deployment or Telegram
diagnostic sent. Root-exhaustion classification and deeper transport still open.
