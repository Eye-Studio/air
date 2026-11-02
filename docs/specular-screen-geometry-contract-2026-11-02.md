# Screen-Space Reflection Geometry: Proposed Contract

## Reason And Status

Successor implementation (branch only/default OFF):
docs/screen-reflection-geometry-2026-11-02.md. Controlled helper gates do not
establish scene quality/cost or default acceptance. The original audit follows.
Independent Codex shader reviewer Gibbs mapped the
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
