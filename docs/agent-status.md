# Current Agent Handoff

2026-12-04 Rocket trace pair browser oracle capture (docs only): Chrome WebGPU
loopback, RTX 3060 Ti, dry mono Rocket, ready clear `point-pair-v3-v4` schema 4,
1097×570, `rocketTracePairOracle=1`. Same-frame oracle capture `complete`: 128
stratified samples, 95 terrain hits, depth/flag drift 0, allZero 0, poisoned 0,
pairwiseParity true; stratified G-buffer witness only, not HDR or whole-frame FPS.
Public `website/docs/mechanisms.md` source link fixed to repo-relative
`docs/rocket-trace-browser-oracle.md` per `tools/build-public-docs.mjs`. Keeps
prior A/B/A2 Trace ~7.6% on B without whole-frame win; no rollout. QA tab/server
stopped. Open: 1097×570 vs Dawn pad byte harness, scene geometry parity, Node
coordinator vs live capture.

2026-12-04 Rocket trace actor-coordinate browser A/B/A2 (docs record): Chrome
WebGPU loopback, RTX 3060 Ti, dry mono Rocket, Ray/free initial camera
stationary at 406.389 m altitude FOV 70, 1097x570 render / 2195x1140 display
scale 2, 120 samples each, tab focused. Ordinary orbit day/night maps on all
three paired arms; active clear bank `point-pair-v3-v4` schema 4 ready. Arm A
baseline boot (`rocketTraceActorCoordinateQA=0` only); B
`rocketTraceActorCoordinateQA=1` with authenticated `actor-coordinate-qa`
scene-diagnostics receipt; A2 baseline with authenticated receipt. GPU frame
median/p95 ms: A 42.60/44.37, B 41.88/43.86, A2 44.20/45.68. Trace
16.68/18.16, 15.40/16.91, 16.65/17.98. Atmosphere 12.85/13.64, 13.21/14.22,
13.80/14.61. B median Trace ~7.6% below the mean of A and A2; not a stable
whole-frame GPU win, not image parity or release eligibility. An earlier control
without Earth day/night maps is not paired evidence. Source manifest audit on
dry Rocket: seven of ten lighting-transport leaf modules differ between
`single-point-v3` and `point-pair-v3-v4`; `directCompose` and `specularPrepare`
identical. Isolated Dawn harness: 72 exact active terrain samples across trace
arms only; full browser G-buffer oracle and native gates open. Owned QA tab
closed; no rollout. No promotion.

2026-12-04 Windows DX12 progressive default candidate (source only, no build/GPU
here): ordinary `world-dry` Earth/Rocket default-enables existing progressive
launch when env unset; `AIR_NATIVE_PROGRESSIVE_LAUNCH=0` forces off, `=1` keeps
prior opt-in (`world-dry-fine-relief` included). Policy resolves once from typed
backend + request and is injected into queue/worker/display. Measured Jolt RTX
3060 Ti DX12: Rocket preview/canonical 4.577/10.873 s vs no-preview 10.772 s;
Earth PNG rotated 6.930/13.223 s → preview on 4.460/10.770 s vs off 6.940/13.241
s (`AIR_NATIVE_LAUNCH_TIMING`, PNG captures; not display scanout). Coordinator:
unset vs `=0` on same binary, visual gates, other platforms.

## Goal And Release

2026-12-04 native BMNG WorldDry HDR phase attribution, RTX 3060 Ti,
same installed atlas, sequential Vulkan then DX12, driver caches untouched.
Both passed. Host wall: atlas load 11.045/10.445 ms, graph creation
424.202/52563.865 ms, initial render+readback 3.282/19.127 ms;
publication 0.594/0.581 ms, post-publish render+readback 1.985/4.382 ms.
DX12 pipeline wall: directPrepare 21.238 s, atmosphere 12.018 s,
directSolarVisibility 7.800 s, directLighting 7.483 s. The large gap in
this run was graph creation, not BMNG I/O. Warm/cache state uncontrolled;
these are test phase timings, not production cold-start or GPU frame times.

