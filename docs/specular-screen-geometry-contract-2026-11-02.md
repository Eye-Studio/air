# Screen-Space Reflection Geometry: Proposed Contract

## Reason And Status

Optional research implementation exists on codex/specular-screen-hit-20261102;
default remains OFF, not published or performance accepted. Independent Codex shader reviewer Gibbs mapped the
existing code without edits or GPU execution. Ordinary measured source on
research e2090337 had Expand10.813ms/Solar11.076ms out of37.978ms GPU. This is
attribution, not a promise that a screen-space method will be faster.

Professional reference: Epic documents reflection downsampling/reconstruction
and separate quality budgets in its [Lumen performance guide](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-performance-guide-for-unreal-engine).
Its [hardware ray tracing documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/hardware-ray-tracing-in-unreal-engine)
distinguishes cheaper cached lighting from per-hit lighting. These illustrate
explicit approximation/budget choices, NOT a license to silently disable Air
features, claim equivalent hardware performance, or copy proprietary code.

## Reuse, Not Another Full-World Solver

Character shared WGSL already has characterReflectionFramebufferUv,
characterReflectionDepth and characterReflectedScene in
shaders/webgpu/character.js: eye-bounded projection,32march steps,6bisections,
front/back crossing and thickness rejection. Reuse its math through a shared
helper rather than a second camera convention. Do NOT reuse its resources:
the character scene/focus snapshot is produced AFTER Specular/atmosphere/output
in both browser and native; reading it during Specular creates a dependency
cycle or stale-frame input. Character focus depth is filtered log-half, not the
RGBA32F primary G-buffer radial-meter depth. Sky sentinels differ too.

Candidate producer is same-view/current-frame immutable primary G-buffer,
already complete before Specular. Invert actual proScreenUv/proCameraRay,
including per-eye viewport, coverage offset/jitter, native Y convention and
camera-relative origin subtraction. Do not invent a second projection ABI.

Candidate consumer returns accepted/pixel/secondaryT/Hit. Reconstruct position
from the primary sample, recompute distance along the secondary ray, never copy
the primary camera Hit.t. Initially accept only opaque gravity ground; reject
sky/water/ring/character/rigid, screen exits, depth/normal discontinuities,
ambiguous/grazing/thin crossings and exhausted marches to unchanged traceScene.

A screen-depth crossing CANNOT prove nearest world intersection: hidden
occluders and unrepresented geometry exist. Therefore this is an OPTIONAL
approximate hybrid method with an unchanged full-world reference/fallback,
not an exact solver optimization. No ordinary/default promotion without image
and moving-view acceptance, and no claimed raw-bit equality to world geometry.

## Lighting And Integration Gates

Initially reuse GEOMETRY ONLY. Primary litColor is not generally valid secondary
radiance: primary shadeHit enables shadows while reflection suppresses main
shadows on gravity hits; cloud behavior depends on hit.t, and primary water
attenuation/half rounding differ. Keep canonical Local/Solar shading, Beer,
Fresnel/mix and atmospheric ownership. Solar cost is NOT expected to disappear.

Both generated specularStageExpand and compactOpaqueSpecularTransport have
independent traceScene callsites. A capability must cover both, remain disabled
for unsupported banks, preserve default source bytes, and share source/native
bindings. Prefer existing G-buffer bindings over a new full-scene snapshot.

Before an implementation trial, pin default-off source/ABI and same-frame/view
ownership; real projection, hidden-occluder, grazing, silhouettes, stereo,
jitter/rebase and failure/fallback cases need adversarial tests. Predeclare a
matched full-frame cost guard (including extra screen marches/fallback work),
not just isolated accepted-ray speed. Record images/error maps, moving quality,
actual compiler cost, settings, source identities and clocks separately.
No unchanged header/root/LUT/cooperative experiment is implied by this proposal.

## Research Checkpoint And Cost Gate

