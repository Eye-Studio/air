---
name: air-render-validation
description: "Verify Air graphics changes with shader/pipeline checks, existing-browser visual regression tests, console/GPU errors, and reproducible CPU/GPU performance measurements. Use before declaring a rendering bug fixed."
---

# Air Render Validation

Complete foreground RELEASE: docs/native-foreground-frame-timing-2026-10-16.md.
Ready1720x720 Orbit17FPS/P0/100%GPU; CPUprep4.54ms, acquirewait50.12ms is
backpressure evidence, not GPU execution time. Debug9FPS/86ms prep and partial
base120FPS cannot establish release/100Hz acceptance.

All-tile glass attribution: docs/glass-all-tile-profile-2026-10-16.md. The
4096-query opt-in sums stage labels per frame before distributions and rejects
overflow. Actual Expand15.60ms across15tiles, not first-tile extrapolation.
Separate-pass overhead is included; never call this normal gameplay FPS.

Native Orbit GPU scope: docs/native-orbit-gpu-profile-2026-10-16.md. Hidden
smoke `passed` does not mean performance accepted: GPU72.47ms at640x360 fails.
Final atmosphere interval excludes atmospheric work inside glass. First-tile
stage probes are partial owner measurements, not whole-frame stage totals;
matching PNGs do not imply matching HDR (55scene/62post half words differed).

Public4b53 and bind candidate: docs/transport-bind-state-2026-10-15.md. Trusted
HTTPS + ordinary full-ready console/image/Menu verified.1Hz RAF with visible/
focused DOM and RTX P5 clocks is not comparable foreground FPS; do not silently
change saved settings or bypass Computer Use's active-URL safety check.

Line D3D failure/profiler: `docs/line-gpu-and-pass-capacity-2026-10-14.md`.
Naga line success did NOT predict collector E_OUTOFMEMORY on actual3060Ti.
Do not replace real local shadows with stubs to pass. b57 all145mandatory
finished/errors[] but warm152-155ms GPU budget FAIL; normal Menu exit passed.
Capacity1536/2047 actualGPU counters now pass with bounded ring (4096 queries);
these empty scopes are not FPS. No compiler queue is live after that exit.

Private state/line source: `docs/stage-private-state-and-line-queries-2026-10-14.md`.
Historical hashes use explicit private-pruning opt-out; new default has an
independent projection/body-preservation oracle. CPU Naga34/34 line/scope PASS
is NOT dynamic-host/GPU/reuse or FPS acceptance. Actual b57 headlamp0.4s first
prepare is stage evidence only; full queue remains live and newer disk is not
the loaded source. Use actual current queue/logs before declaring completion.

Headlamp Pro admission: `docs/headlamp-pro-admission-2026-10-14.md`. Require
actual production off/on/off scheduling and malformed family/binding rejection;
controlled geometry bindings may differ but production static contract may not.
Full1947 tests pass; b57 real game queue live. Previous d415 finished133mandatory
at154.08ms GPU/1690x1160: budget FAIL, partial96/1092 scopes are not owner totals.
Normal Menu exit passed; no public/native/M4/full-speed acceptance.

Pro activity: `docs/glass-activity-pro-admission-2026-10-14.md`. A guard token
inside if(false) is not a reachable entry guard; marker clear needs effective
final else. Tests cover these mutations and late disposed factory. Actual game
queue is live; no full FPS/image acceptance yet. Do not reload to pick up a
source-only certificate refinement while its physical shaders are compiling.

Actual activity dispatcher GPU: `docs/glass-activity-scheduler-gpu-2026-10-14.md`.
Preserve live scratch to witness missing inactive clears; append-only canaries
do not cover clipped logical capacity. Count padded root invocations before
capacity rejection: geometry-call counts alone hide redundant launches. Current
8positive/7numericnegative controlled GPU PASS is not whole-game FPS/optics.

Glass activity host: `docs/glass-tile-activity-host-2026-10-14.md`. Six-tile
mock sequencing is NOT current-marker GPU/real-compose/image proof. Require
complete intermediate descriptor coverage, matching batch dimensions and
explicit rejection of density capture; preserve inactive prepare+compose.

Glass activity: `docs/glass-tile-activity-gpu-2026-10-14.md`. Actual indirect
consumer counts11positive/3numericnegative PASS; batch dimensions, clipping,
NaN, poisoned tails and disposal included. Controlled markers are NOT actual
prepare/compose image parity or an FPS win. Host admission remains open.

Headlamp actual host: `docs/headlamp-host-gpu-2026-10-14.md`. Require physical
dispatch counts1/5/14, off/on/off, actual buffer readback/tails and disposal;
output equality alone can hide redundant off/pruned work. Ten positives/nine
numerical negatives PASS with controlled geometry, not Pro/game/native/FPS.
Full0db game now finished:261.23ms GPU/3.8FPS, glass154.99ms; budget FAIL.
Old compiling-queue paragraphs below are superseded; normal Menu exit passed.

Surface-media proof: `docs/surface-media-specialization-2026-10-14.md`. Require
active cloud jobs, not only a cloud-enabled uniform. Compare actual original
graph scratch/defined records/pixels, exclude padding, retain independent
admission/threshold/outside-write oracles and negative producer omission.
Current real game queue is live; preview107FPS is NOT full-quality acceptance.

Reflection execution proof: `docs/reflection-execution-graph-2026-10-14.md`.
Real dispatcher69GPU checks pass with controlled enabled kernels/actual glass
bypass. Do not infer real reflection equations, cached transport lifetime,
retained stereo eye, UI toggles or FPS from that seeded routing fixture. Missing
final producer rejects180 fields; inspect GPU errors before comparing readback.

Owner telemetry contract: `docs/professional-engine-review-2026-10-14.md`.
`gpuPassComplete=false` is not a full owner total even without capacity overflow:
caller-owned queries and invalid timestamps also leave coverage gaps. Partial
samples live in `gpuPartialPasses`, never mixed into `gpuPasses`. Owner rings reset
on active-label/completeness changes. Partial estimates are latest-frame only,
not averages of potentially different omitted subsets. Full-frame bookends remain independent; fresh
runtime acceptance is still required after the source-only diagnostic patch.

Current compact full-frame result and headlamp numerical oracle:
docs/headlamp-entry-gpu-and-compact-frame-2026-10-14.md. e06 full275.55ms fails
budget/no speedup; queue finished, normal Menu exit. Whole records, independent
seed/count/cache oracle and actual job tails required. Missing reset was an
insensitive control with complete collectors: never present it as rejected.