2026-12-04 native real-data geo GPU checks, RTX 3060 Ti, existing test
binary at `7428281d7`. BMNG `native_publication_changes_hdr_primary_center`
passed Vulkan (9.43 s) and DX12 (60.10 s) with `AIR_NATIVE_BMNG_DATA_ROOT`
set to existing `D:/AirWorldData`. Times are end-to-end test wall duration,
not compile times or FPS. Fine ETOPO radial + tilted GPU test passed both
backends with `AIR_QA_FINE_WINDOW`: max radial trace error 0.0396 m;
max tilted 0.861 m Vulkan, 0.843 m DX12, expected miss also matched.
Ordinary world CPU suite 58 pass and all seven ignored real-data cases
pass, including tiled ETOPO adjacent-window load. No rebuild or new data
for these runs; no whole-scene/Metal/Android GPU acceptance.

2026-12-04 Windows native direct CPU checks at `7428281d7`: offline locked
`cargo check --manifest-path native/Cargo.toml --bin gl-native` passed;
existing target on D, no downloads. `FineReliefWindow::load` is gated by
`native-jolt`; the shared fixture test now reads the same two files and
calls the same validating `decode`, with no runtime code change.
Run the native lib test binary with `indexed_bmng_imagery --ignored`:
set `AIR_INDEXED_BMNG_QA_FIXTURE` to the 11-file z7 fixture and
`AIR_INDEXED_BMNG_Z6_FIXTURE`, `AIR_INDEXED_BMNG_DATELINE_FIXTURE` and
`AIR_NATIVE_BMNG_DATA_ROOT` to the staged BMNG pyramid (`D:/AirWorldData`).
All four real-data tests passed; the ordinary filter also passed 31.
`world::fine_relief::tests --ignored` with `AIR_QA_FINE_WINDOW` at the
staged ETOPO 71/12 window passed both tests, 400 blocks/32400 samples,
minimum 1.1302 m envelope headroom. No GPU/runtime parity implied.

2026-12-04 dry mono Rocket default candidate `475000de5`: local source HTTPS,
normal Rocket entry with only `scene=rocket&framePerf=1&gpuPassPerf=1`.
Observed opaque-pending pipeline in checklist, then canonical atmosphere
with no observed full Glass prepare/dispatch at pad. Stationary single-point
GPU median/p95 18.48/19.68 ms (120, reflections still preparing), no console
errors; not full load or FPS comparison. Owned tab closed. Public main at
`e17984752` still excludes Rocket from default lazy policy by source; select
the policy/docs/test delta only, not the experimental QA branch history.

2026-12-04 same-owner Rocket Glass QA (`187142084`), Chrome RTX 3060 Ti:
pad observer delivered 736 negatives, 0 positive/unknown, Glass unrequested.
Apply camera coordinates 0/0/200000 m (no scene reload): sample 737 positive,
`primary-view-demand` requested Glass. Same crop showed opaque gray shell
while compiling and blue sky through the shell after publication. `ready`
true, `fallbackRequired` false, Glass GPU pass 23.66/24.25 ms median/p95,
120 samples and no console errors. Positive transition was on single-point
v3 while pair preparation remained in progress; pair pad/no Glass was a
separate run below. Does not shorten compile when glass is first seen.
Owned QA tab closed, user tabs untouched, no default change or deploy.

2026-12-04 Rocket pad deferred Glass QA (`151833a07`): local Chrome,
RTX 3060 Ti, `scene=rocket&framePerf=1&gpuPassPerf=1&lazyPrimaryTransmission=1`
with relief compile fairness QA. Schema4 pair reached ready at 1097x570
with specular active and no full Glass stage in the checklist. The opaque
pending pipeline compiled in 4 ms in the pair. GPU median/p95 42.24/44.04 ms
over 120 samples; zero console errors. Pair Trace waited 7.401 s and took
8.582 s. Different cache/session from eager; not a controlled startup or FPS
comparison. Pad negative-path witness only; same-owner positive ring demand
must be checked before promotion. Owned QA tab closed, defaults unchanged.

