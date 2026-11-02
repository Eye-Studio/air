# View Sky Field: Source Candidate Only

This is NOT the compact Specular Z1 release and is NOT enabled in any game.
Shared source factory in shaders/webgpu/view-sky-field.mjs was supplied by the
bounded Codex worker while the coordinator closed the independent dispatch fix.
No RHI registration/resource owner, runtime dispatch, cache quality or cost gate
has been completed for this field. Do not deploy from its nine passing tests.

## Material Difference

The old unconditional256x128 angular LUT computes directions outside the view
and regresses space; an exact temporal cache invalidates as the Sun moves.
This candidate computes a current-view half-width/half-height atmosphere layer
only for complete2x2 primary-MISS quads. It does not repeat the already accepted
positive-surface aerial field, exact per-pixel sky wavefront, SSR ray march,
optical-depth LUT or moving-Sun cache. Actual current workload was48188 primary
and14256 Specular sky misses at788x559, not a full-screen sky workload.

Producer writes invalid alpha first, rejects incomplete/geometry/mixed quads,
averages canonical proScreenUv corners and integrates one centre direction.
Consumers change only the atmosphere-layer call in getSkyColorInternal and
getPrimarySkyColorFromProMiss. Sun disk, glare, stars, clouds, ring glow and all
geometry/light visibility stay canonical. Four valid coarse samples interpolate
bilinearly. Positive body clip, missing/edge/offscreen/backfacing/invalid samples
fall back to the original integral. This is approximate angular interpolation,
not a nearest-hit certificate or a proof that every interpolated result is good.

The inverse camera basis handles non-orthogonality, eye offset and coverage
jitter; both compute backends retain the same framebuffer Y convention.
Pruned Specular camera dependencies are restored from the actual Direct source,
checked for collisions and pruned again. Unsupported wet/cloud/noncanonical
source or binding10/name collision rejects instead of guessing. Proposed ABI:
group1/binding10 rgba16float write in producer, read in consumers, local-view
ceil(W/2)xceil(H/2). It is NOT a published engine resource contract.

## Evidence And Next Gate

Nine focused tests PASS, including actual existing Naga validation of all three
modules across three clear/dry source variants and analytic CPU projection tests.
Those tests prove source/CPU validation, not NVIDIA GPU pipeline creation or a
single actual cached game pixel. No app build/default/source selector changed.

Next useful work is actual per-view host ownership and complete same-frame
HDR/image/total-GPU gates, with current source/view identity, missing-producer
controls, moving Sun/camera, horizon/seams/odd extents and exact fallback. Include
producer/filtering/binding/dispatch costs. No fixed-view component reruns as a
new milestone. Before adding a second full-view producer, inspect whether the
existing positive-surface aerial producer can safely move after Trace and share
ownership; bounded surface layers must NEVER be sampled as unbounded sky layers.
Half-float quantization and interpolation can fail quality and remain unaccepted.

Independent worker Carson also reviewed the exact Z1 native/browser selection
and provided four behavioral tests for QA fallback and late readback retirement.
Worker closed; existing Cursor executor breaker retained without paid retry.