Compact owner timing: docs/direct-headlamp-shared-candidate-2026-10-14.md.
Four compact compute scopes need the owner label; old LIVE e06 uses generic
labels and the 96-scope pass cap can truncate owners. Whole-encoder timestamps
remain valid; partial per-owner totals cannot certify a complete feature cost.

Active-query GPU proof: `docs/active-query-compaction-2026-10-14.md`. Inspect
validation scopes before numerical comparisons: invalid encoders can produce
identical unchanged buffers. Keep writable list and indirect arguments separate;
require independent numeric/list/tail oracles, reset/scan negatives and overflow.
Controlled root success is not full geometry, host admission or FPS acceptance.

Real stack proof: docs/body-stack-real-dem-2026-10-14.md. Actual ETOPO sampler/
global traversal37 mixed rays + poisoned multi-query invocations match bitwise;
broken reset rejects70words. Keep f64root/status oracle and untouched tail.
Input builder ABI24floats must be tested, not guessed. Global sampler proof is
not resident/composite/fullbody/scene/Metal/FPS acceptance. LIVE7fc queue preserved.

Inactive-hit proof: docs/inactive-body-hit-bypass-2026-10-14.md. A consumer-mask
negative initially passed falsely because every consumed request was active.
Use an outside-shell witness with BOTH camera position and packed altitude
consistent, poisoned job hits and active/off/active reuse. Current controlled
glass grid/linear13checks eachPASS; no all-owner scene/FPS/native claim.

Density/refactor acceptance: docs/body-query-density-2026-10-14.md. Smaller
closures can regress full-frame cost via tile/dispatch multiplicity. GPU counts
from controlled scenes are not game density; exclude the sampled frame from FPS.
CPU Naga accepted a nonuniform-barrier mutation: require actual GPU negative,
not a claimed guarantee from CPUvalidation. Shader keywords need actual parsing.

Glass sky proof: docs/glass-shared-sky-2026-10-14.md. Require nontrivial matched
atmosphere on/off work counts, independent protected seeds and missing-capture
rejection.168cache+80protected fields/output bounds are NOT full5520B record or
actual scratch-tail coverage. Controlled radius-zero is not physical pruning.

Query order: docs/body-linear-query-2026-10-14.md. Test real linear entry with
forced X/Y flattening, capacity tails and unchanged body-count/cache oracle.
Preserve record layout and geometry. Default-off source/controlled GPU success
is not full-scene performance; grouped owner timing excludes selected tile stages.
Pair actual shader guards with host-generated dimensions, including actual lane
counts, mid-pixel capacity clipping and max-u32 samples. Shared pipeline caches
need concurrent-pending, one-owner-abort and cached-failure tests, not only ready
sequential reuse. CPU index proof does not establish GPU memory performance.

Parent expand oracle: docs/specular-parent-expand-2026-10-14.md. Equal sentinel
outputs are NOT field coverage. Require every captured in-view field non-sentinel
and compare protected fields against an independent seed snapshot. Output bounds
are NOT scratch bounds: poison/read actual scratch on a single clipped tile and
check inactive capacity. Missing-capture/tail-write numerical controls must fail.
Do not claim arbitrary multi-tile history from that single-tail probe.

Reflection bypass proof: docs/reflection-feature-plan-2026-10-13.md. Actual
NVIDIA rgba32float/rgba16float tests cover HDR/packed distance/view bounds.
CPU validator native/tools/validate-wgsl-cpu.rs reads STDIN, not a filename.
Require nonempty entry-point witness and invalid-source rejection; empty input
can exit successfully and must never count as shader compilation evidence.

Bounded stage diagnostics: docs/transport-tile-profiling-2026-10-13.md.
gpuStageTile samples one view-specific tile, preserving other grouped passes.
Use center for dynamic resolution. The first hardcoded60 index caused live
render errors: canvas dimensions do not establish transport tile count. Valid
unavailable indices must leave rendering intact and label missing measurements,
never extrapolate stale preview counters to ready scene performance.
Tile labels are NOT full-owner costs; retain truncation warnings and full-frame
timestamp. Direct absent-body4PASS and inactive-glass3PASS actual GPU oracles
now supersede earlier SKIP evidence in their references; physical/native gates
remain separate.

Direct absent-body: docs/direct-absent-body-2026-10-13.md. Complete three WGSL
modules pass CPU Naga; poisoned reuse/threshold oracle is not GPU execution.
9078c88777 candidate is not live e3949c730d; don't attribute current44ms direct
cost to the new guard. Do not generalize visibility shortcuts past range errors.

Inactive glass: docs/inactive-orbital-glass-2026-10-13.md. Eleven manifest
variants pass host transition tests; real prepare/compose RGBA and performance
gates remain separate. Same-tab candidate e3949c730d is live after prior compile
drained. Preview timing is not complete-scene acceptance.
Actual-entry inactive compose fixture covers real packing, active/inactive
poisoned reuse and two numeric negatives; Naga CPU validation is not execution.
Storage f32 oracle does not certify RGBA16F conversion or physical glass.
Live absent-glass cost dropped108ms->2.42ms, but frame49.41ms and pending
reflection owners still fail full performance acceptance; don't promote a
single-owner improvement to a10ms complete-frame or active-glass claim.

Checklist: docs/shader-checklist-and-cache-2026-10-13.md. Mock-clock ready/error
duration freeze, actual UI helper text/event/scroll-offset tests are not physical
scrolling acceptance. Keep busy browser revision separate from newly built UI.
Live offset restoration alone failed: End658px later reset0 on updates.
Text.data identity follow-up is not yet runtime accepted; don't trust a fake
DOM scroll setter as evidence of persistent browser scrolling.

Indirect disabled bypass: docs/indirect-disabled-bypass-2026-10-13.md. Validate
host forwarding against actual f32 uniform statements; guards must agree with
canonical entries. Compile-contended trace48ms later became2.42ms, so do not
label initial per-pass timing as warmed cost. Keep live/dist provenance separate.

Lane-major candidate: docs/lane-major-body-queries-2026-10-13.md. Fixed-size
harness missed NVIDIA dynamic-guard compilation failure. Revised capacity
guard passes full source/GPU; test truncated dispatch to witness layout errors,
since complete query traversal alone is a permutation. FPS remains unmeasured.

