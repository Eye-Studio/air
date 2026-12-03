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

## Explicit Host Experiment (2026-10-26)

`ray-pass-manifest.js::getGlassTransportStages` validates a boolean opt-in,
requires explicit primaryWater=false and returns immutable five/six descriptors.
Browser compiler and resource owner consume those same descriptors, with exact
graph-file inventory validation before compilation. Browser RHI forwards the
capability; app admission requires framePerf=1&glassSkyStage=1 and an actually
dry scene. There is no persisted user setting or changed default.

`native/tools/assemble-shaders.mjs` accepts AIR_GLASS_SKY_STAGE=1, rejects other
nonempty/nonzero values before export, and selects by authored primaryWater
capability (both Lab and world-dry), never by profile name. Wet/global full
exports stay five stages. `native/build.rs` watches this environment input.
Native frame_profile/pro_transport assign six named slots including sky;
the old five-stage solar/compose cannot silently acquire incorrect labels.

Evidence: full Node1441total/1426pass15skip0fail; native all-target Jolt checks
PASS with opt-in1 and unset. Actual temporary native exporter baseline/opt-in/
invalid/zero test passes, wet bytes unchanged; fake-device browser host test
covers actual shared builder/compiler/dispatch order and resource retirement.
These are host/build checks, NOT ordinary native six-stage GPU acceptance.

Ordinary Chrome reused QA tab1570324445, current app.e0a8860e88.js, fixed
orbit-inside daylight/time12.5/camera, no DOF/temporal change. Six-stage B1 at
120 samples: GPU112.98ms, Glass95.19ms, CPU16.00ms, RAF1004.40ms; fresh errors[].
Image retains ribs/stars/atmospheric limb. Same-bundle five-stage A at120samples:
GPU105.71ms/Glass88.21ms/CPU13.70ms/RAF1004.40ms. Reverse six-stage B2 at120:
GPU113.28ms/Glass95.09ms/CPU16.95ms/RAF1004.65ms. All three fresh error logs[].
Repeated Glass cost is about7.8% worse; candidate FAILS frame-cost promotion.
Do not make this the default or repeat a source-size-only optimization. Another
preserved user Rocket renderer is
active: focus=true does NOT establish GPU isolation or a whole-game FPS claim.
Observed compile logs: B1 sky6158ms/solar3627ms, A solar10057ms. Caches are
uncontrolled, so this is neither a cold-start speedup nor one-second acceptance.
B2 sky5069ms/solar3000ms; full new Glass compile24+7+9+5069+3000+6ms.
Actual browser image inspected after B2; QA returned to menu, no new tabs/server.
Do not promote this candidate merely because individual modules are smaller.

Cursor job glass-sky-native-host-20261026-v1-629adbb1 timed out360.795s, exit1,
three allowed draft files/no report. Coordinator reviewed/integrated and repaired
capability-based selection/source-index assertions, then ran checks above.
The worker snapshot lacked the new shared getter API; snapshots do not see
later coordinator edits. No paid retry or new worker; no claimed worker success.
Native ordinary window remains on the accepted five-stage binary in its menu.

Next: keep default graph; attribute existing Expand/solar work using named
native timestamps before another rewrite. A future sky split needs an actual
bandwidth/dispatch-cost improvement, not just lower per-module function count.
Normal native six-stage window/M4/DX12/Metal/wet acceptance remains OPEN.

## Validator Receipt (2026-12-03)

Independent air_validator append; no build/test/commit/publish in this worktree
pass. QA-only native patch isolated; no gameplay or Android inference, no default
opt-in. Do not recommend repeating this unchanged ABBA bin without a new hypothesis.

**GPU / measured (Vulkan, RTX3060Ti driver 621.14):** fixed Orbit 640×400, same-bin
ABBA ordinary compact **1104B/px**, five-stage vs six-stage candidate. Protocol
4 warmup / 16 reheat / 16 samples / 8 pairs. **HDR and primary hashes exact**
across pairs. Median Glass **14.637056 ms** (five) vs **15.673856 ms** (six); pair
**+1.027072 ms**. Summed stage estimate pair **+1.022976 ms** (consistent attribution,
not FPS). **One test passed** in the assigned suite scope.

**Evidence class:** source/compile unchanged from prior gates; this receipt is GPU
timestamp + hash identity only—no new visual acceptance, no pipeline cold-compile
control, no browser replay.

**Not shipped (separate investigation):** compact **912B/px** Prepare prefilter
candidate—HDR exact on **both Vulkan and DX12**; paired totals **−0.073216 ms**
(Vulkan) / **−0.088064 ms** (DX12). Documented for contrast; not promoted.

**Next investigation:** reduce actual ray work (e.g. Expand/solar path cost), **not**
add another dispatch. Six-stage graph still **FAILS** frame-cost promotion vs five.
