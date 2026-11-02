# Optional Screen Reflection Geometry Candidate

SUCCESSOR COST REJECTED/CLOSED:
docs/screen-reflection-scene-2026-11-02.md. Fixed quality passes, but actual
38.404/44.466/38.240ms original/candidate/original;15.8--16.3%slower.
Only204/23782eligible rays reused. No unchanged retry/default/public promotion.
The remaining proposed gates below are historical, not a new work queue.

## Status And Material Delta

BRANCH ONLY, disabled by default. Not published, no FPS/startup claim.
The previous exact projection-fusion step is already public4d133dcc. This is
a different method: reduce some secondary world-geometry queries using the
current primary G-buffer, rather than share algebra within each exact query.
It is not the rejected sparse/ray-budget repair or Direct sky wavefront.
Original contract: docs/specular-screen-geometry-contract-2026-11-02.md.

## Shared Source And Ownership

shaders/webgpu/screen-reflection-geometry.mjs emits the geometry helper and
strict compact opaque Expand rewrite; screen-reflection-registration.mjs is
registered by browser modules, native assembly and the shared test loader.
buildSpecularTransportWGSL({screenReflectionGeometry:true}) requires explicit
clear/dry/world-relief capabilities. False/undefined keep original outputs.
There is NO application/RHI preference, UI switch or default activation yet.

Apply AFTER continuation/directional builders but BEFORE final function pruning
and point fusion. Otherwise actual proScreenUv/proCameraRay/loadPrimaryHit
dependencies have already been removed from Expand. Existing primary bindings
and transport record ABI are reused; no late character scene/focus snapshot,
new texture, history, camera convention or primary lighting reuse.

Only Expand changes. Existing Local/Solar/Compose shading and secondary water
ownership remain intact. Screen candidate returns secondary ray distance,
never copies the primary camera's hit.t. Reconstruct sampled primary position,
intersect its tangent plane, and validate bracket/lateral pixel footprint.
Accept only gravity-only flags, coherent four-neighbor depth/normal/tag data,
front-to-back crossings and non-grazing front-facing normals. Screen exit,
sky, invalid/missing primary, silhouette, wrong material and exhaustion return
to canonical traceScene. March28 steps, six bisections; full cost not accepted.

IMPORTANT projection invariant: shared COMPUTE proScreenUv flips Y in BOTH
browser and native. u.prevCamRight.w controls jitter/motion sign, NOT that Y
flip. Native assembler strips Y only from legacy fragment sources. Invert the
actual compute pixel/eye/jitter expression; do not copy a legacy clip matrix.

## Actual Evidence

Independent Helmholtz authored tests:6PASS/0skip; default/false bytes and ABI,
Expand-only, Boolean/domain/drift/repeat guards,720 projection round trips
(stereo, both jitter signs, roll/FOV/rebase). Actual Naga validates all five
opt-in modules with final point fusion OFF/ON. This is not driver execution.

Actual existing Chrome tab on local HTTPS controlled QA:30checks PASS,
console errors0. Shader SHA4d6b0b852d6a8837465682226776574cf85df4ed2a4766bd78f0df3c7b7c364f.
Fixture uses ACTUAL production camera/projection/primary-load function bodies,
real rgba32float/rgba16float storage textures and the same helper. Twenty
eye/phase/sign cases recover exact pixel IDs; plane intersection returns3m,
not the camera depth. Sky/character/ring/water, omitted primary and invalid
neighbor cases fall back to the controlled world witness. Independently
poisoned result/readback plus completion marker detects omitted GPU dispatch.
Raw fixture/report/image: docs/evidence/screen-reflection-geometry-2026-11-02.
Stage with node tools/stage-screen-reflection-geometry.mjs <existing-dist>;
same tab /tests/screen-reflection-geometry-gpu.html, Run GPU checks.

The world function in this fixture is a CONTROLLED STUB, not actual Earth.
Explicit real GPU counterexample: screen/hybrid returns visible plane3m while
the stub's hidden world blocker is0.5m. This is EXPECTED APPROXIMATION, NOT
proof of nearest-hit correctness. It cannot pass the exact world-root gates.
An optional hybrid mode needs its own declared perceptual/HDR/moving-view
quality gate and actual frame cost; never enable it under an exact-mode label.

Full bounded suite2901/2875PASS26skip0fail. Cargo offline PASS. The first full
run overlapped Cargo's normal generated shader writes and failed the existing
native export snapshot's mtime immutability guard; serial-writers rerun PASS
without test/code/tolerance changes. Never run normal native assembly/Cargo
concurrently with tests asserting generated-directory immutability.
Web build PASS131.2s, local dirtyapp46313c1ead, not staged as game or deployed;
no native gameplay acceptance.

Actual full original/candidate Expand driver pipeline creation also PASSED,
serially in the existing browser tab, errors0. Original SHA20d09b88...ba6b1de
matches the published exact-fusion measured source; candidateSHA8ae6f18e...
93cf24. Creation5347.1/5680.3ms is reported ONLY as an observation: cache state
and concurrent build load uncontrolled. It is not a cold-start comparative
benchmark. Automatic layouts, no bind-group/dispatch/image proof. Full records
and both exact shaders are retained in the fixture plus full-expand-pipelines.
The two complete pipelines are not merely tiny standalone shader compilation.

## Next Gates, Not Another Component Replay

Do NOT rerun the completed720 projection/30 controlled GPU cases unchanged.
Next current-scene candidate quality/accepted-ray distribution, then original/candidate/original
whole-GPU cost including screen misses/fallback. Preserve actual bank/params
and all other stage hashes. Predeclare >=5% whole-GPU median improvement vs
BOTH controls, p95 no more than5%worse; no lowering resolution/ray/detail or
turning other effects off. Quality thresholds declared BEFORE the first scene
difference: all radiance finite; matched no-auto-exposure same-frame tone-mapped
RGB mean absolute error<=0.5/255, RMS<=2/255,99.9th<=4/255,max<=24/255 in fixed
AND changed view. Record raw HDR separately without tone-map hiding invalids;
camera/actor motion, visible/hidden occluders and silhouette cases need explicit
acceptance too. These candidate gates are not permission for exact-mode defaults.
No default/public promotion from helper/Naga or
accepted-ray counts alone. Full original platform/game/water/geo goal is OPEN.