Runtime FAIL: docs/transport-runtime-regression-2026-10-13.md. Chrome QA lab
GPU1155.79ms while compilation ongoing. Closed heavy test tab, no shared kill.
Disabled-effect bypass tested but not runtime accepted; record both render
settings and compile contention, and do not launch over unresolved driver work.
Absent-body8controlled GPU checks include poisoned old jobs and missing-query
dispatch, not a full physical scene. Revised adapter source needs new full
compilation hashes even when common heavy kernel bytes remain unchanged.

Glossy shared host: docs/glossy-shared-body-host-2026-10-13.md.5378 GPU values
include two query counters, four numeric negatives. Vulkan adapter compilation
does not certify browser D3D12. Attribute console entries to their bundle:
old menu AbortError plus idle process measurements allowed intentional new
revision QA in the SAME tab. Preserve live job handle while observing progress.

Specular shared host: docs/specular-shared-body-host-2026-10-13.md.14hostmock
checks plus actual-entry GPU898values/3numeric negatives. Count admitted queries
as well as cache values: collectors can hide stale requests that waste GPU.
Four full Vulkan adapters compile, common heavy root reused by exact hash;
this does not prove browser D3D12, production binding/images/FPS or release.

Indirect shared host: docs/indirect-shared-body-host-2026-10-13.md. Host15 mock
checks include <=8storage layouts, immutable lane/stereo uniforms and lifecycle.
Actual adapter GPU compares original entries+CPU with controlled callbacks;
numeric negatives must fail on values, not parse/CLI errors. Complete-module
hashes cover13graph, NOT production binding/image/FPS/default acceptance.

Body kernel evidence: docs/shared-body-query-kernel-2026-10-13.md. Complete
geometry source compile differs from controlled-callback actual-entry GPU
reuse checks. Neither proves production bindings/images/FPS. Check source
hashes and host admission; isolated factory is not a delivered startup fix.

Indirect host: docs/indirect-host-integration-2026-10-13.md. Compare actual
manifest export SHA256 to compiled modules, then separately validate explicit
host bindings and full execution. QA transportQueryStages=1 admits all new
reflection/indirect graphs; do not reload over shared unresolved Chrome jobs.
Lifecycle extraction tests must supply new QA globals; full1606zeroFAIL,
mock20PASS and controlledGPU3PASS do not imply native/browser/FPS acceptance.

Indirect: docs/indirect-query-stages-2026-10-13.md. Fused guard STOP7GB is not
PASS. Final9full pipelines PASS (8exactv3hashes+v4positivegate remeasure).
GPU4123float/12negative controlled cases distinguish base4entry math from
split4cache-entry checks; body queries/full graph/image/FPS remain OPEN.

Center query: docs/glossy-center-query-2026-10-13.md. Dry145/wet32 kernel
equivalence is not entry ownership proof. Verify temporary declaration scope
and hashes of unchanged15modules; compare diagnostic timings without claiming
a matched cold benchmark or browser fix. Actual entry two-frame semantic-field
ownership/8numeric negatives PASS with controlled callback, not padding/image.

Glossy local: docs/glossy-local-stages-2026-10-13.md. Six actual entries/reuse
5952cacheRGB+576RGB PASS;33numeric negatives are23RGB/10cache-only, don't conflate.
All16 complete pipelines PASS is not wholegraph/image/FPS. Check96tile packed
partial-edge parameters and resized view; center44.5s remains startup issue.

Glossy solar: docs/glossy-solar-stages-2026-10-13.md. Actual-entry4032cacheRGB+
576RGB/twoframes and9numericnegatives PASS with controlled callbacks. Immediately
overwritten solarLighting zero has no standalone negative witness. Remaining
lighting exceeds6GiB; do not report browser fix/FPS from producer success.

Glossy child evidence: docs/glossy-water-child-stages-2026-10-13.md. Actual
generated entry reuse validates5728B scratch/pending markers/depth on one tile
with controlled callbacks. Numeric negatives should reject substantive medium
errors, not just near-tolerance launch rounding. Whole graph acceptance must
include lighting: current complete module exceeded6GiB while six others pass.

Glossy sample/water checks: docs/glossy-sample-water-stages-2026-10-13.md.
Run GPU function equivalence explicitly; dry145/wet32/secondary54/unknown8
cases do NOT execute tiled entries or prove physical optics. Complete pipeline
guard owns only diagnosticPID; use Int64 peak counters above2GiB. Preserve
guard-terminated failures and final source hashes, not just successful sizes.

Specular entry reuse: docs/specular-host-storage-2026-10-13.md. Execute
tests/specular-cache-reuse-gpu.test.mjs explicitly with probe env; default
suite skips hardware execution. Poison storage and verify two-frame RGB plus
omitted-stage/reset/dispatch negatives. Controlled callbacks do not prove
physical scene correctness; empty console does not prove pending compile ended.

Specular local: docs/specular-local-radiance-2026-10-13.md. GPU50 original/
cached leaf comparisons and2numeric negatives PASS are helper controls, not
actual storage reuse. v1 nested line exceeded6GiB; v2 job-based line28s PASS.
Recheck latest source hashes after declaration changes; do not reuse old timing.

Specular solar: docs/specular-solar-boundary-2026-10-13.md. Unsplit producer
exceeded6GiB; split color0.281s/root18-20s PASS is not Chrome or new specular
entryreuse acceptance. Finite media entry1008words/RGB reuse and7numeric
negatives PASS, separate from full physical/image/FPS gates.

Finite media: docs/glass-finite-media-queries-2026-10-13.md. Compare finite
query origins AND original RGBA; an unlimited-length negative must fail.
Source6/helperGPU10 and Vulkan0.074/14.277/22.740s PASS are not new storage
reuse/Chrome/image/FPS acceptance. FlagOFF, submitted Chrome compile pending.

Media cache: docs/glass-path-atmosphere-2026-10-13.md. Check original/cached
RGBA agreement, poison/reuse, exact50 threshold, atmosphereOFF, parent lanes,
RGB-only missing-stage/wrong-depth and full-cache reset negatives. Vulkan
compose/media pipelines PASS but media63s/2.86GB fails practical startup;
concurrent Chrome timings are not matched speedups or warm frame measurements.

Directional cache gates: docs/solar-directional-cache-2026-10-13.md. Check
actual-source RGBA equality AND zero local queries in consumers, plus entry
poison/reuse/omitted-cache negatives. Probe limit64cases: chunk120 into60+60.
New Vulkan color0.085s PASS; root producers/host images/FPS remain OPEN. A
process ending before first sample has unknown peak memory, not zero.

