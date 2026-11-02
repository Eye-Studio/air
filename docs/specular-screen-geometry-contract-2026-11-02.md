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
