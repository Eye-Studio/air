# Glass Sky Stage Candidate

## Candidate, Not Production

`EngineLightingStageBuilder.splitGlassSkyStage` is an explicitly invoked
experimental graph transform. Normal browser/native manifest builders and
catalogs still produce their original five-stage Glass graph. No production
sixth dispatch, compiler job or new scratch field has been enabled. Keep the
published ba9cfd1b raster-demand release while runtime acceptance is unfinished.

The candidate separates miss sky radiance from opaque surface solar shading:
prepare -> expand -> local -> sky -> solar -> compose. Sky writes the existing
leaf.color only for opaque misses or water SKY status; otherwise preserves its
prior local value. Solar miss handling consumes that stored sky value, and water
attenuation still happens once in Solar. The original guards/leg ownership/Z12/
tile addressing, weights/film/Compose and1104B dry/3024B full ABI are retained.
Canonical status/miss markers and matching storage/layout stride fail closed.

Full/water graph source construction has unit coverage, but numerical staged
execution below covers DRY legs only. Wet nested-water execution remains OPEN.
This is not permission to enable the stage in a water scene without its own
geometry/status/Beer test cases. Skipping the sky stage must fail the oracle.

## Executed Evidence

Codex Kant owned only tests/glass-sky-stage.test.mjs, found that malformed graphs
without manifest.layouts were accepted. Coordinator fixed the guard and added
record-stride/binding validation. Thirteen source/ABI/policy/dependency checks
now pass; worker closed, no duplicate/retry. Worker did not run GPU or builds.

Actual Vulkan RTX3060Ti: glass_sky_stage_matches_full_gpu runs canonical FULL
five-stage3024B vs candidate COMPACT six-stage1104B over259x9, two reused frames,
full-image/128/256 tile variants, poisoned scratch/output and every omitted
candidate stage.55944 output channels match bit-for-bit. External geometry,
sky, atmosphere and lighting use deterministic fixture helpers. This is not
an ordinary image, real atmospheric transport, wet-path or FPS acceptance.
The extended runner also reran both original five-stage compact GPU tests:
168channels and55944tile channels exact. All four ignored GPU checks passed
together, including the candidate and production pipeline-creation probe.

glass_sky_production_pipelines_gpu creates actual pruned WorldDry production
modules/pipelines, without external math stubs: original solar, candidate sky
and candidate solar all PASS. First harness attempt failed on the ORIGINAL
pipeline because automatic layouts lacked storage-texture features. Fixed the
harness to request the existing ProTransportPass::required_features contract;
no production feature or shader workaround changed. Pipeline validation is
distinct from the numerical staged dispatch and ordinary scene execution.

Observed Vulkan module+pipeline times2649.643/986.277/1298.264ms. Driver cache
is uncontrolled, single ordered run, NOT matched cold-cache benchmarking or a
universal compile-time guarantee. Generic (line-light-enabled) source inventory:
original solar65684chars/102functions vs candidate solar52443/83 and sky48101/73
for dry; full variants differ only39chars. Cumulative shader bytes grow; runtime
dispatch overhead and total cold/warm startup MUST be measured before promotion.
The later regression run observed197.978/106.575/123.184ms respectively, with
multiple tests active and uncontrolled caches. This sharply different result
reinforces the limit: do not describe either run as controlled cold compilation,
sum those numbers into a fair startup benchmark or promise one-second pipelines.

Full Node1437total/1422pass15skip0fail, native all-target Jolt CheckOnly PASS.
Logs .air-agents/glass-sky-candidate-gpu.log,
glass-sky-production-pipelines.log, glass-sky-candidate-js.log and
glass-sky-candidate-check.log. Current production shader functions remain exact;
new candidate has no ordinary browser/native runtime or M4/DX12/Metal acceptance.

## Next Gate

Wire an explicit bounded dry-only candidate through shared stage metadata,
native safe export and browser/native owners in a reversible experiment. Require
ordinary image/error and same-view old/new/reverse-control GPU frame times,
plus actual startup totals/max-stage timing. Avoid claiming source-size savings
as compilation speed or publishing a sixth-stage graph before both hosts can
consume it. Full original project goal remains active and unshrunk.