Glass solar: docs/glass-solar-query-boundary-2026-10-13.md. Contract11PASS;
actual-entry reuse/poison and4 numeric negatives now GPU PASS. An inert negative
was fixed by explicitly admitting fullShade with global shadows off. Vulkan
queries16.285/19.443s, radiance0.286s PASS, not Chrome image/frame acceptance.
Require both query producers and radiance compilation plus production images/traffic;
39KB consumer and passing JS tests do not prove startup or FPS improvement.

Lifecycle regression: docs/progressive-gpu-lifetime-2026-10-13.md. Include
throwing disposer, falsey failure, delayed reporter callback, already-submitted
sibling publication and scene signal after construction. Selected51 tests PASS,
not new-build browser acceptance. fd495766c8 reached21/38ready; skyRadiance150ms
does not cover solar/line queries that still take tens or hundreds of seconds.

Secondary sky body: docs/secondary-sky-query-boundary-2026-10-13.md. Check actual
source origins/flags against CPU plus original/cached RGB and querycounts; require
missing producer to fail RGB, not only a counter. Entry ownership/reuse and
browser/native frames remain separate gates from the3 successful Vulkan pipelines.
Actual entry1224word controlled reuse test passes4 omitted/reset/slot negatives;
RGB-only negative snapshots avoid mistaking cache-word failure for color proof.
Selected browser factory integration passes order/stride/checklist tests, but
runtime4195 served old8f08f9a9bf. Verify actual bundle identity before assigning
timings. Old preview menu exit left a compiler active and navigation timed out;
new selected fd495766c8 atHTTPS4197 has no scene acceptance yet.

Radiance boundary evidence: docs/glass-radiance-boundaries-2026-10-13.md.
Final-lighting Vulkan0.053s does not prove sky/other producer readiness. Test
every actual new stage, bound compiler memory/time from launch, and preserve
original-source/CPU RGB checks plus missing-producer and typed-error negatives.

Lighting schedule diagnostic: docs/lighting-leaf-schedule-2026-10-13.md.
Exact controlled entry/storage checks and missing-lane negatives do not prove
full shading equivalence or compiler improvement. Module0.073s then pipeline
timeout120s is a failed readiness gate, not a successfully compiled shader.

Reflection prepare: docs/glass-reflection-prepare-2026-10-13.md. Require exact
query-only removal, all schedules/ABIs and actualGPU poison/reuse/negative gates.
Full DX12 pipeline times77.65/49.76s are real diagnostics, NOT production
binding/image/FPS/Metal acceptance or a speedup against differently built WGSL.

Prefix presentation: docs/reflection-prefix-presentation-2026-10-13.md. Verify
all ready/gap boundaries, authoritative HDR texture/copy usage, view bounds and
history transition. Mock encoder proof is not real GPU image acceptance. Native
249s/full browser537s compilations remain unacceptable even when they succeed.

Shader checklist: docs/shader-checklist-2026-10-13.md. Actual pipeline readiness,
active/wait/error states, native worker snapshots; no invented percentages.
Coverage excludes post/raster and early browser factory boot. Build/status tests
are not proof that the current user's running binary/tab shows the new UI.

Glass stores: docs/glass-primitive-storage-2026-10-13.md. Actual dry/wet2055-word
stores and marker/reuse GPU gates pass, with numerical omitted-store negatives.
Naga HLSL writer failure and corrected DX12 pipeline are distinct from browser
Tint. Live739 glassPrepare took782393ms; full optics/image/FPS remains OPEN.

Progressive startup: docs/progressive-startup-2026-10-12.md. Material preview
98.5FPS is not completed lighting. Latest staged candidate lacks runtime proof;
inspect completion of each actual backend pipeline, not only WGSL diagnostics.
Deferred-host tests cover serial work, rejection/disposal and forced camera views;
Naga validates nine direct modules separately from browser image/frame gates.

Startup/layer review: docs/shader-layer-review-2026-10-12.md. Distinguish npm
build, WGSL diagnostics, actual backend pipeline compilation and first frame.
Cold/warm timing and per-pass compiler memory are separate from game FPS.
Default staged sky candidate passes host gates, but complete startup is OPEN.

Buffered jobs: docs/line-visibility-jobs-2026-10-12.md. Reusebuffers acrossactual
pose/frame/light changes withoutclears, comparevisibility ANDalltypedidentity
words againstinput. Includeobsolete/zeroepoch,inactive andinvalidlight records.
Require omittedproducer/sharedlampcache/wrongreceiver numeric negatives and pure
decoderwrongepochnegative. Report4096TOTALmixedjobs, notperlight or gameFPS.

Line supplied-character consumer: docs/line-character-consumer-boundary-2026-10-12.md.
Use actual returnedshader and controlleddependencies/CPU RGB oracle; absenceof
characterhelper provesqueryremoval. Test unknownwithzeroothervisibility, disabled
shadows, NaN mode, bothbody/plainvariants and numericalguard/factornegatives.
Validate nestedbranchcontainment/thresholddrift, not mere substring presence.

Cooperative line gates: docs/continuous-line-cooperative-cache-2026-10-12.md.
Test4/8lane posedreceivers, missing-lane numericnegative, cache AND private
overflow separately (produceroverflow0 forprivate case), later-lane failure
before fullcoverage viaactualmerge GPUfixture. Verify portableworkgroupstorage,
unconditionalbarrier, metadata dispatch and invalidexport sentinelpreservation.
Fullfixture/crossrun speed gains are not multiplelights/M4/framebudget evidence.

Frontier diagnostic: docs/continuous-line-frontier-cache-2026-10-12.md.
Require numeric internal-escape mutation and forced capacity-one fallback,
actual capacity allocation assertion, and pre-adapter malformed metadata guards.
Report old oversized runner allocation separately from new measured capacity.
128interval performance gains do not prove general receiver/frame acceptance.

Angular-cache diagnostic: docs/continuous-line-angular-cache-2026-10-12.md.
Require full posed floor/tilted/curved receivers, rotated emitter, axial and
capacity-one fallback, and numerical wrong-sector/removed-fallback negatives.
Primitive seam tests cannot replace whole-mesh comparison. Preserve 2e-6 and
report differing words and slower cases. 32 MiB/light and isolated timestamps
are not game memory/performance acceptance. Active five-ray path is unchanged.