Implementation: shaders/webgpu/ray-specular-screen-hit.js, manifest transform,
shared native assembler registration, and loopback-only browser capability in
env/browser/app.js/RHI. Only dry clear-world Specular Expand changes. Default
five-stage bytes match b5c791c7; 30 complete generated modules passed Naga.
Current-frame G-buffer is immutable during Expand; no snapshot pass or new ABI.
Accept range is secondary256m/primary2048m, otherwise canonical world fallback.

Controlled actual WebGPU v2:31cases/81hits/22fallbacks/errors0/deviceReleased.
Native-Y case uses coverage4 (the earlier26case phase0 receipt did not test
that interaction). Raw receipts: docs/evidence/specular-screen-hit-2026-11-02/.
Omitted-dispatch negative control fails completion/poison. Complete NVIDIA
Expand creation passed both sources, but screen5490.4ms versus canonical3513.5ms
is NOT a startup improvement or controlled cold-cache comparison. Older raw
pipeline receipt byte fields count UTF-16 units; actual UTF-8 lengths are4more.

Before sampling: require complete required reflections/atmosphere and stable
source/cloud/aerial bank in start/end metadata. Reject contaminated windows.
Record identical viewport, camera/time/settings and source identity; measure
OFF/ON/OFF240submitted-frame windows with120GPU samples. Acceptance requires
at least5% whole-GPU median improvement versus BOTH controls, no worse than2%
p95 regression, and no newly visible reflection leaks/disocclusion/motion errors.
Do not infer FPS from background RAF. Include miss-heavy views; accepted-ray
microcost alone is insufficient. This gate does not waive the separate full
feature/native/foreground/production acceptance requirements.

Independent Franklin review identified unresolved hidden-occluder, bracket
continuity, grazing and primary-material quantization risks. Screen depth cannot
prove nearest geometry; endpoint neighbor agreement does not close these gates.
No default promotion or exact-world-reflection claim is allowed from this trial.

## Actual Full-Scene Trial

Research runtime source e00e090d plus dirty host/observer integration (now
checkpoint62aee9dc), generated app08b7275dcd, existing HTTPS4173/same Chrome tab.
Full build142.2s PASS; final2876tests/2845PASS31skip0fail, assembly PASS. Earlier
five regex-only test failures are retained in full-tests.log, superseded by the
final suite after reviewed capability-forwarding assertions were updated.

Ordinary control first window was INVALID: automatic aerial changed preparing
to active. Second control37.814272ms; candidate warmed74.973184ms then stable
64.028672ms. These are NOT matched A/B: scene randomization, natural clock,
settling actor and aerial coverage differ. Do not quote their ratio as a gain
or precise regression. Both used single-point-v3/base reflections ready.

Fixed planet-shadows uses seeded objects, fixed2026-09-24T09:00Z, fixed camera,
temporal/autoISO/handheld OFF, single-point-v3, clouds OFF and aerial OFF in BOTH
arms (unlike ordinary). First control41.451520ms/p9552.3730944, Expand8.159232,
Solar8.749056. Candidate47.841280ms/p9558.7399168, Expand14.483456,
Solar8.781824.120GPU samples/240submissions each; both actual source/ready
metadata unchanged. Separate nvidia-smi samples both1905MHz/7001MHz/P0; these
are spot observations, not locked clocks. Current evidence FAILS predeclared
5% improvement guard. Return control40.960000ms/p9551.920896, Expand7.929856,
Solar8.454144, same ready/source metadata. Thus observed C/R/C is
41.451520/47.841280/40.960000ms; candidate15.4..16.8%slower, Expand77.5..82.6%
slower. Return clock sample1905/7001MHz/P0. This method is CLOSED for cost,
not an accepted optimization. No ordinary/default/native/production promotion.
Do not rerun unchanged march counts, tolerances or differently named flags.
Quality risks remain unresolved; no need to spend more GPU gates promoting a
method that already fails cost. This does not disprove all screen-space methods.

Final same-tab local menu retirement observed releaselease1/device1 with
19cacheentries/0pending. Then returned to public GROUND menu, no scene started.
No new server/native windows, no active workers/build/test jobs. Public runtime
1982796f/mainb5c791c7 remain untouched. Full original goal remains ACTIVE.