2026-12-04 dry Rocket direct line split, schema4 compile-only: Dawn D3D12,
RTX 3060 Ti driver 32.0.16.2114, sequential fresh processes, cache uncleared.
Pipeline creation A 104.529 s; B base 20.064 s + line 82.239 s = 102.302 s.
No validation errors; no dispatch or image. A/B one sample per arm is not
cache-controlled; the 2.227 s (~2.1%) sum difference is not a robust win.
Do not promote this split: it leaves a >82 s leaf and adds another pass.
Reports under `D:/AirBmngSeamQA/rocket-direct-schema4-{A,B}-g2/`.
Isolated harness needs writable transport group 2; v2 supplied it but
merged per-stage limit counts with max instead of sum, not integrated.

2026-12-04 automatic Rocket aerial QA (`e180e1fea`): loopback Rocket,
RTX 3060 Ti Chrome, 1097x570 render. On single-point v3 canonical atmosphere
was the only observed atmosphere dispatch while the pair compiled. After
pair v4 ready and pitching toward terrain, Produce/Resolve appeared without
manual selection (35.72 ms GPU frame median, not a matched timing comparison).
Then sky-only recovered canonical (2.36 ms atmosphere median); terrain
returned to Produce/Resolve (2.82/5.05 ms), no console errors. This verifies
browser auto admission and current-view fallback, not bank rollback on GPU,
mobile/native, or release eligibility. QA tab closed. No default change.

2026-12-04 Rocket manual field after liftoff: at simulation t=5.00 s,
Rocket HUD altitude 542.19 m, 71.19 m/s, engine on, 80 smoke particles,
follow view, paused on one simulation pose, schema 4 and 1097x570 render.
Field then canonical, 120 samples each: GPU median/p95 41.06/45.15 then
45.42/46.73 ms. No console errors; cropped body and plume visually similar.
Not HDR proof or full smoke trail/continuous flight acceptance. QA tab closed
after the test; no user tab touched. Next candidate is pair-only automatic
preparation and current-view admission; the first lifecycle patch was rejected
because a veto returned `false` but still set the owner's active state.

2026-12-04 Rocket atmosphere A/B/A, QA commit `5115184e2`:
local Chrome RTX 3060 Ti, stationary pad camera, clear dry pair schema 4,
1097x570 render / 2195x1140 display, three 120-frame windows. GPU frame
median/p95 ms: 51.90/53.15 -> 44.76/46.47 -> 51.87/53.35.
Scene submission intervals: 49.90/72.11 -> 47.40/59.62 -> 50.05/70.30 ms.
Canonical atmosphere medians 16.19 and 16.12 ms; the field used Produce
2.56 and Resolve 6.75 ms (separate pass medians). Trace stayed around 16 ms.
Console errors: none. Single-point smoke check showed no clear improvement.
Field reset to OFF. This proves a local 13.8% median GPU improvement at
one pose, not presented FPS or default eligibility across movement, horizon,
clouds, or native. Same-frame HDR comparison requires `aerialCompare=1`
at boot; do not reload this warm session casually. No promotion or deploy.

2026-12-04 same warmed Rocket run: repeated stationary field/canonical GPU
medians 44.50/51.71 ms. Stabilized horizon crops had no obvious new seam
on this pose (qualitative, not same-frame HDR). With manual field request
held ON, pitching into sky dispatched only canonical Atmosphere (8.72 ms
median); pitching back to terrain restored Produce/Resolve (3.80/6.36 ms,
120 samples each), no console errors. Different camera poses are not a
timing A/B. Manual request turned OFF and rocket input restored; no flight,
cloud, weather, or native acceptance from this test.

2026-12-04 Rocket same-frame aerial HDR: fixed the canonical aerial builder
to recognize the exact runtime provider (not just legacy raw source), still
rejecting mutations. Browser serial 8483, ready pair, 1097x570 dry clear,
camera altitude 406.389 m: provisional stored-HDR gate PASS, 625,290 pixels,
0 failed components, max absolute 0.00146484, max relative 0.7353% (1%
relative policy). No GPU errors. This was an explicit comparison, not
automatic cost admission: coverage telemetry 0 is initial/unrequested
while field presentation is disabled. Next measure the existing manual
loopback field enable/disable, with estimated coverage and matched windows;
preserve canonical on fallback, keep Rocket defaults unchanged. Horizon,
movement, timing and native gates remain open. Owned QA tab closed.