Coefficient negative gate: docs/continuous-line-coefficients-2026-10-12.md.
Primitive GPU/assembly success cannot override failing whole-mesh outputs.
Record first-pose termination; do not invent remaining-pose timings. Preserve
original2e-6 gate. Metadata stride must reject invalid types before GPU startup,
bound allocation and retain old stride1 behavior. PipelineC0000005 is terminal
without numeric evidence; unrolling source is a candidate repair, not FPS proof.

Plane cache diagnostic: docs/continuous-line-plane-cache-2026-10-12.md.
Time producer+consume with timestamps spanning both actualpasses, including
ordering; component medians need not sum. Report excluded upload/clear/readback.
Test real cachedcase AND independent plane/private-overflow paths with numerical
negative mutations. Lower fallback changes merge/subdivision, so tolerance PASS
is not bit equality or full optics/FPS acceptance. Retain actual fallback counts.

Negative measured candidate: docs/continuous-line-clip-2026-10-12.md. Preserve
archived source and numeric correctness tests but remove measured regressions
from production. Benchmark substitution must reject whitespace-varied duplicate
calls, not only identical strings. Combined-pair timing is not isolated branch
cost; bit equality is not speed acceptance. Promote missing isolatedjob knowledge
to canonicaldocs with historical attribution, never as newly reproduced proof.

Tiny emitter measures: docs/continuous-line-weight-2026-10-12.md. Use relative
error WITHOUT absolute tolerance floor for actual weight tests, otherwise zero
passes tiny valid measures. Normalize geometry for independent numerical oracle.
Fullvisibility reciprocal residues can need separate absolute tolerance; do not
reuse it for angular weights. Dormant helper correctness is not active shadow fix.

Continuous mesh line fixture: docs/continuous-line-shadow-fan-2026-10-12.md.
Paired full posed geometry, alternating20 GPU timestamp samples, bitwise12288
values and numeric negatives are not game FPS. Existing USER tabs can exist
when agent-owned inventory is empty; claim timeout is not tab disappearance.
Pin historical source fixtures rather than changing expected snapshot hashes
after adding unused current helper structs. Current tests must use current code.

Compiler resource guard: docs/glass-line-stage-2026-10-12.md. A real Vulkan
diagnostic grew23GB and left115MB free; stopped only that identity-verified owner.
Use selected tools/watch-native-compile.ps1 on already-started owned diagnostics,
6GiBWS/2GiBfree limits, exact executable and pinned OS process handle.
Never terminate via fresh PID lookup after checks: PID reuse is a real safety gap.
Resource termination is not
shader validation failure. Old browser GPU/tab missing permits recovery, but
replacement CDP timeout is not terminal: reuse inventory, never duplicate blindly.
New full line pipeline remains unverified despite52Naga/9controlledGPU cases.

Headlamp cross-platform regression: docs/glass-headlamp-stage-2026-10-12.md.
Naga WGSL and Vulkan tests missed full DXC array-return mislowering. Require
actual complete module pipeline after vec4 return repair, not source assembly
alone. Controlled caller8cases +24Naga modules do not prove grouped-RHI reuse,
full physical equivalence or game/image/FPS. Preserve backend-negative input.
Solar/headlamp reuse fixture now1848words with three actual tiled entries and
six numeric negatives; inactive/clipped/tail caches retain poison/prior values.
Preserve original1176 solar oracle. Controlled jobs/radiance do not establish
physical unknown propagation; full cached lightingDXC is a separate live gate.

Full glass compiler provenance: docs/glass-full-pipeline-2026-10-12.md. Export
actual Atlas flag before host generation; ordinary solar-enabled input is not
Atlas or ordinary host policy. Shared exporter records complete sources/hashes,
Atlas5/3216B and ordinary4/3024B. Validate both actual geometry variants with
Naga; full inferred-layout pipeline benches still do not dispatch or prove FPS.
Keep live handles/PIDs and backend/compiler attribution, not source-size claims.

Glass solar reuse: docs/glass-solar-boundary-2026-10-12.md. Actual separate tiled
entries/ABI/callers with controlled radiance need independent payload oracles,
poison retention, changed tile width, array tail and framebuffer clipping.
Changing an in-bounds origin alone cannot detect omitted origin addition.
Require numeric omitted-producer/order/stride/origin negatives; diagnostic
dispatches are not full physical transport, production grouped-RHI or FPS.

Native camera history: docs/native-camera-history-2026-10-12.md. Require actual
Rust submeter rebasing, distinct previous basis/FOV and ray/post agreement.
Lifecycle source ordering is not actual presentation/resize/failure validation.
Packet-to-motion GPU uses actual Rust writer/shared WGSL, depth10/10000/sky and
numeric old-origin/FOV/valid negatives; diagnostic storage ABI is not production
bind-group/presentation proof. Keep real lifecycle and blur image gates open.

Native post gate: docs/native-post-contract-2026-10-12.md. Use production
factories, actual208B packet and seeded dominant/alternate velocities plus
odd-edge readback; pipeline success with allzero inputs misses misrouting.
Require old192B rejection and wrong-extent numerical failure. Source tests must
assert actual allocation labels/constants and anchored Y conversion, not stale
labels. Vulkan wgpu scopes are not unavailable Khronos validation-layer coverage.

Translated secondary evidence: docs/planet-secondary-frame-rays-2026-10-12.md.
Keep a fixed camera admission while querying non-camera origins; use original
DEM triangle roots and lost-offset numerical mutation. Four inner-core rays
are not full secondary optics, distant/fade/global, image or FPS acceptance.
Native Sphere64B evidence: docs/native-selected-reconciliation-2026-10-12.md.
Decode actual Rust packet with shared WGSL, not only regex/duplicated JS values.

Native all-module gate: docs/native-module-validation-2026-10-12.md. Selected
build.rs now validates all13 runnable generated modules, not only ray. Actual
Rust/Naga negatives must break a later Pro module after a valid ray, and witness
first-module-only false acceptance. Opt-in Rust probes are distinct from Node
CI skips. Naga acceptance is still not pipeline/image/FPS/native parity proof.

Glass MISS checkpoint: docs/glass-resolved-miss-2026-10-12.md. Test actual caller
distances/status as well as helper counts. Compare selected pre-edit snapshot,
not older HEAD, when attributing regressions. The earlier monolithic-only native
gate is superseded by the dated all-module reference above, not runtime proof.

