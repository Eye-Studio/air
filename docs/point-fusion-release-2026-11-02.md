# Exact Point Projection Fusion

## Implementation

Shared pure WGSL transform: shaders/webgpu/point-sample-fusion.mjs; host
registration: point-sample-fusion-registration.mjs, env/browser/modules.mjs,
native/tools/assemble-shaders.mjs and tests/helpers/ray-transport.mjs.
ray-pass-manifest.js applies it AFTER continuation, directional parent/blend
rewrites and stage pruning. This order preserves the currently published
parentERP branch; final generated modules match the measured transform exactly.

rhi/webgpu-pro-pipelines.js selects only clear, dry, single-point-v3 banks for
both primary and transport builders. Constructor pointSampleFusion=false is an
explicit internal opt-out; captured preference must not be shadowed by internal
compilePass options. Full, overview, v4/pair, water and cloud banks remain
unchanged. No resource layouts, ray/root tolerances, resolution, LOD or extra
normal-frame passes change. Unknown source function pins reject generation
rather than silently applying stale formula edits.

## Measured Evidence

Research evidence is retained under docs/evidence/point-fusion-frame-2026-11-02.
Existing Chrome3/tab1570325110, Earth788x559, actual same-frame world dispatch:
original/original and original/candidate seven-field comparisons exact; invalid0.
Fields: HDR, atmosphere, primary rgba32float, albedo, material, auxiliary, direct.
Independent poison clears both actual producer arms, snapshots and readbacks.
Real omitted candidate world produces12,333,776invalid/different words and
detected=true/pass=false; original producer restores visible targets afterwards.
Wide140-degree FOV using real settings also yields exact seven-field equality.
The fixed QA scene freezes dt, so that is changed-ray, NOT moving-camera evidence.

Three240-submission bursts, latest120 asynchronous GPU timestamp samples:
original41.287680ms / candidate38.535168ms / original41.025536ms.
p95:52.1043968 /49.348608 /52.1109504ms. Candidate median6.67%/6.07%lower
against both controls; predeclared>=2%median and<=5%p95 regression gates pass.
Candidate240frames, fallback0, diagnostic comparisons0 during timing.
Not foreground FPS, not100FPS, not a claim that overall planet performance or
NVIDIA cold compilation is solved. External aerial-field producer unchanged.

## Verification And Limits

Production registration/manifest/bank tests exercise exact source finalization,
explicit opt-out, source transitions and excluded scene domains. Independent
review found/fixed the compilePass preference-shadowing bug. Production assembly,
web build and offline cargo check pass. Final bounded full suite:2895tests,
2869PASS/26skip/0fail (node --test --test-concurrency=4 tests/*.test.mjs,
AIR_WGSL_VALIDATE set to the existing Naga host). The earlier all-concurrent
run timed out an unrelated10s terrain/Jolt acquisition; bounded rerun passes
that actual test without a code/timeout change. Menu compilePass extraction
fixture now supplies the new captured constructor preference.
Naga validates syntax/semantics, not real native images/gameplay.

Clean origin/main release branch excludes all rejected reconstruction/budget
experiments and QA pipeline proxy. Ordinary clean-bundle runtime, live movement,
native gameplay parity and public delivery remain separate gates. Not deployed
at the time this receipt was written.
