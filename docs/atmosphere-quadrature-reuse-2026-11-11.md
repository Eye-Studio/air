# Atmosphere Quadrature Reuse Candidate

## Source And Contract

Isolated selected-basec458 candidatec42d1382e in
`.air-agents/atmosphere-quadrature-reuse-20261111`. It does not contain the
separate mobile355e83811 changes preserved on research HEAD. Shared builder:
`shaders/webgpu/ray-atmosphere-query-budget.js`, API
`build(source,budget,{reuseQuadrature:true})`. Omitted/false preserves historical
generated source byte-for-byte. Production browser/native callers are unchanged.

Previously the reserve evaluated all12 unoccluded quadrature samples, then the
bounded transport repeated their density/extinction/solar optics. The candidate
prepares12 invocation-local vec3 contributions and separate eligibility flags,
accumulates the upper reserve in original order, and consumes the same values
through the unchanged fixed-point ledger and ordered terrain queries. It retains
all extinction steps and the final transmission. No new binding, pass or ABI.

Review caught traceBody=true: its transport path may be clipped by the body,
whereas the historical reserve deliberately uses traceBody=false. That route
retains the separate old unclipped reserve integration; the actual ordinary
finite-surface caller (false) uses just one optics integration. A negative CPU
control reproduces the rejected shortcut; do not remove this guard later.

## Verification And Next Gate

Coordinator reran5 focused tests and Naga on complete actual atmosphere modules
with primaryWater=false/true: PASS. Worker additionally reported2 existing
builder tests and8 archive tests passing before review, then2 historical tests
after review. These are not GPU or F32-vector equivalence evidence. Scalar CPU
execution covers ordering, eligibility, Sunoff, empty segment, invalid values,
invalid/error budgets and shortened traceBody path; it does not emulate driver
rounding. Source-expression order preserved is not universal bit equivalence.

Remaining: compare actual retained physical frames, raw HDR/final RGBA and ledger
behavior, then complete-frame cost including transitions. Invocation-local array
spilling/register pressure may remove the hoped-for benefit. Do not activate or
deploy before cost/image gates; no predicted FPS improvement is claimed.
Use the delivered budgeted shader as canonical, not the earlier unbudgeted
330ms atmosphere baseline. Keep previous rejected zero/metadata results failed.

The coordinator's AIR_PIPELINE_TIMING instrumentation can record actual module/
pipeline API intervals during the next necessary full-RHI run, avoiding a separate
expensive startup run solely for labels. See post-tile-startup-diagnosis document.
No live GPU or worker jobs remain at this checkpoint.