Fixed DEM camera evidence: docs/planet-fixed-camera-rays-2026-10-12.md. Use actual
surface-relative placement and packed radial camera, not only vertical anchor
rays. Nine CPU-triangle/GPU roots and missing-admission negative are NOT exact
framebuffer pixels, secondary transport, scene image or performance acceptance.
Use air-gpu-phase-probe.exe for numeric dispatch, not native-validation-probe.exe.

Surface-prefix validation: docs/resident-surface-prefix-2026-10-12.md. Use
actual atlas admission/DDA cases AND actual scene routine with counted queries,
nearest ordering/unknown/water witnesses. A boolean expression with a function
call is not sufficient evidence of skipped GPU work: require numeric counters
and explicit control flow. Keep GPU executable opt-in, never personal discovery.
Scene menu transitions reload by design; do not add a second recovery reload.
For source QA use the verified loopback listener; LAN-bound4173 is not localhost.
Record fixed QA pose/settings and source-versus-production origin separately.
Selected native checks may need explicit -LibClangPath to the existing primary
toolchain. Check selected Cargo features: adapter unit PASS is not default-Jolt
application or actual solver/runtime parity. See the same prefix reference.

Headlamp geometry: docs/headlamp-finite-origin-2026-10-12.md. Finite descriptor
oracles must recompute direction AND distance after normal bias, not shift only
origins. Physical fixtures and old-center/sample/endpoint/empty-guard mutations
complement cached visibility mappings; analytic sphere/box remains a separate
gate. A timed-out click can succeed: observe recovered dialog before repeating.

Shell MISS coverage: docs/atlas-shell-miss-2026-10-12.md. A positive fixture
must distinguish new projection from old3Dreach: large tile could admit both.
Add inward two-domain witness and bypass-second-domain numeric negative.
Retain guard-strip mutations; full game image/FPS remain separate gates.
After changing the proof, distinguish stale proof expectations from physical
root/normal regressions; rerun actual permanent ETOPO consumers and negatives.
Atlas QA builds REQUIRE npm run build -- --planet-detail. Plain build omits
detail payload; Boot failed/tiled relief response is not a TLS/GPU diagnosis.
Verify staged tile manifest/count, then use existing retry UI without reloading.

Compiler scheduling: docs/transport-compile-concurrency-2026-10-12.md. Deferred
mock concurrency/cache/rejection proofs are NOT browser compilation speedups.
Existing gpuPassPerf measures grouped transport costs; gpuStagePerf can overflow
96query pairs, so never label truncated stage sums full-frame timings.

Finite shadow reproduction: docs/atlas-finite-light-prefix-2026-10-12.md.
Near-surface20m ray retains raw query2 but exact certified visibility1; require
blocker/hole/fade/missing frame cases and removal negative. Edge witnesses must
include minT's inward displacement, not only the ray origin margin.

Actual startup fixture: docs/atlas-inner-prefix-2026-10-12.md. Match16patches,
fade512 and seed-origin-zero then frame-write admission, not only9small patches.
Global unknown and exact consumer hit are different assertions. Keep removal
negative plus stale/partial/MISS cases; positive GPU is not browser acceptance.

First atlas frame evidence: docs/directional-collector-prefix-2026-10-12.md.
Loaded181459 != serveda2988 build. Startup success can still mean magenta query
failure and270ms GPU. Keep image/FPS acceptance FAILED; don't ship green tests.
Use clear-only counter witness for skipped collect tail; blocked callback-count
assumptions were not portable proof. Original21 mask/job checks stay intact.

Solar split: docs/solar-body-split-2026-10-12.md. Check every unrelated logical
record field as well as caches; isolate hit-only stale-prior negative. Actual
33 job cases + full1344B3822-word controlled tile reuse complement one another,
neither proves actual-job wet optics/radiance or full scene FPS.

Line-body-jobs evidence: docs/line-body-jobs-2026-10-12.md. Identical emitters
cannot detect wrong-index reads. Include independent distinct-distance/emission
sums, unknown on a later emitter, and actual wrong-emitter numerical negative.
45+143 controlled GPU cases pass; DXC50s != Chrome startup/image/FPS proof.

Local host evidence: docs/local-lighting-host-2026-10-12.md. Paid Cursor f448c52a
timed out, coordinator salvaged/tested; never call completed. Original controlled
dynamic-cache stub caused pre-submit Vulkan access violation after Naga/SPIR-V;
fixed constant-prefix stub dispatches, not proof of production driver diagnosis.
New dirty5644f86e42 same-tab reload was source-triggered; recovered CDP timeout
without another reload. New prepare SHA matches export; no frames/FPS yet.

Line stage evidence: docs/line-lighting-stage-2026-10-12.md. Actual40 full-color
and call-count cases include >8 emitters, unknown first/last, zero count; don't
expect one first-unknown query when no emitter exists. Actual entry/tile/schema
170-word reuse proof has controlled producer, not optics. Robust GPU access can
hide a removed capacity guard: instrument post-guard admission atomically and
require a numeric guard-removal negative (8 instead of7), not only RGB snapshots.
.38s DXC final stage
is not total graph/Chrome startup/FPS; producer30911 was still live at last poll.

Local-emitter evidence: docs/local-emitter-staging-2026-10-12.md. Every cache
slot needs independently blocked/unknown values and actual numeric mapping
negatives; all-clear equal slots conceal bugs. Headlamp job guards != full
guarded shading consumer. Seven-stage Naga/DXC producer does not prove host/FPS.

Headlamp boundary: docs/headlamp-body-boundary-2026-10-12.md. Actual21-case
finite ray/domain GPU + wrong-slot negative is not actual guarded shading-stage
or tile/epoch acceptance. First WGSL duplicate bodyVisibility must remain recorded;
source reconstruction alone cannot prove compile validity. Full scene/FPS OPEN.

Root cache tile reuse: docs/solar-body-stage-2026-10-12.md,784-word controlled
GPU2views/wet2and4leaf/status/tails. Require fixture assertions that negative-t
ordinary AND active opaque leaf2 actually exist; textual coverage claims can
hide impossible predicates/emissive cases. Omitted reset/producer must reject
numerically. Atlas epoch/full transport/rendered game gates remain separate.

Solar cached color verification: docs/solar-body-stage-2026-10-12.md, shared
cloud/optical/sun RGB math against original30-case GPU; swapped body-hit slots
must numerically reject. Controlled shell/density callbacks are NOT real terrain,
full atmosphere geometry, scene image or frame-time acceptance.