2026-12-04 schema4 opaque actor-core field elision, lab only: skips parent
and camera sampling at exact actor weight 1 and actor mask 0. Synthetic
resolved medians 11.174 -> 9.863 ms (two measured samples/arm after
warmup); real capture 35710, 24 alternating pairs with two warmups:
3.539 -> 3.441 ms arm medians but paired median delta +0.131 ms
(12 slower, 10 faster). Real trace steps identical (10,874), RGB exact
in both fixtures. Real timing does not demonstrate a speedup; keep it
experimental, no browser/production promotion. Report:
`D:/AirBmngSeamQA/rocket-atmosphere-elision-35710-24rep/report.json`.

2026-12-04 captured adaptive timing follow-up: 24 alternating pairs with
two warmups discarded per arm and correct even-sample median. Baseline
2.818 ms, adaptive 3.703 ms; paired median delta +0.131 ms (12 slower,
7 faster, 3 ties). Both 10,874 steps, zero retries, zero RGB drift.
Off-control medians identical 0.721 ms. Results are noisy but still
show no capture-side speed benefit; do not promote adaptive policy.
Raw timings: `D:/AirBmngSeamQA/rocket-atmosphere-adaptive-35710-24rep/report.json`.

2026-12-04 Dawn adaptive overrelax lab-only, bounded cooldown after
consecutive rejects. Retry-heavy synthetic pose: 30,880 -> 22,197 steps,
15,440 -> 6,757 retries, 13.238 -> 9.372 ms median (four samples/arm).
Captured Rocket 35710 pose: exact 10,874 steps and zero retries in both
arms, 3.736 -> 4.194 ms (four samples/arm). Active RGB exact in both
fixtures. The captured timing increase is not cleared by the step/HDR
gate; do not promote as a runtime win. Next separate no-retry control
overhead from sample variance before any full-frame QA. Reports:
`D:/AirBmngSeamQA/rocket-atmosphere-adaptive-synthetic-20261204/report.json`
and `D:/AirBmngSeamQA/rocket-atmosphere-adaptive-35710/report.json`.

2026-12-04 Dawn replay of real Rocket primary sample 35710: 16x8
cell centers from the 1097x570 ready pair view; 96 hits (131.34..829.69 m)
and 32 misses, exact captured camera/atmosphere words. Same pair baseline
vs overrelax=1.0: 1152 queries each; 10,874 -> 14,786 rate-limited steps
with zero retries in either arm. Active RGB matched in this replay.
One uninstrumented timing per arm, 1.966 -> 4.063 ms, is directional
only. This agrees with the full-frame regression and contradicts the
retry-heavy synthetic pose; successful overrelax matters on the captured
rays. Neither mixed policy nor browser HDR acceptance is established.
Replay substitutes material/lighting inputs and omits explicit terrain, so
do not call it exact frame replay. Report:
`D:/AirBmngSeamQA/rocket-atmosphere-replay-35710-e/report.json`.

2026-12-04 full Rocket safe-step rejected: same-tab A/B/A without reload,
active pair schema 4, stationary 1097x570 Ray/free, 120 samples each.
Atmosphere medians 51.31 / 69.44 / 51.12 ms (canonical / safe / canonical);
GPU frame 97.12 / 115.15 / 96.80 ms; unrelated Trace 17.79 / 17.79 /
18.02 ms. RAF counters remained monotonic, no console errors; no full-frame
HDR comparison. The tiny Dawn fixture's improvement does not generalize
to this viewport. Local runtime patch reversed and owned tab closed.
Do not promote uniform overrelax=1.0 or repeat this unchanged. Need
representative frame/ray distribution before proposing adaptive retry
policy; do not make platform default depend on the tiny reference proxy.

