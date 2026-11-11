# Primary Terrain Completion Bug

The production global-relief root solver returns the same miss value for a
completed no-hit search and for exhausted work. Actual512x320 Rocket horizon
invocation counters find931rays reaching1024steps; down-view maximum is10.
Counter instrumentation preserves all ordinary images, but its cost is not FPS.

An isolated default-OFF candidate reuses the existing parent ERP directional
bound in primary trace. Paired same-device actual RHI median7.274496->6.160384ms
at horizon, with down/sky nonregression. However5593display pixels differ: the
original exact-image gate FAILS and is not silently relaxed.

A diagnostic scalar control with32768QA steps on10240identical GPU-generated
strip rays finds7168hits versus original6652. Old successful root distances
remain identical. Candidate finds7164:512old misses corrected, four still lost
to the1024budget. Candidate has no extra hit where the completed scalar control
misses, and field residuals remain in the canonical band. This is not analytic
exact-first-zero or all-terrain proof; uniforms were repacked from captured JSON.
Both fidelity gates remain FAILED. No renderer default activation or deployment.

Source candidate0fe1cc2d2, branch codex/rocket-primary-parent-bounds, based on
maina6a4c2c6e. Native unchanged. Current experimental opt-in rejects incompatible
cloud/source transitions, another lifecycle gate before public activation.
54source/host tests pass,8actual coordinatorNaga modules validate;14counter/raw
evidence tests pass. All associated GPU jobs are terminal.

Next separate root completion status from true miss and add bounded continuation
for rare exhausted rays. Preserve nearest-root math, tolerances, field/detail,
per-view/source/origin ownership. Do not hide this with lower geometry quality,
blanket ray-budget increases, relaxed image gates or unchanged benchmark retries.
The reported browser3FPS and broader platform goal remain OPEN.

Full actual sources, WGSL, scalar-control outputs, PNGs, raw ABBAAB times and
authenticated archives are tracked on research branch
codex/packed-light-shadow-release in docs/rocket-primary-budget-2026-11-11.md.
Latest public/LAN runtime remains9d1f8d7a0 (photo Worker); do not redeploy unchanged.