Solar root staging: docs/solar-body-stage-2026-10-12.md. Actual33-case cache/query
GPU plus stale-cache/omitted-producer numerical negatives; six full stages Naga,
DXC consumer.51s/root103s. Full1194 tests includes42 intentional skips. New
f9eb65ccca boot is not image/FPS proof. Historical dry39144 is now terminal0.

Solar tile reuse: docs/directional-body-boundary-2026-10-12.md. Actual tiled
entry/tile math and poisoned four payloads, two views/extents/tails; omitted reset
AND omitted producer must numerically reject. Controlled shading is not atlas
epoch/full-frame optics/image/FPS acceptance. Full DXC solar339.62s succeeds,
but slow browser startup still OPEN; don't call it a practical performance fix.

Staged sky: docs/primary-sky-staged-2026-10-12.md. Use npm run build --
--planet-detail for atlas QA: plain build intentionally omits detail tiles and
causes404. Source initialization assertions do not prove poisoned tile/view/epoch
reuse. Controlled20-slot cloud early-break numeric GPU coverage now exists;
read reference for fixed0.1024m tolerance/actual numeric negative and open gates.
Use AIR_GLOBAL_RELIEF_PROBE_BIN opt-in, never auto-discover personal GPU binaries.

Direct compiler diagnosis: docs/direct-prepare-backend-2026-10-12.md. Same source
hash, adapter/backend and phase markers; HLSL writer failure != Chrome/Tint cause.
Stop owned diagnostics for demonstrated critical RAM pressure, not just timeout.
Unit35SKIP run is not GPU acceptance. Primitive store folding keeps old goldens.
Explicit DXC probes require the installed DLL pair and a distinct executable
while another probe owns the old binary. Generic downlevel Sm5 is not the private
HLSL target model; inspect actual backend/container evidence, not labels alone.

Private traversal candidate: docs/atlas-private-traversal-2026-10-12.md.
Source goldens + callback closure + actual poisoned scratch/invalid-then-valid
GPU rays are separate gates. Ordinary Naga is not atlas/main-game validation.

Atlas storage experiment: docs/atlas-stack-compile-experiment-2026-10-12.md.
Actual numerical7PASS still had much longer pipeline/test time. Keep rejected
default out of releases; wall time includes compile/cache/scheduling, not FPS.
Preserve baseline generator bytes and follow the same live browser handle.

Sky reuse phase evidence: docs/sky-body-reuse-2026-10-12.md. Shader-clean51ms
does not mean pipeline-ready: actual directPrepare pending513.4s/no frames.
Run with GPU/ETOPO env roots or report35 skips, not complete GPU acceptance.
Keep historical source fixtures pinned; no updating goldens to hide refactors.

Main atlas callback/admission evidence: docs/planet-atlas-game-2026-10-11.md.
Vulkan7 plus scene-buffer lifecycle/byte writes; not ground-shadow image/FPS.
Preserve reserved-keyword and missing-harness-helper first failures. New source
build identity differs from public stand; do not claim visible square repair.

Atlas batch/owner witnesses: docs/planet-atlas-batch-2026-10-11.md.
65-ray cross-workgroup/tail, two-camera physical oracle, real ETOPO, grazing
unknown and producer/epoch negatives. Stored arithmetic witness needs sum AND
subtraction pass boundaries; direct expressions may reassociate. Host7 tests
do not prove actual browser owner, game image or FPS. Keep first QA failure.

Atlas query witnesses: docs/planet-atlas-query-2026-10-11.md.
Independent world-frame CPU oracle, oblique first-crossing and grazing cases.
Keep coarse-only/omitted blend-rate negatives. Large cases obey fixed probe
JSON budget; numeric root agreement does not prove game FPS or formal GPU bounds.

One-time atlas admission evidence: docs/planet-atlas-admission-2026-10-11.md.
Vulkan7 stage/payload/epoch cases; independently real ETOPO444 field samples.
Removing seam check must fail an IN-BOUNDS mismatch, not just extrema rejection.

Optional GPU union evidence: docs/planet-atlas-gpu-field-2026-10-11.md.
Actual Vulkan14 cases use shared WGSL; exact boolean results do not mean exact
fields. Preserve NaN float-check repro. No game image/FPS/native parity claim.

Geographic render collars: docs/terrain-render-aprons-2026-10-11.md. Distinguish
actual ETOPO body/shadow16rays64words from adjacent9ray geometry/controlled mask
proof. Original physics geometry stays unique; outer2080edge remainsUNKNOWN.
Moving that uncertainty edge is NOT whole-globe seam/image/FPS acceptance.

Flat-relief queue now has actual Vulkan dispatch/readback and an omitted-pass
NUMERIC negative. Read docs/global-relief-gpu-2026-10-11.md current section for
shared-field/full-ETOPO witnesses and ownership review. A fixed profile's old
browser HUD is not new performance evidence; no game globe consumer is enabled.
Do not equate queue tests/complete asset upload with scene/image/LOD acceptance.

Global-owner crash diagnosis: docs/global-relief-gpu-2026-10-11.md, pipeline
failure localized section. Standalone tools/probes/gpu-phase logs actual calls;
WGSL parse/Naga validation/standalone SPIR-V success precede a crash inside
create_compute_pipeline, BEFORE submission. Do not confuse discarded diagnostic
SPIR-V with the module consumed by wgpu, call-return with GPU completion, or an
access violation with proof of a specific driver bug. Minimal linear owner and
default positive controls distinguish rejected graph from geographic data.

Selected secondary gate: docs/character-secondary-routing-2026-10-11.md.
Ordinary core FPS precedes asynchronous reflection readiness. Fast star-only
frames do not prove complete quality; fixed paired timings != silhouette proof.

Selected full surface QA: docs/character-full-surface-2026-10-11.md.
ThreeGPU unlit atlas views/sparse all-triangle oracle/missingBVH rejection;
first QA texture-upload failure retained. NOT game/reflection lighting/FPS/M4.

Full posed GPU BVH acceptance: docs/character-geometry-refit-2026-10-11.md.
Actual shared queries compare two-emitter masks; missing EACH refit stage must
reject before ray reads. Point-light QA is not analytic area-light/game/M4 proof.