2026-12-04 same-pair Dawn safe-step ablation: exact assembled Atmosphere
with only `GLOBAL_RELIEF_OVERRELAX` changed 1.5 -> 1.0, same real GLO-30
packet and alternating dispatch order. Resolved-on median 12.780 -> 6.947
ms (four samples/arm), steps 30,880 -> 15,440, retries 15,440 -> 0;
864 queries on both, no cap exhaustion. Active HDR half RGB matched
exactly in regular and separate horizon control. Tiny reference fixture,
not full scene, broad nearest-hit equivalence, or native acceptance.
Candidate is lab-only; next gate is a dry Rocket schema4 Atmosphere-only
real viewport comparison, with regular/horizon image controls. Report:
`D:/AirBmngSeamQA/rocket-atmosphere-ab-safe-step-20261204/report.json`.

2026-12-04 Dawn limiter readback, same real paired Rocket terrain and
small 72-resolved-pixel control. Both arms issued 864 queries. Pair:
30,880 rate-limited iterations, zero distance-cap-limited, 15,440
overrelax rejection events. Single: 6,436 rate-limited, 570
distance-cap-limited, 3,332 rejections. Partitions exactly match the
separate count run. Uninstrumented dispatch medians 10.879/4.129 ms
(pair/single, four samples); readback half words matched in this fixture.
No loop-cap exhaustion in paired trace-count run. For these rays, removing
the point-support distance cap would not address the extra work. Next
ablate repeated overrelax retries in lab-only pair Atmosphere, preserving
safe step and nearest occluder; require horizon/HDR controls and timed
uninstrumented comparisons before any runtime promotion. Report:
`D:/AirBmngSeamQA/rocket-atmosphere-ab-limiter-20261204/report.json`.

2026-12-04 isolated Dawn D3D12 Rocket Atmosphere dispatch (`a7cdb52f7`):
verified GLO-30 2879/2880 and ETOPO fine parent, 24x6 dispatch with 72
resolved pixels, shared device/targets and alternating arm order. Four
timestamp samples per arm/control: resolved-on pair 11.010 ms vs single
4.129 ms; resolved-off 1.835 vs 0.590; miss-on 0.721 vs 0.590; miss-off
0.655 vs 0.655. Resolved atmosphere-on/off changed output; miss control
did not; active resolved pair/single HDR half words agreed. Neither arm
uses the browser's v3 fusion/support-step switches. This is one synthetic
G-buffer pose over real relief, not browser FPS, a representative ray
distribution, isolated per-branch cost, or full-image parity. Retained
report: `D:/AirBmngSeamQA/rocket-atmosphere-ab-20261204-v7/report.json`.
Next use this bounded runner for an independent ray-step/query ablation;
keep counters out of timed shaders and retain exact baseline output.

2026-12-04 exact camera-only moat guard rejected for runtime promotion.
Loopback Rocket QA at 1097x570 Ray/free, 120 samples, ready pair schema 4:
GPU 394.17 ms median / 411.05 p95, Atmosphere 250.71 / 265.23, Trace
16.42 / 18.09, scene interval 403.25 ms median. No console errors.
Prior separate same-settings fairness-only run: GPU 76.61 ms, Atmosphere
40.30, Trace 17.24. This was not an interleaved or load-controlled A/B;
even the candidate run's warming single bank varied. No evidence of
benefit; do not ship or repeat this candidate unchanged. QA runtime patch
reversed and owned tab closed. The standalone semantics/Naga test at
`1cd8b98c0` is not a performance result.

2026-12-04 Rocket research-only scheduler validation on RTX 3060 Ti:
loopback `framePerf=1&gpuPassPerf=1&rocketReliefCompileFairnessQA=1`,
1097x570 Ray/free, scale 2, stationary real Copernicus GLO-30 pad. Pair
Trace waited 28.008 s (prior separate run 338.369 s) and compiled in
9.293 s (prior 10.005 s); it ran between single-bank glassPrepare and
glassExpand. Pair Direct Prepare waited 5.870 s; pair Direct Lighting
waited 79.270 s and compiled in 120.099 s. Both banks reached ready without
console errors. This verifies earlier admission, not a cache-controlled
comparison of time-to-ready or a default policy change.

