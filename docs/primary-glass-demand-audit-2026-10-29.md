# Primary Glass Demand Audit, 2026-10-29

This is a source finding and a next-step contract, not an optimization or measured
zero-Glass Earth frame. No production rendering policy changed in this audit.

`env/browser/app.js:prepareGameplayScene` constructs an orbital ring for every
non-Lab scene; `initRHI` therefore sets primaryTransmission even on Earth.
`rhi/webgpu-pro-pipelines.js:compileReflectionPasses/hasReflectionPasses` includes
Glass based on that capability, not observed primary-pixel demand. An off-screen
ring must NOT be removed from world geometry or secondary reflection queries.

Actual classifier is `hit.t >= 0 && hit.isRing > .5` in ray-glass-entry.js and
ray-glass-transport-builder.js. `ray-pro-gbuffer.js:storePrimaryHit` stores metric
distance in hit0.w and packed flags in hit2.b; Ring is bit4, Water bit8, rigid
bit64. Do not read reflectivity from hit1.w as a transmission mask. GBuffer flags
and per-view coordinates must be decoded using the actual existing functions.

`ray-specular-entry.js` consumes fxScratch only for nonnegative ring/water hits;
ordinary hits use litColor and their full metric hit distance. Glass also writes
packed atmosphere distance. A skipped stage must preserve the color-owner and
distance contracts, not leave stale scratch bytes or alias alpha1 as distance.

Next bounded step is instrumented primary-hit coverage for the actual Earth
view, then evaluate exact same-frame GPU work admission separately from optional
CPU compile scheduling. Previous-frame negative readback is NOT a certificate
for a changed camera/view/frame. Unknown/stale evidence must retain required
work. Avoid synchronous readback, scene-name culling and a first-visible-ring
regression that merely moves the multi-minute wait later. No expected FPS gain
is established: previous Earth evidence located larger Direct/Atmosphere costs.

Cursor health status/models passed, but bounded read-only job3adcc093 timed out
151.492s with EMPTY stdout/no edits/no violations. No report was accepted and no
paid retry was made. Coordinator performed this local source audit only; do not
invent a successful delegated review or consider that timeout a runtime blocker.