Optional raster acceptance: docs/character-geometry-raster-2026-10-11.md.
Actual full pose/material/contour/depth/velocity + GPU indirect rejection in QA;
default game/full BVH/PRESENTED/M4/FPS gates remain open. Inspect images as well.

Use for Air graphics acceptance, not merely shader assembly or source review.
Paths below are repository-relative. Read only the reference for the affected
feature; never load the entire chronological history for a routine check.

## Current State

Optional geometry consumer packing: docs/character-geometry-browser-2026-10-11.md.
Actual GPU chain verified; not game draw/BVH/native/M4/FPS acceptance.

Actual browser optional GPU pose producer: docs/character-pose-browser-2026-10-11.md.
Existing IAB19 small/reuse/omitted-pass/static/growth and full authored poses PASS.
Separate diagnostic device/readback, not visible game/complete consumers/FPS proof.
Preserve the historical first test-oracle error; successful runs have no new GPU
errors, not an empty all-time console. Complete consumer/PRESENTED/M4 gates open.

Private scheduling: `docs/specular-stage-audit-2026-10-10.md`. Same-device
grouped/split/grouped7.67/7.86/7.80ms, no large win; keep grouped default.
Read handoff for loaded/built identity; not frozen-image/M4100Hz acceptance.

Public ea06dff4 marker-store release: exact HTTPS/Actions success and same-tab
ordinary Lake ALL groups18:07:34.289Z/errors[], FOV55/mono/third-person/Pro and
shadows/reflections ON, front exterior/black visor. GPU12.39/p9512.85/n120,
CPU9.30/p9510.51, specular5.31ms. Not100Hz/M4/extended gameplay acceptance.
`docs/performance-release-delivery-2026-10-10.md` supersedes older public SHAs.

Glass marker stores: `docs/glass-marker-stores-2026-10-10.md`. Poison/reuse
positive/negative and matched night/orbit gates passed,1565592 RGB exact.
Source/build/live identity differ; not M4/native/all-scene acceptance.

Sky: docs/sky-boolean-visibility-2026-10-10.md. Same-device UI/CPU reset passed,
GPU histories NOT reset. Night RGB exact; distinct solar cases are not speedups.

Lake profiles: `docs/atmosphere-horizon-qa-2026-10-10.md`. Planet-local solar
elevation avoids global-Y confusion. Atmosphere also runs inside direct and
reflection shading; the explicit pass timer alone is not its full GPU cost.

Latest routing/runtime record: `docs/render-validation-routing-2026-10-10.md`.
bc1 Lab stereo/game-jump/free-return and profiler toggle gates are bounded;
they do not certify extended collision/fault injection/M4 or default enable.

Read the TOP of `docs/agent-status.md` and the relevant entry in
`skills/feature-map.md`; recheck live state. Published, primary dirty,
isolated candidate, built dist and already loaded browser can all differ.
Historical evidence never establishes current completion.
For old regressions, search [archived checkpoints](references/validation-history-2026-10-10.md)
by feature/document name and read only the matched section.

## Required Evidence

Glass line reuse: docs/glass-line-stage-2026-10-12.md. Controlled actual tiled
entries2352-word caches/colors plus504-color baseline and10radiance negatives
PASS. First-mismatch probes require color-only negative output to prove radiance,
not merely stale cache. This is not full physical transport/game/FPS acceptance.

- Record revision/dirty state and actual browser script URLs, scene, spawn,
  camera/date, backend/adapter, output and internal resolution, render scale,
  solver, Pro/monolithic, shadows/reflections, DOF/temporal/frame generation.
- Reuse the intended existing app tab. Replace it only after authoritative
  absence; do not reload a live compilation because an observation timed out.
  Scene menu currently reloads the page: this is not same-device owner reuse.
- Source checks, assembly, compilation, pipeline execution, visible image and
  measured performance are distinct gates. A silent disabled effect is not a fix.
- Wait for ALL enabled reflection/indirect/atmosphere groups and fresh rolling
  samples. Core-only startup FPS and compilation time are not warm throughput.
- Inspect console/GPU validation errors and device loss; save images/motion and
  settings. If unavailable, state the missing runtime gate explicitly.
- For A/B, match hardware, seeded scene, clock/waves, camera, quality and
  resolution. Disable frame generation/automatic resolution for the baseline.
  Report median/p95/sample count, CPU subsets and actual GPU timestamps;
  subsets are not additional CPU totals. Different views are not speedups.
- Preserve requested real posed silhouettes, optics, wave volume and AA.
  No hidden proxy geometry or disabled quality to pass a budget.
- Document source paths/method, invariants, exact evidence and remaining limits
  through the Feature Knowledge Contract in `skills/feature-map.md`.

## Checks And Routing

- Assembly only: `node native/tools/validate-pro-passes.mjs`.
- Changed JS/build/assets: `npm run build`; affected tests: `npm test`.
- Shared/native shader changes: Cargo/Naga plus affected generated entries.
  Inspect current `native/build.rs` coverage; do not infer all pipelines from
  one Cargo check. Use the scoped Jolt runner in AGENTS.md when Windows needs it.
- GPU profiling: `docs/gpu-pass-profiling-2026-10-10.md`.
  `framePerf=1&gpuPassPerf=1` uses async full-encoder queries, not RAF;
  grouped transport times are not individual dispatch times. Complete pass
  inventories retire absent histories; truncated/frame-only ones cannot.
- Full-pose GPU refit: `docs/character-refit-release-port-2026-10-10.md`.
  Numerical probes/preview poses do not certify gameplay collisions or M4.
- Precision/depth: `docs/world-precision.md`, production GPU precision page.
- Native gates: `docs/native-jolt-integration.md` and
  `docs/native-compile-watchdog.md`. Use scene-smoke only if present in the
  current checkout; its detailed controls are routed by the archive. Hidden
  blocking smoke timings are not gameplay FPS. Never kill the user's normal app.
- Publication: `docs/performance-release-delivery-2026-10-10.md` and
  `docs/deployment-provenance.md`. HTTPS manifest/bundle identity is not GPU
  startup. Commit/push tested milestones; do not publish unaccepted experiments.

Choose the affected regression matrix: lab/orbit/Earth/lake, free/third-person,
mono/stereo, moving/idle/jump, one/two emitters, glass/water/underwater, resize,
mode transitions and failure/recovery. Check allocations/uploads too; use
current target descriptors, not a historical bytes-per-pixel constant.
Do not claim native/Metal/M4 parity from Windows/source-only evidence.