Same-session median GPU frame rose from 29.03 ms (reflected single during
pair compilation, p95 30.22) to 76.61 ms (ready pair schema 4, p95 77.94).
Scene interval 77.25 ms and CPU 1.80 ms median on ready pair (120 samples).
Atmosphere 9.04 -> 40.30 ms and Trace 6.42 -> 17.24 ms dominate the
increase; Direct 6.29 -> 9.18, Glass 3.34 -> 5.44, Specular 2.23 -> 2.75 ms.
Owned QA tab closed. Prioritize a fidelity-preserving Atmosphere/Trace
optimization on authentic pair data; do not promote scheduler QA as an
FPS fix. Worker `pair-trace-steps-b2856c59` timed out; its unintegrated
fixture passed 3/5 checks and failed byte-equivalence checks. No GPU
diagnostic dispatch or production change from that fixture.

2026-12-04 same-session Rocket GLO-30 control, 1097x570 Ray/free, scale 2:
publication changed active `single-point-v3` schema 3 to `point-pair-v3-v4`
schema 4, reflections ready, without leaving the pad. Settled pair GPU
medians 64.03 and 64.62 ms (p95 65.60/65.87), versus 28.44 ms for reflected
single; CPU median 1.90 ms and scene submission interval 66.75/80.51 ms.
Last 120 pair samples: Atmosphere 28.18, Trace 17.17, Direct 9.50, Glass 5.51,
Specular 2.36 ms median. Pair Specular Lighting took 134.373 s, Solar Lighting
77.131 s; no console errors. This reproduces a GPU regression (~2.27x cost),
not the reported 3 FPS. Earlier queue admission cannot fix it. QA tab closed.
The point host contains adjacent `terrain/16/2879/1072` and `2880/1072`
verified 513x513 grids straddling longitude zero. Their origins differ by
225 columns, and all 147,744 samples in the 288-column overlap are bitwise
equal. The distinct extents are not duplicates. A single rectangular 738x513
storage candidate can preserve their samples, but pair moat, edge blending,
normal/first-hit and actor collision semantics must be checked separately.
Naive union as a single point field was rejected. CPU oracle with verified
GLO-30 and the existing ETOPO fine parent found 16 sampled heights outside
0.0001 m tolerance (including a 0.5431 m moat witness); selected rays matched
within 0.05 m, which does not establish surface equivalence. A separate flat
340 m parent control diverged by 1.6131 m at the actor boundary. Preserve the
original two weights and actor moat even if storage is deduplicated.

2026-12-04 local Rocket with verified Copernicus GLO-30 `terrain/16/2880/1072`
on the same source revision, stationary 1097x570 Ray/free, scale 2. HUD
confirmed GLO-30 active, `single-point-v3`, with `point-pair-v3-v4` queued.
Browser pipeline checklist: Direct Prepare 15.960 s, Atmosphere 14.328 s,
Direct Lighting 79.088 s, Direct Solar Visibility 10.038 s. After preview,
120-frame GPU median/p95 22.68/23.54 ms, CPU 2.10/3.92 ms, Direct 6.88/7.27
ms, Atmosphere 7.86/8.39 ms. Reflections and the pair bank were not yet
ready. Same-revision regional-only pre-reflection GPU median was 16.78 ms;
this comparison is not a cache-controlled launch or displayed FPS result.
The pair Trace eventually recorded 338.369 s queued and 10.005 s compiling.
The active reflection chain recorded Glass Lighting 87.495 s, Glass Solar
Lighting 50.511 s, Specular Lighting 89.003 s and Specular Solar Lighting
55.689 s. Once reflections were ready, the active single-point GPU frame was
28.44/29.95 ms median/p95 (120 frames); Glass 3.47/4.00 and Specular 2.03/2.76
ms in an adjacent ready window. Pair compilation had begun but was not yet
published; no console errors. The scheduling experiment
was integrated QA-only at `e100e5ddc` after adding live lease and target-bank
validation at slot selection; 28 host tests passed. It remains off by default
and has no live improvement claim. The original control continued with pair
Direct Prepare 25.015 s, Direct Lighting 126.082 s, Atmosphere 26.689 s,
Glass Prepare 42.087 s, Glass Lighting 142.582 s and Glass Solar Lighting
83.227 s. Pair Specular Lighting was still compiling at 111.5 s; active bank
was single-point. Earlier admission can reduce queue delay, not these driver
compile durations or the requirement to prepare the loaded reflection graph.

2026-12-04 ordinary Rocket Chrome, local source `49224d2d1` plus docs,
Ray/free 1097x570 at scale 2, stationary pad, `regional-v1`, point host
unavailable. Same session, 120 samples before reflections: GPU 16.78/17.50
ms median/p95. After `reflections=ready/idle/idle`: GPU 23.33/24.38 ms,
Glass 1.97/2.69, Specular 4.19/4.79, Direct 8.09/8.85, Atmosphere
4.78/5.31 ms; CPU 2.00/8.22 and scene submission interval 29.85/40.53 ms.
No console errors. This verifies reflected execution and its GPU cost, not
displayed FPS, point-relief behavior or the user's 3 FPS reproduction.

2026-12-04 Rocket `49224d2d1` Chrome, stationary pad, Ray/free 1097x570,
`regional-v1`, focused HUD, reflections still compiling: matched 120-frame
windows on the same HTTPS source revision. Control vs
`regionalAtmosphereDirectionalQA=1`: GPU 17.14/17.70 vs 22.35/23.07 ms
median/p95; Atmosphere 5.05/5.64 vs 9.93/10.69 ms; Direct 7.93/8.65 vs
8.13/8.85 ms. The candidate regresses the target pass and whole GPU frame;
keep off. Do not use the older `98dbbbb66` baseline to claim a speedup.
Browser scheduling, final reflected performance, and HDR parity remain open.

2026-12-04 local Chrome Rocket pad (`98dbbbb66`, source HTTPS, scale 2,
1097x570 Ray/free, no launch): later 120-sample window after preview,
GPU median/p95 25.56/27.00 ms, CPU 2.10/3.80 ms, scene submission interval
24.45/33.81 ms. Atmosphere 11.96/13.31 ms and Direct 8.72/9.63 ms, both
120 samples. Regional DEM and Jolt active, ETOPO and BMNG ready; point-relief
host unavailable and reflections still at `glassPrepare`. This attributes
the measured GPU cost, not the user's 3 FPS, final reflected frame cost,
or actual display presents. No-engine Chrome control on the same origin:
25.013 s, 523 callbacks, RAF median/p95 8.40/1008.30 ms (last 120),
independent timer lateness 5.60/14.14 ms. DOM reports visible/focused, not
proof of native foreground. QA tabs closed; user tabs untouched.

Same local source/scene/size with `cooperativeAtmosphere=1`: after preview,
120 samples gave GPU 43.65/44.76 ms median/p95, CPU 1.90/3.00 ms, Atmosphere
38.11/39.39 ms, Direct 0.85/1.31 ms. Reference GPU was 25.56/27.00 ms.
Direct and Atmosphere cannot be compared in isolation because this variant
moves sky work between them. Focus differed and reflections were compiling;
do not infer exact foreground FPS or image parity. No promotion: the tested
configuration showed no whole-frame GPU win. QA tab closed.

Do not treat the regional directional-rate candidate (`aec06c07c`) as a new
performance fix. The shared WGSL changes Atmosphere and Trace while preserving
bindings, and both modules pass Naga. Existing native fine-relief A/B recovered
oblique horizon hits, but Direct only moved from 4.08–4.27 to 3.84–4.01 ms in
the measured view; it did not measure browser Rocket Atmosphere. The separate
native local-slope tail (`c3a143da6`) does not exist in the browser regional
packet. Keep both out of browser defaults without matched GPU/HDR evidence.

Native DX12 warmup QA (`d0872e1d7`, RTX 3060 Ti): after Orbit's
`world-dry-relief` base compilation started, Escape returned to the menu.
The checklist retained timings through `directSolarLighting` and showed
`[-]` for `directCompose`, atmosphere and output. The cancelled profile
did not publish base or reflections. Selecting another scene in the same
process started `world-dry` and reached `Shared Pro base ready`, then began
optional specular compilation. The dedicated QA window was closed without
touching the user's Orbit instance. This verifies base cancellation and
cross-profile recovery, not same-profile retry, driver-call interruption,
optional-pass cancellation, cold-cache timing, or FPS.

Full goal ACTIVE/incomplete: [platform-parity-goal.md](platform-parity-goal.md).
Reported browser Rocket/Earth3FPS remains OPEN. Do not substitute frozenGPU
measurements or early preview for ordinary performance/platform acceptance.

Live public Rocket browser sample (2026-11-19, `bec1e4cca`, RTX 3060 Ti
host, Ray, scale 2, internal 788x559, stationary on pad): boot passed 33%;
Trace 9.079 s, Direct Prepare 23.050 s, Atmosphere 22.269 s. Canonical
rendering was still waiting on Direct Lighting after 121 preview frames;
the requested point-pair relief bank remained queued behind active work.
Last 120 preview samples: CPU median 3.60 ms, GPU median 11.67 ms, RAF
median 1004.90 ms. This is a browser scheduling/preview observation, not
steady GPU saturation, clean-driver-cache timing, or a 3 FPS reproduction.
Direct Lighting eventually finished in 135.363 s. Canonical rendering
published before optional reflections; Glass Prepare took 48.486 s and
Glass Expand 10.145 s. At frame 215, the rolling 120-frame GPU window
(mixed preview/canonical, reflections pending) was 20.05 ms median and
31.03 ms p95; RAF remained 1004.25 ms median and the tab lacked focus.
Glass Lighting later finished in 141.592 s; Glass Solar Lighting was next.
At frame 246 the rolling GPU window was 24.54 ms median / 33.90 ms p95,
with reflections still pending. Rocket opts into line lighting and retains
orbital geometry; do not benchmark a no-lines or no-ring substitute as the
ordinary Rocket build.

Public HTTPS serves `bd2910c0c551fedcc71b6023145b97fec2d78cbb`. The release verifier
checked both entrypoints, seven bundles and four UI assets; `/docs/` served the
active pipeline diagnostic documentation. This does not establish LAN revision
or browser FPS.
The test-only main follow-up `6ad4c48a9` restored renderer admission fixtures
without redeploying. Experimental native Forest GPU refit remains isolated at
`de9024a1a` and off by default; see that branch's
`docs/native-forest-main-port-smoke.md` for Vulkan evidence and open gates.

Earlier Rocket release `e0dab0cefe1661d4f7b7382e7f2c0a26b7cbeccc`:
Deploy42960289764 SUCCESS, build-push130324943078/deploy130326066278 success.
Independent trusted HTTPS revision/bundle checks passed;13verified files mirrored.
No duplicate deployment/Telegram/network test needed. Exact implementation,
checks/receipts/limits: [rocket-preview-release-2026-11-11.md](rocket-preview-release-2026-11-11.md).

Only ordinary Rocket's existing progressive-core route enabled; specialized
adaptive source admission, QA/optout and other scene defaults unchanged.
Pair-bank-from-start preference was REJECTED: canonical actor image exact,
but12.845vs6.619ms median fails performance gate. Selected policy addition
reverted, caller removed. Do not restore it from preview-only evidence.
Full3630total/3573pass/57skip/0fail; cleanbuild154.6sPASS.
Actual specializedRocket preview owner25680 terminal0, first7.077sfromRHIcreate,
real mesh omission6808pixels; not browser end-to-end/FPS/cold-cache acceptance.
Heavy individual pipelines and ordinary bank-upgrade preparation remain slow.

## Continue Safely

Inspect current worker and build handles before starting another job; this page
is not liveness evidence. BrowserUse was unavailable; do not bypass
the earlier ComputerUse URL-policy stop or close/reload usertabs. Keep HTTPS4173
and existing trust. Read canonical skills/feature-map, then actual current code.
Research root codex/packed-light-shadow-release has many UNSELECTED experiments;
do not merge/copy whole RHI/optics/native. QA source/evidence is linked to an
immutable research commit from the release guide. Prior chronological handoff:
[historical snapshot](agent-status-selected-history-2026-11-11.md), not current
job evidence. Preserve every broad goal gate; next work must address real heavy
compilation/steady performance, not re-enable the rejected bootstrap.
