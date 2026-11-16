# Air Feature And Implementation Map

ActualfullRHIcache: `docs/exact-terrain-cache-full-rhi-2026-11-16.md`;
163840complete,bitexactLDR/Sun controls, GPU19.464->8.454ms vsboundedextendedref.
Instrumentationlimits retained; NOTprodgain/ordinaryactivation/native proof.

OFF exactterrain-root reuse: `engine/render/exact-terrain-root-projection.mjs`,
2actualsource dependency tests; `docs/exact-terrain-root-cache-contract-2026-11-16.md`.
CPUowner `engine/render/exact-terrain-root-cache.mjs` implemented10tests;
no RHI/GPU/FPS integration or performanceclaim, GPUresident adapter stillrequired.
Warmconsumer `shaders/webgpu/exact-terrain-root-consumer.mjs`,3tests/Naga;
freshscene/materials, cachedterrain-distance only, no actualGPU/image/costgate.
Sharedkey `engine/render/exact-terrain-root-key.mjs`4tests+10ownerregressions;
coldproducer `shaders/webgpu/exact-terrain-root-producer.mjs`3tests/Naga,
no ordinaryRHIregistration or cacheGPU/performanceacceptance.
Residentowner `rhi/exact-terrain-root-cache.mjs`10mocktests+4keytests;
OFF/not ordinaryRHI imported, actualfullframeGPU/cold/warm/Sun gates OPEN.
Pipelineadapter `rhi/exact-terrain-root-pipelines.mjs`3mocks, sharedfactories;
actualscene/primarylayouts andownedcoldresources, noGPUexecution yet.
FullRHIcacheQA `tools/helpers/exact-terrain-cache-rhi-qa.mjs`8mocks and explicit
mode in `tools/rocket-rhi-frame-gpu.mjs`3wiringtests; actualimage/costgate pending.
Actual3pipelinecreation `tools/exact-terrain-cache-pipelines-gpu.mjs` PASS
RTX3060Ti; docs/exact-terrain-cache-pipelines-2026-11-16.md;0dispatches/noFPSgate.

Saved pending tail: `tools/conforming-depth-root-tail-gpu.mjs`,helper,7tests/Naga,
actual4pending->hit/4terminalunchanged; `docs/conforming-depth-root-tail-2026-11-16.md`.
Tracked rawstates/guards/receipt; no runtime/FPS acceptance or prefixrerun.

GPU orderedroot witness: `tools/conforming-depth-root-witness-gpu.mjs`,helper,
8tests/Naga; `docs/conforming-depth-root-witness-2026-11-16.md`. Actual4hits
bitexact/4pending1024, no miss; quality/runtime admission remains OFF.

Recorded field witnesses: `tools/conforming-depth-field-witnesses.mjs`,
2CPUtests and36actualF64queries/8pixels, trackedreceipt; no solves/GPU.
`docs/conforming-depth-field-witnesses-2026-11-16.md`; no rootacceptance.

Depth pair analysis: `tools/analyze-conforming-terrain-depth.mjs`,7synthetic
tests plus actualGPUrawCPUreplay; `docs/conforming-terrain-depth-2026-11-16.md`.
80.57%seedcoverage, fallback exact on237hits; coveredroot differences OPEN.
Depthraw42filearchive+`tools/pack-conforming-depth-evidence.mjs`,7actualreplay
andcorruptiontests; no newGPU trial or rootacceptance.

Primary diagnostic raw capture: `tools/helpers/conforming-primary-depth-capture.mjs`,
5CPU lifecycle/copy/realm tests. Depth-only QA wiring and strict3seedtexture
readback now19focusedtests; active diagnostic result not yet qualified.

Restored conforming fullRHI: `docs/conforming-terrain-full-rhi-2026-11-16.md`.
ExplicitQAflag in `tools/rocket-rhi-frame-gpu.mjs`,8.15% pooledGPU saving;
horizonLDRdifferences/coverage/depth unqualified, ordinary admission OFF.
Rawarchive `docs/evidence/conforming-full-rhi-20261116.zip`, packer/verifier
`tools/pack-conforming-full-rhi-evidence.mjs`,6corruption/replay tests. No rerun.

Current conforming RHI identity: `tools/helpers/conforming-terrain-rhi-seed.mjs`,
`tools/conforming-terrain-rhi-preflight.mjs`,8 synthetic tests and actual CPU
preflight; `docs/conforming-terrain-rhi-identity-2026-11-16.md`. Exact source,
masked124 frame/view/origin/streams matched; physical128 fixture supported.
No GPU/fullframe/FPS acceptance; acquisition query count not instrumented.

Conforming GPU depth: `tools/conforming-relief-raster-gpu.mjs`, explicit QA mode,
restorer/shared pure centroidkernel/fixture, packer+rawreplay tests;
`docs/conforming-relief-gpu-2026-11-16.md`.4666tris/4225pixels/.120496mmdepth,
rawarchive17files.0restorationqueries; no currentview/root/fullframe/FPS admission.

Centroid repair: `tools/conforming-terrain-centroid-repair.mjs`, shared
`engine/world/packed-relief-radial-solve.mjs`, extraction/unit/receipt tests;
`docs/conforming-terrain-centroid-repair-2026-11-16.md`. Actual4666faces allfinite
stencilspass,213599total incl failedcensus. No solve/census rerun; savedpoint/hash
supports next zeroqueryrestore/GPU gate. No runtime/root/continuous/FPS admission.

Conforming source census: `tools/conforming-terrain-field-validation.mjs`,
synthetic+receipt tests; `docs/conforming-terrain-field-validation-2026-11-16.md`.
4664faces/74624newqueries/138941generationtotal;1trainingfail/0holdoutfail.
Strict .8training remains; no runtime/FPS. Next bounded interior centroid repair,
preserving boundaryedges and debiting failedcensus, no unchanged rerun.

Boundary conformity: `engine/world/conforming-terrain-boundary.mjs`, synthetic+
actualreceipt tests, `tools/conforming-terrain-boundary-probe.mjs`;
`docs/conforming-terrain-boundary-2026-11-16.md`. Actual4664tris/2397verts,
286cross-tile pairededges/no sourcequeries. ALLsourcechecks invalidated;
no runtime/GPU/FPS. Next finite-source revalidation under remaining budget.

Persistent terrain/seams: `tools/terrain-mesh-capture.mjs`, `terrain-mesh-seams.mjs`,
`pooled-terrain-seam-probe.mjs`, synthetic+actualreceipt tests;
`docs/pooled-terrain-seams-2026-11-16.md`. Actual16meshes retained247872B;
24neighborseams/12mismatches/maxgap.744467m, no admission. Decode capture instead
of reprepare. Boundary refinement invalidates affected source-error receipts.

Pooled terrain preparation: `tools/pooled-terrain-preparation-probe.mjs`, shared
partition scheduler explicitremaining-equal, tests+receipt;
`docs/pooled-terrain-preparation-2026-11-16.md`.16/16CPUtiles/64317calls/4546tris,
global budgetsunchanged. Metadataonly, no seams/continuous/GPU/root/FPS admission.

Same-plane subdomain certificate: `engine/world/actor-triangle-subdomain-certificate.mjs`,
matching6tests, `docs/actor-subdomain-certificate-2026-11-16.md`. Saved16:
1unknown/15bounded/60childassessments/0finalpasses. No depth retry/runtime/FPS;
return to real mesh refinement and fixed-total global scheduling.

Piecewise actor gradient: `engine/world/actor-triangle-piecewise-gradient.mjs`,
shared reference kernel, unit/evidence tests; `docs/actor-piecewise-gradient-2026-11-16.md`.
Saved16allbounded but0finalpasses; no runtime/FPS. Taylor pre-refactor fullresult
hash preserved. max16cells checked before iteration, C0 not Hessian across jumps.

Correlated actor-cell Taylor: `engine/world/actor-cell-triangle-taylor.mjs`,
unit+evidence tests, `docs/actor-cell-taylor-2026-11-16.md`.17focused tests.
Saved16:14unknown,1within FINALtarget but not .8training,1failsfinal.
No runtime/WGSL/root/physics/FPS admission; source-generation gates remain.

Actor-cell residual: `engine/world/actor-cell-triangle-residual.mjs`, matching
tests, `docs/actor-cell-residual-2026-11-16.md`. Owned packet/internal actor texels,
conservative corner-height/altitude subtraction.11combined tests; +/-7.2m ranges
fail .1m target on2saved domains. No runtime admission; retain correlation next.

Whole-triangle reference enclosure: `engine/world/triangle-reference-coordinate-envelope.mjs`,
matching tests, `docs/triangle-reference-enclosure-2026-11-16.md`. Owned supplied
frame/vertices, outward AABB exact-real coordinate/altitude bounds.6tests;
retained16tile9 diagnostics:14unknown single-cell/2bounded,0fieldqueries.
No actual crossing/interpolation/Math.atan2/WGSL/root/runtime/FPS certificate.

Tile9 preparation demand: `tools/partitioned-terrain-demand.mjs`, matching tests,
`docs/partitioned-terrain-demand-2026-11-16.md` and retained JSON. One unchanged-cap
diagnostic,16partial-round4 records/last64 inside actor support,weight1/mask0.
No extra field queries; source-edge failure not established. No coverage/root/
GPU/physics/FPS admission. Next source-cell/error-bound audit, not cap/seed sweep.

Exact CPU shadow refit cache COST REJECTION:
`engine/character/exact-shadow-refit-cache.mjs` (isolated, no application import),
`tools/exact-shadow-refit-cache-probe.mjs`, `tests/exact-shadow-refit-cache.test.mjs`;
`docs/exact-shadow-refit-cache-rejection-2026-11-16.md`. Bitwise input invariants,
failure invalidation and byte parity pass; synthetic moving-matrix median +34%.
No ordinary activation/astronaut/full-frame/GPU/FPS acceptance; do not rerun
unchanged or promote static-only timings as general performance improvement.

Normal-prefix GPU component: `tools/primary-normal-prefix-gpu.mjs`, source and
raw evidence tests; `docs/primary-normal-prefix-gpu-2026-11-16.md`. NEW19domains,
original scalar/760channels enclosed/5stable boundruns, negativecamera19.
Not consumer/continuous visibility/FPS acceptance; next realconsumer/netcost.

Normal-domain prefix proposal: `engine/world/parent-normal-prefix-proposal.mjs`,
`tools/primary-normal-prefix-feasibility.mjs`, corresponding tests and
`docs/primary-normal-prefix-feasibility-2026-11-16.md`.19CPUpositive canonical
prefixes59.82..333.70m, no GPUfield/skip/FPS authority; actualcostgate OPEN.

Parent UNKNOWN diagnostics: `engine/world/composed-relief-envelope.mjs`
parentDiagnostics; `tools/primary-parent-domain-diagnostics.mjs`, matching tests,
`docs/primary-parent-domain-diagnostics-2026-11-16.md`.19rays CPUreplay all152
fixedX intervals straddle normal zero; noadmission/FPS/GPUexecution claim.

Unfinished canonical Direct comparison: explicit harness variant +
`tests/direct-shadow-phase-fusion-canonical-evidence.test.mjs`;
`docs/direct-shadow-phase-fusion-canonical-cost-2026-11-16.md`.300s deadline
beforeframes, noordinaryparity/cost; retain failure/no unchangedretry.

Hard-depth phasefusion OFF: `shaders/webgpu/direct-shadow-phase-fusion-depth.mjs`,
source-bound rules/F32mode; corresponding tests and
`docs/direct-shadow-phase-fusion-hard-depth-2026-11-16.md`.640F16exact/all8
costgatesPASS vslegacy,20480launches replayed. OrdinaryRHI/actor/v4/FPS OPEN.

Rejected phasefusion realpoint cost: `tools/direct-shadow-phase-fusion-cost-gpu.mjs`,
`tools/helpers/direct-shadow-phase-fusion-cost-summary.mjs`, independent evidence
test; `docs/direct-shadow-phase-fusion-point-cost-2026-11-16.md`.640F16exact,
hard0/.5costFAIL. Actualv3/noactor; no default/unchangedrerun/FPS acceptance.

OFF ordered shadow phases: `shaders/webgpu/direct-shadow-phase-fusion.mjs`,
`tests/direct-shadow-phase-fusion.test.mjs`,
`docs/direct-shadow-phase-fusion-2026-11-16.md`. Same query math/240B ABI,
E9 50->32 launches; Naga/state oracles plus bounded GPU state gate below.
Actual synthetic GPU state gate now passes E1/E9 42rawscratch/validRGBexact;
archive+independent verifier in matching doc. Detailedfield/fullRHIcost OPEN.

Primary upload cancellation: `rhi/rigid-mesh-retirement.mjs`,
`rhi/rigid-pro-pass.mjs::retire`, `rhi/webgpu.js::releasePrimaryMesh` and
`engine/render/terrain-primary-layer.mjs`. Idle detach + successful queue fence;
nonprimary borrowers excluded. Lifecycle/source tests and limits:
`docs/primary-mesh-retirement-2026-11-16.md`. No GPU/FPS qualification.

BoundedCPUheightcover: `engine/world/height-envelope.mjs::queryCover`, opt-in
`engine/world/composed-relief-envelope.mjs` heightQuery:'cover';
`docs/cpu-height-cover-2026-11-16.md`, independent brute + archivedGPUparity tests.
Samepyramid/<=8nodepairs, rawtexels only, notfieldclear/defaultactivation/FPS.

Cellpitchprefix vs scalarreach: `tools/primary-relief-prefix-probe.mjs`, matching
evidence test, `docs/primary-cell-prefix-2026-11-16.md`.19positive CPU28.44m
prefixes are SHORTERthan extractedGPU29.59mconservative steps; candidateOFF.

Primaryexhaustion consumer feasibility:
`tools/primary-relief-segment-feasibility.mjs`, matching raw evidence test and
`docs/primary-segment-feasibility-2026-11-16.md`. Actual19GPUrays -> CPUmodel
0clear/19UNKNOWN, noqueueactivation or performance acceptance. Nextprefix/domain.

Sharedcanonicalrawanglepolicy: `useCanonicalPointCoordinateBounds` reused by
standalone/monolithic/split builders; `tests/canonical-point-bounds-source.test.mjs`,
`docs/canonical-point-policy-refactor-2026-11-16.md`. All archivedWGSL unchanged.
Canonicalwholefield/split already exist and remain costunaccepted; nextconsumer.

Canonicalpointcoordinatebounds alternatecomponent:
`shaders/webgpu/canonical-point-coordinate-bounds.mjs`,
`tools/canonical-point-bounds-gpu.mjs`, raw archive/evidence test and
`docs/canonical-point-bounds-2026-11-16.md`. OFF, no finite-angle substitution;
zeroangle UNKNOWN, fullfield/traversal/FPS open. Existingradialbounds reuse.

Portable interval core actualGPUcorpus: `tools/f32-interval-core-gpu.mjs`,
`tests/f32-interval-core-gpu-evidence.test.mjs`,
`docs/f32-interval-core-gpu-2026-11-16.md`.680casespass, notfieldskipauthority.

GPUroot zero-advance diagnostic: `tools/helpers/seeded-root-work.mjs`,
`tools/raster-seed-owner-gpu.mjs` mode stagnation;
`docs/seeded-root-stagnation-2026-11-16.md` and raw evidence test.
Zero stalled pixels disproves hypothesis, not exhausted-ray emptiness/FPS.

Adaptive refinement diagnostics/owned seed knots:
`engine/world/packed-relief-tile-adaptive.mjs`,
`docs/terrain-refinement-demand-2026-11-16.md` and adaptive/farprobe tests.
Default unchanged; one gradedcandidate stillfails andcostsmore, OFF.

Combined primary-view demand: `engine/world/terrain-view-error.mjs`,
`docs/terrain-view-demand-2026-11-16.md`, `tests/terrain-view-error.test.mjs`.
OFF: guarded outside coarsening plus projected visible metric. Fixed10kmprobe
reduces sourcecalls, stillfails unchanged8roundgate; no runtime/FPS admission.

View-local terrain: `docs/terrain-view-publication-2026-11-16.md`;
`engine/render/terrain-view-preparation.mjs` + existing publication owner new
stageViewQualified gate. Mutable view rejection/secondaryquery prohibition;
no ordinary activation/GPU certificate. `tools/far-terrain-preparation-probe.mjs`
one10kmprojectedpatch FAILStrianglebudget; exact counts in five CPUtests.

Terrain residual attribution: `docs/frustum-depth-residual-2026-11-16.md`;
`tools/analyze-frustum-depth-residual.mjs` authenticated archived CPU attribution,
`tools/frustum-depth-residual-gpu.mjs` exact archived GPUfield atboth depths.
All113,473changedpixels within5cm, scalarmax.0499878/mesh.0463257m; fullcoverage
andcontrol replay. No root/mesh/target change; firstroot/continuous/imagecost OPEN.

Skill distribution: `tools/install-project-skills.ps1` copies supporting files
and supports exact `-Name` scope; preflights all conflicts before writes, no
deletion of personal extras. `tests/project-skill-installer.test.mjs` covers
references, selection, explicit updates, repeat install and directory conflicts.

OFF pair-v3 fastpath: `docs/point-pair-v3-fast-path-2026-11-16.md`;
`shaders/webgpu/point-pair-v3-fast-path.mjs` exact existing singlefusion helpers
under runtimev3 guard; v4sample/root preserved.432exactGPUroots+samples eachv3/v4,
positivecontrols; actualRHIcost/compile/defaultgatesOPEN. No registration.
`tools/helpers/point-pair-v3-fast-path-rhi.mjs` supports isolated actualRHI
injection. Corrected30328terminal1:420s preparationdeadline/DirectLighting268.755s;
REJECT/no unchanged retry. No fullimage/cost acceptance or default switch.

Scene export preparation: `docs/pipeline-preparation-export-2026-11-16.md`;
Pro `getPreparationStatus` -> RHI `getPipelinePreparationStatus` -> browser
`renderer.preparation`. Activebank frozenCPUrecords only, explicit download;
no compiler request/GPUwait. New liveexport acceptance not yet performed.

Local-light source attribution: `docs/lighting-call-pressure-2026-11-16.md`.
`tools/helpers/wgsl-call-pressure.mjs` exact syntactic-call proxy, not compilerIR
or runtimecost. OFF `shaders/webgpu/coarse-relief-row-sharing.mjs` shares first
coarseDEMrow across poles/interior,8->4texelsites;65,440exactGPU samples per
v3/v4packet. Compile REJECT:101.299soriginal vs111.434scandidate. No unchanged
retry/default activation. External Specular arena already exists: later
`docs/lab-character-specular-rhi-2026-11-11.md` records receiver-loop character
cost rejection. Architecture entrypoint now concise; history.md is not guidance.

Matched sky RHI: `docs/primary-sky-view-matched-rhi-2026-11-16.md`;
`tools/helpers/primary-sky-view-rhi-pair.mjs` exact-source same-device swap and
identity-checked producer suppression. Three v3 states/ABBAAB, raw18images and
96resolved GPU samples per role/state; same intermediate quality/data. Source
reference uses extended layout, invalid producer per-pass timestamps excluded.
V4 camera-resident matrix also passes18images/96samples per role/state; residency
flag guarded by `tools/helpers/primary-sky-view-rhi-policy.mjs`. Shared archive
verifier preserves v3 and validates v4 publication. No browser/native/default
acceptance; previous Direct-only v4 timing failure retained. Direct/Specular
pipeline API waits still about100s each, so no startup-fix claim.

Primary sky view QA integration: `docs/primary-sky-view-rhi-integration-2026-11-16.md`.
`rhi/webgpu-pro-pipelines.js` bank-local admitted producer, wrapped DirectPrepare
G3uniform; `rhi/webgpu.js` submit/discard/fenced lifecycle; explicit loopback QA
policy in `env/browser/primary-sky-view-policy.mjs`. Default source/layouts stay
unchanged. Actual full-RHI rocket smoke/raw image/timing/source replay, NOT a
matched image/FPS or native acceptance. Three view slots; clear/dry worlds only.

Adaptive fieldGPU: docs/adaptive-relief-field-gpu-2026-11-15.md;
tools/helpers/adaptive-relief-field-fixture.mjs and owned GPUtool.152766actual
F32samples/rawarchive/replay, <5cmonmesh, signcontrols; no whole-scene admission.

Adaptive actualgeometry GPUqueries: docs/adaptive-relief-query-gpu-2026-11-15.md.
tools/helpers/adaptive-relief-query-fixture.mjs, static-mesh-query-gpu adaptive,
owned wrapper +rawarchive replaytests. No scalar/raster/fullframe/FPS admission.

Local terrain refinement: docs/packed-relief-adaptive-2026-11-15.md.
packed-relief-tile-adaptive.mjs +shared packed-relief-tile-sampler.mjs. Realv4
16974tri/246359calls passes finite5cm+50922holdouts; flagsnonruntime. NoFPSclaim.

Bounded tileLOD: docs/packed-relief-tile-lod-2026-11-15.md.
engine/world/packed-relief-tile-lod.mjs; edge-alias/work-failure/realv4 tests.
5cmreal target FAILED at128segments; nulltile, no runtime/GPU/FPS activation.

Composed geometry preparation: docs/packed-relief-tile-2026-11-15.md.
engine/world/packed-relief-tile.mjs; tests/packed-relief-tile.test.mjs. Shared
rebased mesh/BVH adapter input, bounded radial solves, sampled interior residual.
Realcoarsetile .628m centroid error blocksruntime; no FPS/GPU/physics acceptance.

Composed packed surface reference: docs/packed-relief-surface-reference-2026-11-15.md.
engine/world/packed-relief-surface.mjs; tests/packed-relief-surface.test.mjs.
Owned shared world-data snapshot, parent/fine/actor/camera F64 graph,12305saved
GPU observations max8.77mm field residual. NOT triangle coverage/FPS/activation.

Qualified atmosphere source sync: docs/qualified-atmosphere-source-sync-2026-11-15.md.
Restores shipped builder frommain into divergent research source; browser/native
dry-relief admission, explicit canonical optout, numeric GPU/Naga verification.
Canonical memo348ms did NOT include the already-published admission. Real source
compatibility/current full-RHI qualification remains separately recorded.

Actualgame-clock admission: docs/solar-game-clock-admission-2026-11-14.md.
Source audit actualapp/HUD Sun rotation +lifecycle: sampled120resets/0reuse atx1.
Session/presenter12stableSun observations prevent wasted preparation. No key
relaxation. StationaryGPU15-21% results are not ordinaryFPS; change mainwork focus.

Generated-frame history retention: docs/solar-history-generated-frame-retention-2026-11-14.md.
env/browser/presenter.js skips scene-session update on generated frames; tests
actualsession and next-real resize retirement.35focused tests, no browserGPU proof.

Solar browser QA diagnostics: docs/solar-history-browser-qa-ready-2026-11-14.md.
rhi/solar-history-submission.mjs counters(), RHI getter and scoped app trial QA
getStatus.18host tests.4196sourceHTTPS responds exact; browserGPU unverified.

Ordinary browser solar session: docs/solar-history-browser-session-2026-11-14.md.
engine/render/solar-history-session.mjs; env/browser app/presenter opt-in policy;
RHI release/source-current APIs.48host tests/ESMbundle, no browserGPU acceptance.
LocaldryRocket only; shared source/game/physics layers unchanged; defaultOFF.

Late raster +solar history: docs/solar-managed-late-raster-2026-11-14.md.
rhi/webgpu.js latepending admission based on source-order review, actualRocket
144frames/72reuse,6HDR/displayexact,6358pixeloffwitness,8.126->6.881ms observed.
Not near-pad/browser/flight/animatedcharacter or startup/default acceptance.

SCN3 managed normal-clock cost: docs/solar-managed-clock-cost-rhi-2026-11-14.md.
ActualRHI144samples/72reuse;51source-derived lanes fixed while rawclock/tick
advance. HDR/displayexact; atmosphere1.507->.0655ms, frame8.061->6.619ms observed.
Staticcamera/Sun/canonical only, not allpass causal attribution or ordinaryFPS.

SCN3 managed full-frame balanced cost: docs/solar-managed-cost-rhi-2026-11-14.md.
tools/helpers/solar-managed-cost-cohorts.mjs + explicit RHI driverflag;144samples,
8.454->6.685ms GPU, HDR/displayexact and uniform-identical. Bothrolestracked,
staticcanonical geometry only; not ordinary FPS/untrackedbaseline. Archive replay.

Owned texture history identity: docs/scene-texture-history-identity-2026-11-14.md.
rhi/webgpu-textures.js getResourceIdentity and SCN3 key in atmosphere dispatch;
overlap/mip failures hide identity; RHI canonical readiness fallback.25host tests,
review. No new GPU proof/activation; raw external writes outside owner remain open.

Positive canonical primary admission: docs/solar-canonical-primary-admission-2026-11-14.md.
rhi/webgpu-frame-targets.js emits dispatch-local certificate after trace;
webgpu-pro-pipelines.js guards captured primary source/pipeline.17host tests,
scoped review; no new GPU/FPS admission. External callbacks/resources still limited.

Real sphere-content RHI mutation: docs/solar-managed-mutation-rhi-2026-11-14.md.
tools/helpers/solar-primary-mutation.mjs + explicit driver flag;42frames,
6HDR/display pairs,3exactresets,6reuses, generation-only keys. Full-RHI actual
geometry, not independent Gbuffer depth identity or ordinary FPS. Upscale-ready
API avoids lazy-presentation A/B race without changing ordinary demand defaults.

Full-RHI managed history follow-up: docs/solar-managed-full-rhi-2026-11-14.md.
tools/rocket-rhi-frame-gpu.mjs AIR_SOLAR_HISTORY_MANAGED_RHI=1 explicitly excludes
raster Rocket.14canonical-primary frames,12phase+2reuse, displayed RGBA exact.
Owner child27516 exit0/175.981s; archive replay. Not ordinary FPS/HDR/mutation.

Managed solar submission: docs/solar-managed-submission-2026-11-14.md.
rhi/solar-history-submission.mjs + webgpu.js manageSubmission:true opt-in;
validation/fence/abort/retirement ownership and canonical waiting/failure fallback.
32focused tests and28frame actual controller GPU check with synthetic depth.
Original owner brand retained; full-RHI integration/FPS/production remain open.

RHI-owned scene-content history subkey: docs/scene-content-history-key-2026-11-14.md.
Opt-in exact upload generations append before bank-bound uniform dependencies;
known external primary/raster/refit producers refused.23CPU/lifecycle tests,
no new GPU/image/FPS acceptance or default activation. Asset/depth scope open.
GPU subkey mutation follow-up: docs/solar-content-mutation-2026-11-14.md,
28synthetic-depth frames with actual scene storage reads; resets exact,2reuse.
Not actual primary/full-RHI scene or FPS acceptance; no default activation.

Source-bound normal-clock history: docs/solar-history-normal-clock-2026-11-13.md.
Opt-in dryRHI admission+bankderived uniform key,144advancingclock frames,
72reuse/HDRexact+4resetcontrols. Median12.780->10.093ms atstationary512x320;
not ordinaryview/startup/moving acceptance. DefaultsOFF, no deployment.

Dry-water graph/uniform read audit: docs/dry-water-source-audit-2026-11-13.md.
Explicit manifest optin only, not RHI/default. Default/wet source unchanged;
actualv4 wave deps removed/Naga. Source-derived51lane key candidate excludes
time/tick only for specific dryclosure, keepscoverage. No GPU/FPS acceptance.

OFF solar paired/canonical warmup: docs/solar-history-pair-2026-11-13.md.
Partialmoving means rejected, sourcefixed to display canonical duringwarmup.
Actualv4pointpair ABBAAB72reuse receipts; exactstatic+4resetHDR. Frozen512x320
cohort median12.845->10.093ms, NOT ordinary/movingFPS or startup acceptance.

OFF frozen solar history fullRHI: docs/solar-history-full-rhi-2026-11-13.md.
Actual Rocket finaloutput exact after12phases; packed singlebinding fits scene7
plus history1 under device8. Frozen sampling only; no paired speedup/moving or
ordinarybrowser acceptance. Sourcebank/framegraph and alluniform-byte key wired;
complete production scene/depth identity remains caller-owned/open.

Real local geographic Sun map: tools/geographic-sun-shadow-gpu.mjs and
docs/covered-sun-shadow-query-2026-11-13.md.130GPU controls, exact uploaded
triangle-set/CPU oracle agreement; no whole-planet coverage/FPS acceptance.

Optional mapped atmosphere: docs/covered-sun-shadow-query-2026-11-13.md.
Shared shader/144B packet/owned pipeline, runtime-input exact GPU controls and
RHI opt-in replacement. Source bank/renderer identities and explicit caster
coverage required. FullRocket disabled-map fallback runs; no real-world caster
producer, ordinary activation or performance gain yet.

OFF ray-plane primary depth: docs/primary-ray-plane-depth-2026-11-13.md.
QA helper reconstructs viewport ray and derivative-plane distance; real RTX3060Ti
four-view zero/offset coverage exact, depth below0.125mm under unchanged2mm gate.
Six source/Naga/raw-evidence tests; not ordinary runtime or FPS acceptance.

Real-patch primary coverage: docs/terrain-primary-coverage-2026-11-13.md;
tools/terrain-primary-coverage-gpu.mjs. Planetary two-sided primitive restores
4225underside pixels, other sampled view/static buffers unchanged. Depth2mm gate
still fails up to3.949mm; no precision/default/FPS acceptance.

Explicit planet primary material: `docs/planet-primary-material-2026-11-13.md`.
Implementation: `shaders/webgpu/rigid-primary.mjs`, `rhi/rigid-primary-pass.mjs`,
`rhi/webgpu.js`, `engine/render/terrain-primary-layer.mjs`; exact128/129 decode
and shared-depth owner routing. Static default GPU bytes preserved, actual
planet GPU/whole-Rocket material boundary fix retained in versioned archives.
Coverage, ordinary FPS and default rollout remain open. Disposal refused-fence
retention/retry now has seven host tests: docs/rhi-fence-retirement-2026-11-13.md;
12upload-error retirement controls now pass too; actual device loss remains open.

OFF actor plateau trace bound: `shaders/webgpu/actor-plateau-trace.mjs` preserves
field and marcher, admits only both-active broad supports plus whole opaque
actor rectangle and existing directional reach/rate guards. GPU-control driver
`tools/actor-plateau-gpu.mjs` and fixture/checker `tools/actor-plateau-probe.mjs`
pin actual source/data and require nontrivial observed branch/fallback/rate
contracts. Current QA rows are96B, with real height contrast/write markers;
derived control directions recompute CPU domains (gpuCertified=false), never
reuse zero-direction bounds. `docs/actor-plateau-controls-protocol-2026-11-13.md`:tests/Naga,
CPU preparation archive only, NO GPU execution/root/image/cost/default acceptance.

Actual aerial reuse receipts: `shaders/webgpu/aerial-volume-diagnostic.mjs`,
`tools/helpers/aerial-volume-snapshot.mjs` and `aerial-volume-snapshot-analysis.mjs`.
Real resolve branch output plus pass-boundary resource copies; exact hashes,
strides, eye ROI and write-marker checks. Five RTX frames and independent CPU
archive replay: all demanded nodes valid, only sampled-mask fallback. Evidence
`docs/aerial-volume-reuse-result-2026-11-13.md`. This is diagnostic-only, not cost,
quality, ordinary FPS or production qualification; preserve original fallback.

Aerial RGB repair: `shaders/webgpu/ray-aerial-field.js`+`rhi/webgpu-aerial-field.js`
pairedhorizontal S/valid+T texels, exactruntime source authentication, stable RGB
Beer correction/finitevalidation/onecanonicalfallback.69tests67PASS/2skips,
7actualNagaPASS; RTX2fieldpipelinescompile/30storagecasesPASS. Then12fullRHI
same-frame finite-primary HDR pairsPASS/rawreplay: `docs/aerial-rgb-rhi-result-2026-11-12.md`,
archive42e96b9b.../19.24MB. Finalimage/visibility/cost/defaultrelease OPEN;
no Rocket admission/deployed repair claim. Do not repeat completed HDRrun.

Post cache integration: `rhi/webgpu-pipelines.js`, `rhi/webgpu.js` pass the
session cache and own lifetime assertion to 3compute leaves; exact-code module
sharing in `rhi/webgpu-pipeline-cache.js` preserves cold common-tile validation.
55tests/ESM plus real RTX pipeline creation/reuse PASS, receipt under
`docs/evidence/post-session-cache-20261112/`, method/limits in
`docs/post-session-cache-2026-11-12.md`. Selectedmaine1cf050ed/deploy43215017634
SUCCESS/46tests/ESM/selectedRTXreuse, independent exact public HTTPS verified.
Not dispatch/image/FPS acceptance; no repeat delivery or Telegramtests.

Pending pipeline overflow: `rhi/webgpu-pipeline-cache.js` uses separate
device-local inFlight exact identity while retained LRU stays bounded; consumer
guards/layout lifetime include overflow, settlement and retirement clear it.
`docs/pipeline-overflow-sharing-2026-11-12.md`: 33research/22selected tests,
main715e99b0b/deploy43213006244 SUCCESS, independent exact public HTTPS verified.
No ordinary startup/FPS gain or persistent binary cache claim; no repeat deploy.

LODaltitude reference OFF: `engine/terrain/lod-altitude-reference-motion.mjs`,
`lod-packed-altitude-motion.mjs`;4Daffine reference of exactrealrational graph,
sameuploadedF32 admission, independentroundedVALUEenvelope.22CPUtestsPASS;
`docs/lod-transversality-2026-11-12.md`. No actualsourceerror/root/normal/GPUgate.

LODgrazing preparation OFF: `engine/terrain/lod-transversality.mjs` and
`lod-ray-motion-bounds.mjs`; conditionalE/(A-LB), wholeaffinerayinterval geometry.
16CPUtests/reviewPASS; canonicalrationalaltitude/terrain/sourceownership/root/
normal/GPU gates OPEN. `docs/lod-transversality-2026-11-12.md`; no runtime import.

Split GPU query OFF: `shaders/webgpu/relief-query-stages.mjs`, sharedlibrary
export in `tools/relief-field-gpu-probe.mjs`;4pipelinefamilies/5orderedpasses,
pointroleuniforms immutable,Work96B bound/statecontract. Actual5×2461exact,
missingcamera1094failclosed,11released;archivebc48fb1f/114938B. Timestampchecks
andlimits: `docs/relief-split-2026-11-12.md`, `tests/relief-split-evidence.test.mjs`.
Prepmax8.288s;4GPUtotals11.469..12.845ms/2461queriesNOTFPS. Nextadaptivewavefront
andthroughputgate, thenRHI/platformregistration; no runtime/defaultpromotion.

WholeGPUfield OFF: `shaders/webgpu/height-polynomial-bounds.mjs` +
`relief-field-bounds.mjs`; explicitfinite-angle/opaque-elision graph, allterms
and signeduniformerrorreserve, unknown/policychannels preserved. Actual9575
fields/64285componentsenclosed,12305scalarrecordsexact,archive46b87268/580944B.
COMPILEFAIL50s; removingallscalarreferencecalls still48s/2461exactbounds,
archive34d6c930/70013B. `docs/relief-field-gpu-2026-11-12.md` methods/invariants/
evidence/limits. NextsplitGPUphases+actualtimestamps BEFOREwholetraversal/RHI/FPS.

GPU parent ERP/height OFF: `shaders/webgpu/parent-coordinate-bounds.mjs` and
`parent-grid-bounds.mjs`; nonpolar/sign/wrapadmission, inheritedasinwidth reserve,
periodicERP/singlefine bilinear/8cornerblend+uniformerror. Actual1883bounds/
9415coordinates+heightsenclosed,579UNKNOWN;archive3375f25d/584959B.
Details/invariants/limits: `docs/parent-grid-gpu-2026-11-12.md`;
test `tests/parent-grid-gpu-evidence.test.mjs`. No fullfield/ray/RHI/FPSactivation.

GPU radial bounds OFF: `shaders/webgpu/radial-altitude-bounds.mjs` follows
canonicalcamera-relative rationalaltitude, keepscommonT invertical and adds
sourceconstruct/dot/FTZreserves. Wrapperownsadmission;unknownnotmiss. RTX12305
altitudesenclosed,finite recordsexact/12released;archiveeca7c185/243326B.
`point-mask-bounds.mjs` preparedCPU/sourceonly (4tests), NOTGPUqualified.
Method/evidence/limits: `docs/radial-gpu-bounds-2026-11-12.md`.
Stillparent/fine/composition/continuousfield/traversal/RHI/FPS; no runtimechange.

GPU point sampler OFF: `shaders/webgpu/point-grid-bounds.mjs` connects GPU
coordinateintervals/AHE1/extrema to roundedbilinearheight andsmoothstepweight.
Two sequentialsignedreserves withphysicaldomainreject, crossingunion(height,weight)
withoutside0, nooutputclamp. RTX3279bounds/16395enclosed/16400scalarrecordsexact,
5released. Archive749e9850/713084B; `tests/point-grid-gpu-evidence.test.mjs`.
Method/invariants/evidence/limits: `docs/point-grid-gpu-2026-11-12.md`.
Stillneed moat/parent/field/radial/traversal/fullRHI/FPS; no runtimeactivation.

GPU coordinate bounds OFF: `shaders/webgpu/f32-interval-core.mjs` supplies
normal/zero outward arithmetic; `point-coordinate-bounds.mjs` propagatesactual
frame/ray/time through explicitfiniteanglegraph. RTX2185bounded/1UNKNOWN/
10925enclosed,all10930scalarrecordsexact; archivee6d27cde/215420B.
Methods/invariants/evidence/limits: `docs/point-gpu-bounds-2026-11-12.md`;
tests `tests/point-gpu-bounds-evidence.test.mjs`. Nextgrid/height/field/traversal,
notruntime/FPSacceptance. Validatebothintervals; UNKNOWNnevermeansmiss.

GPU extrema OFF: `engine/world/height-envelope-gpu-packet.mjs` builds AHE1
immutable-generation sidecars; `shaders/webgpu/height-envelope-query.mjs` queries
half-open texelrects withwrap/edgeextension/globalfallback. Actual1036queries/
21.49MB/4released, archive6414e89/53342B;25focusedtests. Details/method/invariants
and openRHI/interval/traversal/FPS gates: `docs/height-envelope-query-2026-11-12.md`.
41queriesbudget4096fallback, notuniformlogcost. No runtime/default/deploychange.

Point supportcrossing: boundPointGridValues option supportCrossings=true opt-in
clips only after originalrectcertificate; unions insideheight/weight withoutside0,
no clamp/naivefinalheight shortcut. ComposedpointSupportPolicy preservesfalse
default. docs/point-support-boundary-2026-11-12.md. ActualGPU9460:975samples,
39contexts/realactorcamera+negativegrid,4buffers/0errors. Archived69cf5e9/46301B.
23tests; CPU273raysUNKNOWN but34944->18803queries/no budgetexhaustion.283atan2
zero-domain leaves remain; WGSL normal-y limitation forbids silently removing
guard. Next explicit portable zero-angle shader graph. No frame/FPS/defaultclaim.

Affine segment model: engine/world/affine-ray-vertical-envelope.mjs;
radial/composed affineVertical optionfalse bydefault, sharedt retained with
16/32event+explicitFTZ/cross-term reserves. ComposedheightPolynomial also opt-in,
signed[-.25,1.25]weights neverclipped. docs/affine-relief-envelope-2026-11-12.md.
12305retainedRTXaltitudes enclosed/2457narrower,9575fullfields/577newcontexts;
35CPUtests/defaultshistoricalexact.273raysstillUNKNOWN/34944queries. NEXT camera
supportcrossing/atan2zerodomains, notcapincrease. No runtime/GPU/FPSacceptance.

Visibilityloop fullRHI: docs/local-visibility-loop-rhi-2026-11-12.md; sameRHI
17580terminal0/29.912s,48RGBA+48finiteHDRexact,94800tri/two poses,168released.
OverallcostFAIL4states(0/1,2/0,2/1,2.5/0); no unchangedretry/default/deploy.
Archive13794678B/d088f615 retains initialsetup5068missingIIFE and correctedrun.
tools/helpers/output-hdr-capture.mjs observes actual outputbinding5; sourcepair
opt-inreuseEquivalentSource dedups withinrecord only, all4methodbuckets retained.
Reader local-visibility-loop-rhi-evidence.mjs preserves original+inclusivecost
gates. Next distinguish local substage vs unchanged transport/queue peaks.

Local visibility loops: shaders/webgpu/local-visibility-loop-source.mjs;
tools/lighting-leaf-compile-gpu.mjs strictAIR_LOCAL_VISIBILITY_LOOP=1 executes
18drycases/family; methodboundaries opt-in, legacycases unchanged. ActualDirect
95.398->37.689s andSpecular102.868->36.857s pipelineAPI; all scratchexact,
archivesa28eaa0c/84752fb4. tools/local-visibility-loop-evidence.mjs authenticates
savedrecipes/witnesses and family,15tests. docs/local-visibility-loop-2026-11-12.md.
OFF; realcharacter/terrain fullRHI/FPS/startup gates remain, notdeployed.

Opt-in opaque actor envelope: buildComposedReliefEnvelope(packet,
{opaqueActorElision:true}) shares existing immutable pyramids; exact[1,1]weight
and[0,0]mask bypass parent/camera only for the elided shader model.821contexts,
304newlybounded, retainedRTX scalarfield enclosed; all273raysstillUNKNOWN.
Default2461contexts/276outcomes unchanged. docs/opaque-actor-envelope-2026-11-11.md.
Compile diagnosis: docs/local-light-compile-closure-2026-11-11.md; actual
Directlocal141s/Specularlocal154s APIwalls, repeated visibility closures suspected,
not provedcompilerexpansion. Next loop candidate, no shader/defaultchange yet.

Opaque point-pair parent elision: shaders/webgpu/point-pair-parent-elision.mjs
is opt-in only. Tools point-pair-{elision,query}-gpu.mjs qualify scalar equality
and actual captured query replay. Archive 4814f8fb retains both scalar cost FAIL
and query cost PASS (-35.19% median); all field/128B records exact. See
docs/point-pair-parent-elision-2026-11-11.md. Full-RHI28308 completes820.757s:
all phase-matchedRGBA/HDR exact,12steady median/P95 improvements; horizon
89.457->41.353ms. Overall costFAIL:two comparability states and one warmmax.
StillOFF/no unchangedretry. tools/point-pair-rhi-evidence.mjs + CASarchive
46843cac preserve all547artifacts/119blobs and independent15tests; see
docs/point-pair-full-rhi-2026-11-11.md. Not browserFPS/startup/native acceptance.

Adaptive model classifier: engine/world/envelope-ray-classifier.mjs and tools/
relief-classifier-cpu.mjs; archive52255531:273real clippedintervals ALLunknown at
128queries, early parent-sign-domain gap. Fulltrace CPU replaytests and controls;
docs/relief-ray-classifier-2026-11-11.md. No completedGPU/FPSfix. CPUopt-in
height-polynomial-envelope.mjs admits signed weights with unweightedFTZ reserve;
docs/height-polynomial-envelope-2026-11-11.md; original7tests plus composed
retained-field checks above, no runtimeGPUqualification.

Composed relief: parent-grid-height-envelope.mjs + composed-relief-envelope.mjs
join all candidate numeric models over one immutable packet. Planet getGrid API
reuses readonlypyramids. tools/composed-relief-{probe,gpu,evidence}.mjs compares
actualplain globalReliefField and7components. Archivecd6938b8:6690enclosed/
5615unknown; signed/activeblend/source/raw controls (initial35d28110 lacksactiveblends). docs/composed-relief-
envelope-2026-11-11.md. No completedquery/GPUtraversal/FPS/production acceptance.

Parent geographic coordinates: engine/world/parent-ray-coordinate-envelope.mjs
follows canonical direction/latlon/ERP with worse-of asin and explicit supported
quadrants. tools/parent-coordinate-{probe,gpu,evidence}.mjs/archivee6b7ce81:
9415enclosed/2895unknown; fullsource/fixture/raw corruption tests. See docs/
parent-coordinate-envelope-2026-11-11.md. Unknown is notempty; no heights/FPSfix.

Radial altitude: engine/world/radial-altitude-envelope.mjs follows captured
camera-relative rational formula with F32 operation bounds. tools/radial-altitude-
{probe,gpu,evidence}.mjs retain real496BUBO and fullcanonicalshader. Archive
9bc4b206:12305enclosed/5unknown,275km/fullrange spans and discriminating controls.
docs/radial-altitude-envelope-2026-11-11.md. No parentERP/ray/FPS/runtime claim.

Actor moat mask: engine/world/point-actor-mask-envelope.mjs with outside-clamp/
length/smoothstep bounds; tools/point-actor-mask-{probe,gpu,evidence}.mjs use
exactcanonical coordinate/frame/mask functions. Archiveaa65126a:8215enclosed/
5unknown; control/source/fixture/corruption tests. docs/point-actor-mask-
2026-11-11.md. compositionAdmissible mandatory; no ray/FPS/runtime acceptance.

Point-grid values: engine/world/point-grid-value-envelope.mjs connects coordinate
rectangles to immutable height pyramids, two rounded mixes and smoothstep weights.
tools/point-coordinate-envelope-gpu.mjs opt-in AIR_POINT_SAMPLE_VALUES=1 retains
actualWGSL. Archiveb3caaebc:15020enclosed/1380unknown; independent raw/source/
schedule/corruption tests. docs/point-grid-values-2026-11-11.md. Support crossing
isunknown; compositionAdmissible=false forbids scalar input. No runtime/FPS fix.

Point coordinate bounds: engine/world/f32-coordinate-interval.mjs and
point-ray-coordinate-envelope.mjs; actual tools/point-coordinate-envelope-gpu.mjs
preserves capturedWGSL/frame/rays. Archivea8c7760f has10920enclosedsamples+
10unknowns, raw verifier/corruption tests. docs/point-coordinate-envelope-
2026-11-11.md. Sampled arithmetic only, no continuousray/FPS/production claim.

Rounded scalar height: engine/world/height-f32-envelope.mjs, narrow gamma64/S/
FTZmodel, gpuCertified=false. Actual tools/height-f32-envelope-gpu.mjs evaluates
518x4variants onRTX; archive4648ca9a rawoutputs+inputs+builder and independent
verifier. docs/height-f32-envelope-2026-11-11.md. Alloutputs enclosed, oldbounds
miss418. Upstreamnumeric+geographic ray-domain gates remain; no FPSfix/default.

Shared height-envelope foundation: engine/world/height-envelope.mjs immutable
minmaxpyramid +32corner weightedcomposition; planet-height-envelope.mjs maps
v1singlefine/v3/v4packetcomponents and polar endpoints.18tests including actual
capturedv4grids; docs/planet-height-envelope-2026-11-11.md. gpuCertified=false,
no runtime registration. Next WGSLrounding enclosure and geographicraydomains,
then actual273ray GPUfixture. Do not treat F64bounds as shadercertificates.

Actual relief ray samples: atmosphere-query-samples.mjs QAlogger, recordABI128B
and deterministic273actualrays; tools/atmosphere-query-replay-gpu.mjs isolates
samequery with capturedUBO/fullv4field. docs/atmosphere-query-samples-2026-11-11.md
archivea1f9e060: allsampledqueries unfinished1024cap, nostall; standalone exact
allrecords notjustmisses. Next heightenvelopes/completedreference; no appFPSfix.

Delivered atmosphere work: tools/helpers/atmosphere-query-counters.mjs (QA),
atmosphere-budget-hdr.mjs owns same-input instrumented replay+fourlayerreadback.
docs/atmosphere-query-attribution-2026-11-11.md/archive1365fe19:HDRexact,
174572terrainSunqueries each1024steps=178.76Miterations; localcert0. Raw
counter/source/HDR verifier with corruption tests. Not time/exclusivecausality/
FPSfix. Next overlap-domain/hierarchy investigation, no DEM/loopcap shortcuts.

Root query source/GPU proof: character-root-uniform.mjs (OFF), guarded canonical
slab and untouched traversal; docs/character-root-query-2026-11-11.md. Actual
RTX/Dawn13956 eightstates/7608records exact/full94800tri/twoCPUrefitposes,
archive3806106a. Raw source/input/output verifier and negative corruption tests.
Independent review: base/escape cases do not discriminate guard execution;
empty metadata is not empty binding. No RHI/cost/native/actualGPUrefit claim.
Follow-up: different-bounds mutation catches278falsemisses/archive2acfc333.
Actual sameRHI11544 all48RGBAexact/117released, but threeP95FAIL up14.55%/
no medianwin; archivecded1720. OFF/no unchangedretry. Native/GPUrefit remains
unqualified. Next ordinary-world atmosphere horizon cost, not root rewrites.

Exact root uniform-view preflight: docs/character-root-uniform-preflight-2026-11-11.md.
Dawn/D3D12 samebuffer storageRO+uniform32B at0/525056 withGPUwrite->read passes
four rawword cases. Archivefbf95918; only alias/coherence legality, not float
slab/BVH/refit/fullRHI/perf. No renderer activation; group/alignment admission open.

Character packed-read experiment: character-shadow-packed-read.mjs explicitOFF
builder, short/tail admission and scalar fallback. docs/character-shadow-packed-read-
2026-11-11.md/archivee6764e79:20Naga/48RGBAexact but oneP95FAIL/no median win.
No registration/default/producer changes or hardware-load-count claim.

Same-RHI pipeline-only QA control now executed:10956 all48RGBAexact/117released,
twoP95gates stillFAIL. docs/local-shadow-one-rhi-2026-11-11.md/archive6f720038.
No default promotion/retry; investigate actual traversal/data access instead.

Nested pipeline attribution now qualifies648records with actual moduleSHA/
entry/constants map: local lighting is largest constituent, unchanged expand
pipeline also has counter drift. docs/local-shadow-nsight-2026-11-11.md,
archiveb7424e96. Next samephysicalresource QA, not relaxed cost gates or another
identical capture. No production/runtime improvement claimed.

Execution attribution: docs/local-shadow-nsight-2026-11-11.md. QA-only
profilePassLabels +profile-local-shadow.ps1 reuse exact shared owned-profiler-job
guard. Actual108records/both roles; scoreboard indicates memory-latency/scheduling
investigation, not causal location/occupancy/FPS proof. Archivec0868bb0; local
trace8b4d3cca retained for source-PC/pipeline inspection. No default deployment.

Latest method specialization: docs/local-shadow-method-2026-11-11.md.
Isolatedde60e1674 local-shadow-method.js folds only selected method branches,
F32 cache buckets preserve exact2.5 asymmetry.11newCPU/20Naga PASS. GPU13276
one COMBINED source6.013s/8exact64record dry analytic outputs vs authenticated
archived reference, archive56257B/9e3826ab. No extra passes/default activation;
Later Direct kernel29068 and wetkernel25264 are exact against fresh baselines,
6.044s/12.669s specialized vs96.899s/304.195s canonical serial observations.
Host candidatece72912ec has17mock lifecycle tests and initial analytic Lab
fullRHI PASS; all-method14056 has48exact frames BUT twoP95 failures, OFF.
See docs/local-shadow-full-rhi-2026-11-11.md. Dead-source cleanup02eb36aaa
removes680unused bytes without live math/ABI changes;24focused/20Naga PASS,
25536 has48exact frames BUT twoP95 failures, stillOFF. Raw archive3c9db319 and
docs/local-shadow-live-code-2026-11-11.md retain methods, invariants and limits.
No unchanged retries; next execution attribution, not text-only variations.
Ordinary browser/Earth/Rocket/wet fullframe/native/default activation stay OPEN.
Generic wet local-split owner6444 FAILED600second deadline before execution;
docs/evidence/local-emitter-wet-timeout-20261111 pins raw failure3209c209.
Do not repeat unchanged or mistake dry kernel parity for wet acceptance.

Latest local-light split candidate: docs/local-emitter-stage-split-2026-11-11.md.
Isolatedee4672b6a ray-lighting-stage-builder.js exports explicit
splitLocalEmitterStages (base/headlamp/line, unchanged F32 ABI/defaults).
tools/helpers/local-emitter-execution.mjs executes actual compiled kernels;
tests/local-emitter-execution-evidence.test.mjs authenticates10complete64record
byte-exact dry384B pairs, positive lamps/sphere shadows and unchanged fields.
Archive22068B/f312ec65. Wet/Direct/real-host cost/images/native still OPEN;
NOT enabled in production. No unchanged dry/compile retry.
Latest exact-zero and quadrature results supersede old pending descriptions
below: docs/sky-camera-zero-protocol-2026-11-11.md and
docs/atmosphere-quadrature-reuse-2026-11-11.md. Both cost gates FAILED/OFF.

Per-view solar candidate: docs/camera-solar-metadata-2026-11-11.md. Isolated
camera-solar-metadata checkout keeps exact OD math, separate16B/view and unchanged
496B FrameUBO. HistoricaleagerV1 has72HDR/RGBAexact but3groundcostgatesFAIL.
Root camera-solar-rhi-pair helper changes only directPrepare/producer, preserving
delivered atmosphere budget. Solar-witness audit35,759rays/zero useful witnesses
is rejected; tracked raw21file archive retains that result. No promotion/FPSclaim.
Primary-miss v2 now fixes eager ground regression with exact72HDR/RGBAcohorts;
31.261->7.209ms sky/2.818->2.818ground,12skip+24cached paths. NoonhorizonP95
FAIL1.2247, OFF. Raw256340B/0f3603d4, fullsuite3593PASS82skip. Do not use longer
QA population to overwrite failed transient evidence; no browser/native claim.
V3 cost gate keeps same16B ABI and original fallback, encodes no added GPU passes
outside grazing domain. All12medians<=baseline/all72HDR/RGBAexact, but two disabled
P95FAILs; OFF. Raw249776B/6c9ccc37, fullsuite3602PASS82skip. Existing exactzero
Sun-source draft is a simpler UNQUALIFIED nextalternative, not deployed work.

Atmosphere budget: isolated94a0c4166 shared query-budget builder, RHIdefaultOFF;
tools/helpers/atmosphere-budget-hdr.mjs captures same-input privateHDR pairs,
tools/atmosphere-budget-evidence.mjs independently checks rawHDR/timestamps.
docs/atmosphere-query-budget-2026-11-11.md owns12exactHDR/finalframes and
336.658->2.818ms target/all12fullframeABBAAB medianP95PASS. Historicalsequential
skyFAIL/2componenttimestampfailures retained. Selectedde51440cd opts ordinary
dryrelief Earth/Rocket in, nativeexportsharesbuilder; deploy43010008247SUCCESS,
public/LAN exact13files verified. atmosphere-admission-delivery-2026-11-11.md.
No ordinary-browser/nativeGPU acceptance or100FPSclaim.
Stars: tools/stellar-storage-gpu.mjs + analyze-stellar-storage.mjs distinguish
actualhalfstorage from cameraexposure. docs/stellar-storage-2026-11-11.md owns
tracked29044B rawarchive, stageRTZ/filter classifications, originalfailedRNE
report and remainingordinaryorbitcamera gate. No starboost/nativeparityclaim.

HorizonSun: tools/helpers/rocket-sun-elevation-sweep.mjs + ordinary RHI flags,
tools/rocket-sun-elevation-evidence.mjs + compare-rocket-sun-captures.mjs.
docs/rocket-horizon-sun-cost-2026-11-11.md owns330ms repro (327atmosphere),
failed-progress/policy cases and rejected actor-local377ms candidate. New
raw-archive tests authenticate fullinputs/images/costfailures. No releasefix.

Near-ground Rocket: tools/helpers/rocket-near-ground-fixture.mjs moves camera
before real residency; tools/rocket-near-ground-evidence.mjs checks marker,
clearance, data and full-view evidence. docs/rocket-near-ground-2026-11-11.md
owns source/raw capture,18focused tests and limits.6.226..14.549ms at512x320
does not reproduce user3FPS. Ownership-only52cc1c2e5 deployed42992128351;
exact public/LAN delivery receipts in character-fallback-release-20261111.

FullRHIcharacter: tools/lab-character-specular-rhi-gpu.mjs plusactual lab/pose
input and boundedlocaltexture adapter. rhi/character-pass.js nowowns fallback
textures;4x8Bleak fixed. docs/lab-character-specular-rhi-2026-11-11.md ownspinned
3runs/48exactframes/212released/failedcharcostgate. Receiver-loopqueryZ1defaultOFF;
nextnear-groundWorld attribution, not rerunninglab unchanged. No3FPSclaim.

Fullcharacter Specularquery witness: tools/specular-character-shadow-gpu.mjs,
manifest-derived tools/helpers/specular-character-shadow-input.mjs and separate
specular-character-shadow-evidence.mjs verifier. docs/specular-character-shadow-2026-11-11.md
owns23exactcontinuationstates/fullBVH/positiveconsumption/57animatedreceiverchanges.
Localcorrectness only; fullRHI/perf/browser/native gatesremain. No runtimechange.

Portable Specularflags: guardedunusedwaterSurface17 removal onlyinQuery/Local,
owner-local WeakMapscene groups preserveeye/relief snapshots; genericoptional
scene resolver. docs/rocket-specular-portable-flags-2026-11-11.md owns actualv7
device8,60canonicalRGBAexact andall10median/P95PASS. OFF; no browser3FPSfix or
character/positiveocclusion/nativequalification. Historicalv6failure follows.

External Specularflags: ray-specular-shadow-batch-builder.js nowkeeps384B and
fourcanonicalpipelineidentities, isolatedRHI onlyQuery/Localextraarena. Actual
external-v6-layout-rejected failed9buffersvsdevice8; no FPSresult/promotion.
docs/rocket-specular-external-flags-2026-11-11.md owns source/cache/Naga tests,
rawfailure/cleanup and admissionguard. Needportablebindingbudget before rerun.

Single-dispatch Specularbatch: ray-specular-shadow-batch-builder.js produces
historical6stages/576B/direct45lanes; isolatedRHI dynamicZ API validates beforeGPUmutation.
docs/rocket-specular-shadow-batch-2026-11-11.md owns actualretained-v5/60exact
images/10medianpasses/oneP95failure. OFF; nextstablecontinuation/optionalarena.

Same-device Specular ABBAAB: tools/helpers/retained-pair-lease.mjs keeps official
exclusive sessions through QA-only2factory/1device/sharedcache adapter; logical
budget and actual release checked. tools/rocket-specular-retained-evidence.mjs
and retained-v4 capture authenticate84samples/role/state,124wordstaging and60
canonicalRGBA. Hard8+9.82%/hard4+8.30% stillFAIL5%; nexteligiblequeryreduction.
docs/rocket-specular-retained-pair-2026-11-11.md owns details/limits; no promotion.

Specular local-query decomposition: ray-specular-shadow-query-builder.js,
isolated QA RHI448B records, optional emitter dispatchmask and separate evidence
admission. docs/rocket-specular-shadow-query-2026-11-11.md records sharedtail
5.533squery/439mslocal, tenEXACTactiveimages and+28.79%cost rejection. DefaultOFF;
V3 demand omission captures fourthowner4848, stillhard6.32%/idleP95 8.82%reject;
analyticcostgap shrinks3.50%/1.32%. AllGPUownersclosed, no promotion/3FPSclaim.

Opt-in progressive/emitter publication: docs/progressive-emitter-publication-2026-11-16.md.
Factory publishCore captures complete current-bank fallback at real boundary;
host skips resolver during preview.44mockedGPU lifecycle tests, no GPU/FPS or
default activation. Prior local-emitter cost rejection remains authoritative.

Rocket progressive startup: app shouldUseProgressiveCore ordinaryRocket route,
existing specialized/adaptivefieldpolicy unchanged. Pairpreference REJECTED by
canonicalactorfallbackcost despiteexactimages; optionalAPI remainsroot-only.
Preview/fullGPU evidence and limits: docs/rocket-pair-bootstrap-2026-11-11.md.

Ordinary async Rocket bank migration: tools/rocket-rhi-frame-gpu.mjs opt-in,
separate validateRocketSourceMigrationCapture and retainedraw8089frame test.
docs/rocket-source-migration-2026-11-11.md records actualcommit/outputparity,
two costlysourcebanks, evidencecodec and unactivated narrowbootstrap nextgate.

Rocket host lifecycle: tools/rocket-camera-lifecycle-profile.mjs runs actualLAN
camera source feedback, paired with retainedreceipt test. Independent exposure
host call-count tests execute realapp snippets. Scope/limits/next migration gate:
docs/rocket-host-lifecycle-2026-11-11.md. Neither establishes a browser3FPS fix.

Rocket UI lighting subset: tools/helpers/rocket-ui-lighting-profile.mjs parses
actual HTML/registry; isolated RHI flag +separate verifier/raw GPUcapture tests.
docs/rocket-ui-lighting-profile-2026-11-11.md:3views,169source identities,
parentCAS, no browser3FPS reproduction/fullsettings/streaming acceptance.

Explicit local scene report: `env/browser/scene-diagnostics.js`, app capture and
`rhi/webgpu.js::getEncodedViewUniforms`. Last CPU staging bits, existing statuses
and perf only; no automatic export/GPU readback/profiling. Three focused test
files and limits: docs/scene-diagnostics-export-2026-11-11.md. Not a 3FPS fix.

Local query write ownership: isolated40fbe4cbb shader producer/reducer writes,
`tools/rocket-camera-paired-evidence.mjs` six-state ABBAAB; actual poison and
paired captures in `docs/rocket-query-write-ownership-2026-11-11.md`. CPU lifecycle
audit is source-only. Both performance rejections stay explicit; no activation.

Dual-point Rocket reproduction: `tools/helpers/rocket-camera-relief-fixture.mjs`
and `tools/rocket-rhi-frame-gpu.mjs` opt-in camera residency; separate baseline/
candidate admission in `tools/rocket-camera-residency-evidence.mjs` and actual
capture tests. `docs/rocket-camera-residency-2026-11-11.md` retains real v4
window sources, heavy compile leaves and failed5% candidate gate. No activation.

Browser frame workload context: docs/browser-frame-world-context-2026-11-11.md.
env/browser/app.js ->presenter.js noteCpuFrame context/worldPhases; bounded owned
metadata and5CPUrings, scrollable debug panel, read-only snapshotActive API.
No extra clocks/context work with profiling off. Source/DOM tests, not FPS fix.

Tail cost attribution: docs/relief-primary-tail-diagnostics-2026-11-11.md.
Rawtimestamp decoder +3phase RHI diagnostic isolates advance2.228ms vsfinish.066.
Camera continuation isolated/defaultOFF: onequantum gain,3xcompile; notpromoted.
Browser equivalence audit docs/rocket-browser-attribution-gaps-2026-11-11.md:
actualcohort/viewport/settings/worldcost unknown, no browser3FPS acceptance.

Real-RHI primary tails: docs/relief-primary-tail-rhi-2026-11-11.md.
shaders/webgpu/relief-primary-tail.mjs: seed/prepare/advance/finish, compact queue,
canonical scene/material reconstruction. QA hook executes full RHI;3finalframes
exactreference/repeat, but horizon9.568vs8.061ms slower. Singleprepare no gain;
no ordinary/native activation.27tests/raw-source+image archives retain rejection.

Seed arithmetic repair: docs/relief-root-seed-context-2026-11-11.md.
Shared seedReliefRoot keeps initialization+first canonical loop together;
GPU originalfield finalroots exactlymatch extendedscalar, realretry at45/46.
No RHI/native activation or browserFPS proof. Parent gateFAIL retained. Raw
context/retry archives and15tests identify necessary arithmetic boundaries.

Inactive root continuation: docs/relief-root-continuation-2026-11-11.md.
shaders/webgpu/relief-root-continuation.mjs appends96B explicit pending state;
actualGPU restores7168hits in both variants, residual gatePASS but distance gate
FAIL. No production tail queue/resource pinning/full-frame or FPS acceptance.
Retained failed attempts and authenticated readbacks; no runtime activation.

Primary terrain completion bug: docs/rocket-primary-budget-2026-11-11.md.
Counters isolate931horizon rays at1024. Default-OFF shared-parent candidate0fe1
passes paired cost but fails image and final4root misses. Actual larger-budget
scalar control diagnoses516oldmisses; no promotion. Continue with explicit root
completion/continuation, not geometry downgrades or blanket budget increases.

Off-thread photo atlas: docs/planet-photo-worker-2026-11-11.md.
env/browser/planet-detail-compositor-{port,worker}.mjs + host exact16row compose;
hashed build/manifest/release verification. Full1024x1024 byte-parity and actual
compiled worker execution through Node adapter; ordinary browser FPS still OPEN.

Rocket horizon/photo CPU attribution: docs/rocket-view-and-imagery-cost-2026-11-11.md.
Actual RHI three directions, primary horizon4.653ms vs.328down at512x320.
Synthetic photo compositor240-358ms active/publication across64batches; not3FPS
causation. Raw authenticated archives and separate GPU/CPU scope checks retained.

Local query compile candidate: docs/rocket-local-query-candidate-2026-11-11.md.
Isolated branch codex/rocket-local-shadow-compile/4352b60ba; no game activation.
9module RHI/240B tile + packed per-view masks/depths + canonical body-noop elision.
Expanded10state GPU images match, including three-sample lines. Paired same-device
ABBAAB gates still FAIL: a682 lit P95+9.1%,4352 idle P95+10.5%. Authenticated
captures and18tests retain rejection. Never publish it as a 3FPS fix or copy whole selected RHI
over research sky/optics work.

Rocket full production RHI: docs/rocket-full-rhi-profile-2026-11-11.md.
New host/probe/evidence verifier retains168source snapshots, complete rigid/
output/post/blit path and actual image controls. GPU6.5536ms median/7.0124P95
at512x320, zero recurring allocation/image uploads; NOT browser3FPS closure.
DirectLighting42.751s/SpecularLighting45.033s/Solar24.260s pipeline startup
operations identified. All jobs terminal; no runtime change/redeploy this turn.

Rocket world CPU/cache: docs/rocket-world-cpu-cache-2026-11-11.md.
Shared engine/world.js IO sampler preserves 100ms refresh despite rotational
basis roundoff; genuine scale/jump/turn/projection changes invalidate it.
Raw before/after terrain-identical CPU receipts and authenticated historical
source inverse retained. Selected261b0b2b; delivery receipt separate, 3FPS open.

Idle Rocket attribution: docs/rocket-idle-attribution-2026-11-11.md.
tools/rocket-idle-cpu-profile.mjs +rawCPU evidence; authoredpad profile fixture,
partialfailedGPU archive/verifier. CPU~.12ms and partialcore~5.87ms doNOTresolve
reported3FPS. Actualwholeframe/latepasses/residency remain next; no deploy.

Delivery of shared support runtime9d98a68ad: public+LAN4173 exactcleanCI bytes
verified; Deploy42901197427 SUCCESS. Receipts docs/evidence/global-support-
integration-20261111. ActualRocket3FPS remainsOPEN; no unchanged redeploy needed.

Shared support runtime/Rocket routing: docs/global-support-host-integration-2026-11-10.md.
BrowserRHI guards defaulttrue globalSupportStep perbank, native registers same
ESM (ordinarynativeoverviewunchanged). Controlled8GPUroots+mutant retained;
selected9d98a68ad sources matchactualcostcapsule; fulltests/Cargo pass. Rocket
drysourceadmission nowsharesEarth, immutablepadcontacts retained. Reported3FPS
isOPEN until measured; release/publicdelivery distinct from sourcequalification.

Global support step candidate: docs/global-support-step-2026-11-10.md.
shaders/webgpu/global-support-step.mjs +manifestoptin, toolsalias samebody;
existing global mixedfield bound can safely outstep localreach for f>0.05.
Twoactualpaired scopes: Solaronly<5%gate/CLOSED; allgraph12.08/14.13%coregain,
112physical equalities/fullarchives pertrial. DefaultOFF, no hosts/forwarding
or deployment. Rootresearch/selectedbox-normal mismatch must not be repinned.

Current Solar root state: docs/current-solar-root-state-2026-11-10.md.
Actual two pixels/24volume events per cohort:22intervalmiss,2budgetexit1024,
NOlast-stepstagnation; final step is support-distance-limited1.573m. Samebuffer
tail,84physical comparisons exact, fullsource/data/images/counters retained.
13focusedtests/Naga pass. Next actual supportbranch/geometry proof then cost;
no runtime/daytimeFPS improvement, budgetcut or oldshellprefix retry.

Current Solar work attribution: docs/current-solar-work-2026-11-10.md.
Tools-only separate64B integer buffer, explicit ninth storagebinding (not normal
engineABI).84physical comparisons exact, actualv3 scoped rootcounts/hotpixels.
Fullpacket/images/counters archive retained; the subsequent targeted capture
above now qualifies return/state. Not GPU timing or FPS evidence.

Rejected solar shell demand: docs/solar-shell-demand-rejected-2026-11-10.md.
Identical canonical shell prefix preserves resident terrain, but genuinev3
paired daytime cores regress17-18%.512raw timestamps/sourcepairs retained;
large physical readbacks omitted. Tools-only CLOSED, no runtime/deploy change.

Shared zero-source runtime: docs/sunless-runtime-integration-2026-11-10.md.
Browser/native register one policy; scalar extinction preserved. Fullroot/
selected/Cargo pass,12actualselected source matches, clean3eefe06a5 LAN verified.
Deploy42887288803 SUCCESS; publicHTTPS exactbytes verified. Ordinary image/FPS
acceptance remains separate.

Zero-source atmosphere: docs/sunless-atmosphere-2026-11-10.md. Pure shared
postassembly scalar candidate retains RGB extinction, skips12solar queries when
sourcepower0. Genuinev3 cores -17.96/-17.67%, enabled nonregression/224framebuffer
equalities/1024rawtimings qualified. Superseded by shared integration above;
not daytimeFPS.

Published-source planet cost: docs/planet-rgb-profile-2026-11-10.md. Archived
queued raw timestamps distinguish complete frozen core from individual stage
medians and API compile wall times. Not an optimization, moving-scene FPS,
Metal qualification or a reason to rerun closed cooperative secondary variants.

RGB atmosphere runtime: docs/atmosphere-rgb-integration-2026-11-10.md. Common
browser/native provider, paired query/late raster consumers, no new buffers.
Selected actual sky/217late pixel GPU controls pass. No original-user image/
Metal/whole-game FPS acceptance; publication separately recorded.

Disabled Sun source: docs/solar-source-toggle-2026-11-10.md. Browser/native
packet power gates at enable>0.5 without changing WGSL or extinction. Actual
scalar/resolved/cooperative GPU controls and reversible authored settings;
not a diagnosis of Sun-enabled daytime stars. Publication/image gates separate.

HDR sharpen anti-ringing: docs/sharpen-local-range-2026-11-10.md. Default35%
post kernel produced black rims from FINITE radiance beforeAA; localHDRclamp
reuses4taps. Fullpost->blit16GPUcases pass; originaluserA/B remains separate.

Ordinary DOF rejection: docs/ordinary-dof-coverage-2026-11-10.md. Zero coverage
must not fetch/multiply radiance.12GPU helpercases,6finiteRGBexact; researchonly.
UpdateduserSunrim stillOPEN/DOFunknown; emptynearSun controls do not close it.

Bright presentation: docs/bright-source-presentation-2026-11-10.md. Sharedblit
bounds F16 beforeAA/cubic; controlledinfiniteinput darkring removed,12validGPU
framesexact. User4173Sun/lamps and daytime stars need ordinaryview acceptance.

Secondary-origin shared host: docs/secondary-origin-host-2026-11-10.md.
Common pruned graph module feeds strict opt-in browser banks and isolated native
exports; same ABI/stages, ordinary defaultsOFF. Actual twoexportsourcecomparison
and42Naga modules are not new hostGPU/frame/FPS acceptance or daystars fix.

Wet air ownership: docs/secondary-water-air-2026-11-10.md. Underwater finite
parents no longer acquire air in candidate. TenGPU sky/Beer/Fresnel cases,
8independent attenuation checks; not actual geometric water/fullframe/FPS.
Ordered airsegments and glass-to-water transmission remain next; runtimeOFF.

Secondary Glass air qualification: docs/secondary-glass-air-2026-11-10.md.
Actual compact8case GPU matches relocated-camera reference; full5stage QA
Earth-air Glass preserves geometry/weights/depth with1198RGB changes. QA2km,
NOT production200km/water/FPS. Corrections precede optics; default remainsOFF.
Render-validation entry is concise; dated ledger preserves prior knowledge.

Real point secondary sky/glass candidate: docs/secondary-origin-point-frame-2026-11-10.md.
Drycore realv3+2.35/2.63%cost, Gbuffer/litbase exact, reflected/finalHDR corrected.
Distinct deferred image readbacks and bounded error reporting fixed diagnostics.
Finiteglass compact/full864guards+Naga; default/host/glass-water GPU stillOPEN.

Secondary sky correction candidate: docs/secondary-sky-origin-2026-11-10.md.
Post-assembly continuation origin/Sun/air routing; primary source untouched.
Fiveactual sphere/box GPUcases exact to relocatedcamera reference. RuntimeOFF;
realterrain/watersegment/fullframe/cost acceptance stillOPEN.

Manual camera: docs/manual-exposure-2026-11-10.md. AutoISO OFF now fixes ISO100
instead of multiplying aperture gain twice; f/5.6->f/2.8 yields4x, not16x.
Actual app-branch tests; this does not close daytime-star/native/image gates.

Actual point cost/candidate: docs/actual-point-cost-2026-11-10.md. Real shared
loader v3/4m resident mesh core17.760ms at512x320; Solar8.126/Expand4.063ms.
Exact4x4 statistics GPU trailer preserves729field queries, not full-frame/FPS
acceptance. Strict logical CPU packets unchanged; candidate/game defaults off.

Larger camera/source audit: docs/ordinary-regional-frame-cost-2026-11-10.md.
512x320 close view has63711reflective primaries/5.472ms controlled core, NOT game
FPS.23tile-major diagnosticpasses, last-tile scratch scope explicit. LAN point
metadata ready but filefixture404: actual point fetch/schema integration NEXT.

Current source cost: docs/regional-frame-cost-2026-11-10.md. Paced timing was
not stationary even after4warmups; queued frozen profiling retains48pairs and
raw nested timestamps. Resident2.425ms/P902.818ms at256x192, NOT gameFPS.
No production renderer change or deployment. Representative camera/size NEXT.

Coarse startup mapping: docs/regional-coarse-startup-2026-11-10.md. Browser
ordinary policy reuses regional-v1 for strict overview data; world selector and
shader source unchanged. Fine errors propagate, not silent coarse fallback.
Actual169height samples equal full/overview; no full-frame/FPS claim.
Public/local f6d511377 verified, Deploy42817544269 SUCCESS; no redeploy needed.

Selected regional runtime/release: docs/regional-selected-gpu-release-2026-11-10.md.
Mainf126b3782 admits strict fine-v1 on dry Earth. Selected-only actual GPU42
buffers equal authenticated prior full-reference output; NOT selected-full
execution/FPS. Fullselected A/B deadline FAILED; no unchanged heavy rerun.
Explicit source root, expected commit and source/contract authentication are
implemented in tools/helpers/regional-{source-root,host-evidence,reference-capture}.mjs.
Local/publicHTTPS f126b3782 independently verified; Deploy42815459273 SUCCESS.
Never repeat that completed deploy or send extra Telegram network-test cards.

Regional primary/reflection frame: docs/regional-reflection-frame-2026-11-10.md.
84exact real Gbuffer/HDR comparisons,3342active reflections,933unmasked fine
ground hits; ON/OFF/omission controls. SpecularSolarcompile193->10.9s, but
residentGPUmedianunchanged. Selected-main/native profile/ordinary release next.

Shared regional integration: docs/regional-runtime-integration-2026-11-10.md.
One canonical shader and world validator, browser/native registration, shared
manifest/RHI source banks with aerial reuse. Source/Naga/lifecycle coverage;
ordinary owner/default/native profile and public delivery remain OPEN.

Regional compile: docs/regional-relief-compile-2026-11-10.md. Proper parent-v1
with602fine, not overview-only.32exact frames+169exact GPU samples/49fine
witnesses; four Direct cost budgets pass, stagecompile~1-4s vs7-47s. Research
only: shared regional-v1 cohort/default/native/full-frame activation stillOPEN.
Overview-only fake speedup retained as rejected negativecontrol; schema mandatory.

Default local traversal: docs/default-local-segment-2026-11-10.md. Ordinary
five-stage16B Direct, only local shader changes;32full buffers exact and4cost
modes pass. Compile29.4->48.6s FAILSstartup intent; point/line GPU stillOPEN.
No production activation. Unlike older querygraph, no18stage/464B scratch cost.

Daylight stellar radiometry: docs/stellar-radiometry-2026-11-10.md. Shared runtime
source provider for WebGPU/native export, no day/altitude mask. Actual GPU day
contrast0 vs old89/116; night17/orbit19levels retained, scalar/resolved agreement.
Raw historical factories/pins preserved. Selected delivery needs its own record;
isolated sky proof is not full-game FPS or native-window acceptance.

Finite local relief traversal: docs/direct-local-segment-2026-11-10.md. Explicit
research pass keeps natural steps/interpolation, stops after first step past
emitter, never changes Sun/Sky cutoff.56full exact outputs/26624shadow decisions,
3520exactblocking roots; original cost stillfailsanalytic/off. Version1ETOPOonly,
line32protocol inherited/point tiers open; NOT runtime activation or deployment.
Failed300s multicall QA retained; corrected one-call data-expanded matrix passed.

Empty local phases: docs/direct-query-phases-2026-11-10.md. Explicit shared
compiler pass preserves all18modules/464B ABI and removes impossible body phases,
19->18 /59->50schedule.56full exact outputs plus NEW26local positives/6controls,
actual command/timestamp and near-source poison receipts. Cost STILL FAILS3modes;
not runtime-factory integration, default activation, deployment or gameFPS proof.

Primary/Sun query initialization: docs/direct-query-storage-2026-11-10.md. Shared
runtime factory applies A+B; no physical ABI/sample changes.3actualGPUjobs cover
full56/Sun21/Sky15+12negatives, NaNdata and small-radius/atmosphere boundaries;
local32explicitlyinherited. Originalcost stillfails2modes. Next no-op phase/
barrier/coalescing audit; no production/native-window performance claim.

Local initialization compiler pass: docs/direct-query-initialization-2026-11-10.md.
Shared browser/native export removes180Bsource-level reset stores/pixel/emitter
without changing layout/math.56exactoriginal-comparison frames and near.04raw
state4+NaN68witnesses;26linepositives/6negatives. Original cost stillfails3modes,
no promotion. Next audit full query-array initialization and memory coalescing.

Inactive local queries: docs/direct-query-demand-2026-11-10.md. Actual uploaded
F32source state removes only body/character queries, never producer/reducer/
lighting.56exactviews+23lineRGBpositives/6negatives, all-local-off46->19commands.
Optional-ID allowlist and snapshotted full-occurrence masks preserve indirect
fallback. Shared browser/native-export metadata, nativewindow/defaultsOPEN;
no publishedFPSfix. Next audit producer clearing/storage traffic and total cost.

Bounded query depth: docs/direct-query-depth-2026-11-10.md. Unchanged WGSL/stage
order uses uploadedF32mode to reduce inactive Zlanes,49.18%fewer hard/analytic
launches on qualified owner.56exactframes+19lineF32positives/6negatives; shared
browser/native-export policy, defaultOFF/nativewindowOPEN. Generic owner copies
per-occurrence depths and retains correct indirect fallback; original cost gate
still OPEN, not gameFPS/default promotion or deployment acceptance.

Clear cost rejection: docs/direct-directional-cost-2026-11-10.md. Same-session
32exactoutputs;all4median budgets FAIL, Chrome retained/no isolated FPS claim.
tools/direct-transport-cost-ledger.mjs accounts static planner/schedules;1080p
prior clear126.5M/408.5M invocations,29MiB bounded scratch. Next demand/queue
work MUST preserve ambient/emission and local cursor release; host-only skip
of local stages is unsafe. No default/published runtime change.

Shared clear Direct: docs/direct-directional-composition-2026-11-10.md. Same
464B pool handles sky/local/directional/surface.18IDs/13modules,19/59dispatches;
browser/native isolated opt-in, defaults OFF.16exactframes/21scalarcases and
19negative controls; raw omission prefix witnesses. Ordinary startup/frame cost
and production promotion remain OPEN, not solved by module-count reduction.

Primary sky stages: docs/direct-sky-queries-2026-11-10.md. Exact canonical root
gather/body/resolve,464B records;15GPU sky cases/6bad schedules/16complete owner
outputs qualified. Default app/native integration and controlled FPS remain
OPEN; local/solar compile closures still dominate, no startup-fix deployment.

Dispatch/sky follow-up: docs/direct-shadow-dispatch-2026-11-10.md. Optional pixel
query organization has complete-owner exact GPU outputs; timing is ineligible
under heavy Chrome GPU contention. Rejected sky-radius shortcut removed again;
actual next boundary is atmospheric Sun-body queries vs density/scattering.
No new runtime defaults/deployment or NVIDIA startup fix.

Full Direct performance gate: docs/direct-shadow-frame-2026-11-10.md. Actual
Earth primary + all owner stages,32exact outputs/raw timestamps. Sampled queries
15.04ms vs4.75canonical: REJECTED, default stays OFF. Prepare/solar still compile
for tens of seconds. No NVIDIA startup fix or new production deployment.

Optional query host: docs/direct-shadow-query-host-2026-11-10.md. Browser/native
compile unique modules separately from repeated tile-major execution. Default
OFF; dry-only isolated export. Owner/export tests and Naga are not actual full
graph GPU cost, startup acceptance or production delivery.

Published sunrise follow-up: docs/sunrise-lighting-release-2026-11-10.md.
Runtimeb522636f7/Deploy42732286588 SUCCESS; independent public/local HTTPS and
public WASM hash verified. No automatic user-tab reload or duplicate deployment.
User-image, native parity, whole FPS and NVIDIA33% remain OPEN.

Sunrise feedback: docs/rocket-smoke-air-2026-11-10.md and
docs/exposure-black-tail-2026-11-10.md. Shared Rust source-air extinction;
relative black rejection in live browser's existing256sample/32B meter.
Actual WASM/GPU controls, not user-image or character/terrain GI acceptance.
Selected build/public delivery must be checked separately; NVIDIA33% remains open.

Shared local query graph: docs/direct-shadow-queries-2026-11-10.md. Five reusable
query lanes preserve canonical intersections and original emitter ordering,
readiness prevents unfinished visibility. Actual lit/unlit GPU words exact;
body/extra-emitter witnesses and six negative controls. Root-only factory,
not game-active; ordinary schedule/native export/producer-inclusive cost OPEN.

Rocket compile isolation: docs/rocket-compile-isolation-2026-11-10.md.
Tools-only owned75s subprocess deadline, exact stage transform assertions and
retained failed/duplicate/successful modules. Independent canonical query
compiles11.8s; ordinary DirectLighting/startup remains OPEN. Next boundary is
sample-query production/execution/reduction, not weaker relief or shadow math.
27focused tests PASS; no shader/default/main-runtime change in this milestone.

Lit persistent smoke +fuller grass: docs/rocket-smoke-fuller-grass-2026-11-10.md.
Shared Rust/WASM snapshot light policy, bounded90s cloud coarsening, Beer kernel
coverage and native finite-light packet/profile. Dense grass actual dimensions
increase under fixed caps. Raw smoke HDR +forest depth evidence; not fullscene
FPS, volumetric shadow or resolved cold DirectLighting compilation acceptance.

Rocket ground emitters/night fill: docs/rocket-exhaust-lighting-2026-11-10.md.
Accepted-state finite nozzle lights rebase before F32; browser startup admits
line capability, cutoff clears sources, night ambient is zero in web/native.
Actual isolated GPU integral/CPU agreement and raw archive, not game/FPS proof.
Native ground emitters and rigid reception of flame light remain OPEN.

Per-view actor/output demand: docs/forest-view-demand-2026-11-09.md. Resolve
once before dispatch, skip preliminary Output only for proven absent actors
without projected shadows. Actual Output HDR/focus/SSR-input A/B; not full FPS.
1280x720 forest cost isolation has raw timings/clock telemetry, not all core passes.

Published forest grass+cascades: docs/forest-cascade-release-2026-11-09.md.
2ec0d4d02/Deploy42679838077 SUCCESS, independent public/local exact HTTPS bytes.
Four geographic dataset RUN stages CACHED. No repeated deployment/Telegram tests;
ordinary browser/fullgame FPS and native parity are not implied by delivery.

Forest near/far integration: docs/forest-cascade-integration-2026-11-09.md.
Shared optional224B receivers/320B character, real far2048+near1024 maps, F64
fixed-frame focus, global caster Z, smooth far fallback. Actual full forest and
character-owner GPU controls pass; component costs are NOT whole-game FPS.
Native/browser ordinary frame/publication gates remain separate and open.

Dense grass integration: docs/forest-grass-integration-2026-11-09.md. Stable
terrain instances, packed per-view dynamic UBO, shared height-only query, RU/EN
toggle. Actual21x3attachment GPU controls and forest/fog draw; not whole-game
FPS/native integration or improved tree-shadow acceptance. Older candidate
entry below is historical and superseded by this integration checkpoint.

Dense grass candidate: docs/forest-grass-instancing-2026-11-09.md. Stable8m
tiles/ranked distance LOD/32B instances,2newtiles/frame,65ktri budget,9CPU tests
and actual D3D12 pipeline76ms/errors0. NOT integrated, actual draw, browser/FPS
or native parity. Existing sparse merged grass still published until admission.

Character forest reception: docs/forest-character-receiver-2026-11-09.md.
7516b9515/Deploy42653845713 SUCCESS/public+local exact HTTPS verified. Actual
per-fragment map and analytic incident solar fog, shared-owner GPU controls;
NOT scattered sky/fog irradiance, ordinary astronaut image/FPS or native parity.

Rounded bark/night candidate: docs/rounded-bark-and-night-light-2026-11-09.md.
Shared indexed geometry/PNG and native bounded asset decode; night floor
removal. Root6014NodePASS, actual two-view component GPU, NOT new publication
or character per-fragment/participating incident-light acceptance.

This is a discovery index, not a chronology or a claim of complete parity.
Late raster atmospheric transport: docs/late-raster-atmosphere-2026-11-09.md.
Shared canonical formula, late-only pre-fog pass and Compare Sun-order fix.
Actual odd stereo GPU receipt, not native/browser/FPS or sky-GI acceptance.
Real forest shadow integration: docs/static-sun-shadow-integration-2026-11-09.md.
Actual shared mesh depth, rigid/fog consumers and CPU triangle controls pass;
map-only timing is not whole-game FPS. Native/browser/path-secondary gates open.
PNG cache delivery: docs/png-cache-release-2026-11-09.md. Publicfa911a417 /
Deploy42625670955 SUCCESS/exacttrustedHTTPS. No new forest/shader promotion,
no browser cache-hit/FPS claim or repeated successful deploy/Telegram test.
Forest grass/microterrain: docs/forest-ground-2026-11-09.md. Shared authored
render/Jolt field and native schema2; actual coverage transition tests. New
forest content is local research, not the last verified production runtime.
Dry forest and solar fog candidate: docs/forest-dry-solar-2026-11-09.md.
1088 bare tall curved trunks; dense boundary-aware single-scattering fog.
Actual isolatedGPU/Jolt checks, not tree shadows/grass/ground/ordinaryFPS.
Persistent FBX/animation bytes and SVG atlas fallback:
`docs/static-model-cache-2026-11-09.md`. Bounded optional CacheStorage with
conditional revalidation; not parsed-model/GPU/native cache. Mac forest retry open.
LAN transfer/revalidation: `docs/lan-relief-progress-2026-11-09.md`.
Global overview30s idle/180s total; gzip decoded size/SHA; local streamed gzip,
HEAD and304 validators. User confirmed Mac loading no longer hits relief deadline.
Full-Pro compile gate failed: `docs/full-pro-compile-failure-2026-11-09.md`.
Actual complete dry Pro plan attempted; watchdog before first frame. Immutable
original sources/compiler artifacts and strict corruption-tested archive;
new probe oracle fixes CPU-only. Next measured compiler roots, not another
unchanged isolated GI run or an unsupported whole-game speedup claim.
Game reconstructed-indirect selection: `docs/indirect-game-demand-2026-11-09.md`.
Explicit persistent RU/EN control, shared one-job lifecycle and cached extent
admission; real mono/scene/core/source qualification and canonical fallback.
Generated cadence/resize/teardown/status tests; no new browserGPU/native/FPS
or production/default acceptance. Do not mistake prepared for active.
Reversible reconstructed demand: `docs/indirect-demand-boundary-2026-11-09.md`.
Requested/published state separate; same-bank OFF waits for exact fallback,
late prepare respects OFF and toggles cannot bypass bank pinning. Host tests
only; settings/frame eligibility and runtime remain OPEN.
Reconstruction browser seam/motion: `docs/reconstructed-indirect-host-motion-2026-11-09.md`.
Shared factory+explicit Pro prepare flag, bank/policy pin, frame-boundary publish/
history reset. ActualPro/compiler+isolatedtarget3freshprimarycameras pass exact
samples/fills/alpha; first-use timing outlier retained. Optional only, no normal
browser/fullcore/game/native/temporal acceptance; new child-failure admission guard.
Sparse indirect reconstruction: `docs/reconstructed-indirect-2026-11-09.md`.
Exact full-camera quarter-grid +depth/normal/material-safe radiance filter and
mask-gated exact holefill. Bounded both-owner lifetimes; actual34.963->16.318ms,
40960samples/84fills bitexact, final80m eligibility controls. Not temporal/
moving-camera/frontend/native/default acceptance. Next explicit host integration.
Indirect budget/lane policy: `docs/indirect-sample-budget-2026-11-09.md`.
Explicit1/2/4 equal-area strata,1/count energy, compact lanes and separate exact
sample-major4 permutation. Actual compactone26.74ms vsfour34.41ms; coherent
bitexact33.98vs34.60ms but compile worse. REJECT default; inactivegraph4.26ms
is not useful lighting. Live CPU-selected partition oracle prevents false QA.
Staged sky + tiled indirect: `docs/staged-sky-indirect-2026-11-09.md`.
Owned124->128 browser frame, slot-local borrowed domains, both-owner retirement,
explicit policy and exact fallback. Actual512x320 producer-inclusive34.898->
28.443ms, indirect-only L1 .0101%; two same-encoder Sun views pass ownership.
Experimental32m domain only; not whole-volume/browserFPS/native/default admission.
Resident-prefix candidate/decision: `docs/resident-prefix-candidate-2026-11-09.md`.
Whole-prefix resident mask certificate, actual zeroULP A/B, only~3.5% steady
saving with compilation regression. REJECT default, no unchanged repeat/sweep.

Actual primary/indirect cost: `docs/indirect-primary-frame-cost-2026-11-09.md`.
512x320 realcamera/ETOPO house/floor;3060Ti primary.721ms/exactGI35.226ms.
Per-sample poison/readback, CPU house witnesses and raw timestamps archived.
Do not claim fast FPS or reuse outward-biased body queries from an unshifted miss.

Tiled indirect executor: `docs/indirect-continuation-owner-2026-11-09.md`.
Shared plan+bounded WebGPU owner, dynamic aligned per-tile uniforms, actual496B
snapshot padded512 perview, immediate fence/abort/dispose semantics. Explicit
clear/dry surface-bank RHI route and central compiler, no scene defaultenable.
Actual65x3/3x65/twoview output bitexact vs static graph; gaps remainpoisoned.
5697NodePASS, buildPASS; not primary-traced camera/fullframeFPS/native acceptance.
Indirect numeric qualification: `docs/indirect-hit-reference-2026-11-09.md` and
`docs/indirect-composed-reference-2026-11-09.md`. Canonical direct-hit oracle and
unchanged alternate point-sky graph reconstruct9actual controlled GPU cases;
F32hitdelta0, composedmax8.10e-5 withinF16budget,27nullscopes/errors0. Missing
hit/sky root controls staypoisoned. Not arbitraryfullscene/monolithicsky/default/
native/FPS activation; explicit owner seam above, next fullframe cost/image.
Indirect driver decomposition: `docs/indirect-sky-compile-split-2026-11-09.md`.
Fullconsumer120s cap retained; exact six-stage classifier89.8s pipeline versus
29ms module/info. Seven-stage trace85.3s; ten-stage deferred-hit root split
initial trace18.6s, corrected actual1pixel sky/omission/noGI smoke passes/errors0.
Merged state fits8SSBO; controlled lit/composed follow-up above is separate.
Fullscene/cold startup remain open. No host/default activation or image/FPS acceptance.
Staged sky frontend: `docs/point-sky-frontend-2026-11-09.md`.
Bounded point producer->G2consumer, explicit trusted policy, central compile/cache,
actual final uniforms/geometry epochs, synchronous submit and both-fence lifetime.
No defaultscene or newfrontend GPU/native/FPS activation; exact fallback remains
a large consumer and requires actual driver/cost qualification.
Coherent sky off-node sampling: `docs/current-sky-interpolation-2026-11-09.md`.
Source-derived diagnostic per-ray graph, actual ETOPO3floor/1024rays/18daylight
cases; cosine/room errors<.102%, actual black GPU output rejects. Fractional
seam/horizon and fallback accounting, not game/wholevolume/native/FPS enable.
Current Earth composed surface: `docs/current-earth-surface-2026-11-09.md`.
Shared `createReliefTerrainPatch` replaces boot/residency recipes. Actual fresh
ETOPO778GPU/CPU resident rays pass with poisoned absent/replacement controls;
old binding18 residual isn't resident16 clearance. No sky/native/FPS activation.
Actual geometry upload epochs/receiver diagnostic:
`docs/scene-geometry-epochs-2026-11-09.md`. Active write tokens and transactional
snapshots feed exact cache keys; fullNode5577PASS. Canonical captured-relief42
GPU fields expose3house DEM/field disagreements; no moved samples or admission.
Need actual scene packet/frame alignment, not arbitrary bias or default enable.
Point-sky geometry lifetime: `docs/point-sky-geometry-reuse-2026-11-09.md`.
Pure exact dependency keys and bounded shared GPU producer, changedSun23A/B/A
image/lifetime controls. Stable component ratio.0772; early trendFAIL retained.
Not scene/default/native activation or moving-world/spatial/FPS acceptance.
Staged point sky: `docs/point-sky-query-2026-11-09.md`.
Five shared WGSL stages/body-query ABI; actual fullrelief16image agreement and
three omission/tag rejects. Process exits correctly;~19ms diagnostic producer
cost rejects per-frame activation. Next exact geometry/Sun lifetime separation.
Borrowed-frame sky: `docs/borrowed-scene-sky-2026-11-09.md`.
Actual G0 borrowing, no copied terrain/changed camera; node readbacks retained.
Full-relief process cap FAILED despite numeric output; spherical control exited0.
Next split actual point visibility, no game/native/startup/FPS acceptance.
Sky indirect graph seam: `docs/sky-indirect-integration-2026-11-09.md`.
Shared optional controller, browser Pro/target/RHI lifecycle, central cache,
current-uploaded-frame coherence. Actual D3D12 output exact/1slot retired;
scene data/relief/cloud/native/fullframeFPS activation remain OPEN.
Admitted frame sky: `docs/admitted-frame-sky-2026-11-09.md`.
Pure qualification policy,80B spare-lane guards, inward F32 bounds and same-frame
RHI admission. Actual17exactfallbacks/2cached controls; producer-inclusive
component ratio.80265 with16stable pairs. No game/native/FPS activation yet.
Frame sky/analytic phase: `docs/frame-sky-field-2026-11-09.md`.
Bounded same-encoder producer/consumer lifecycle and canonical phase factorization;
actual NVIDIA40origin daylight error<.16%mean/<1.27%point, broad twilight FAIL.
No game/native integration or frame-cost acceptance; explicit admission needed.
Indirect cost attribution: `docs/indirect-cost-profile-2026-11-09.md`.
Actual warmed selected-house A/B/A isolates destructive atmosphere/transport
interventions with31/32stable pairs, raw timestamp/source/packet receipts.
Motivates spatially qualified sky radiance reuse; no runtime/FPS improvement.
Indirect render identity: `docs/indirect-render-sample-tick-2026-11-09.md`.
RHI/native serial at word123, shared staged consumer, actual GPU numeric controls
and native packing. Frozen-time repeat repaired; whole-scene noise/FPS OPEN.
Four-point sampling-net candidate rejected on deep-room variance regression.
Published atmospheric indirect: `docs/indirect-selected-release-2026-11-09.md`.
Point-origin sky/one-bounce energy in runtime75fc1a995;52nonindirect outputs exact,
selected GPU/build/Naga and trusted public delivery retained. Noise, practical
analytic visibility and full-scene cost remain OPEN; research cache not activated.
Rejected bounded secondary: `docs/bounded-secondary-rejected-2026-11-09.md`.
F32Hit/image equality passed; timing/compilation benefit failed. Research-only,
not an engine feature or a reason to rerun the identical candidate.
Coupled Earth indirect image: `docs/earth-indirect-image-2026-11-09.md`.
RealDEM/house/props, canonical shared kernels, raw means/PNG/ROI source receipts;
nonzero doorfloorfill withdirect0, noise/performance/frontend acceptance OPEN.
Guarded sky consumer: `docs/sky-radiance-consumer-2026-11-09.md`.
Shared exact fallback +RHI group2 ticket inputs; actual3088ray/nonzero lower/
unready/outside/OFF controls; no game graph/native/default/scene-FPS activation.
GPU sky-field owner: `docs/sky-radiance-gpu-owner-2026-11-09.md`.
Actual shared stage +RHI buffers/textures/fences, D3D12 Sun/movement/OFF/return
and4/4 retirement; no game-graph/native/scene-FPS activation.
Sky field lifecycle: `docs/sky-radiance-field-lifecycle-2026-11-09.md`.
Exact invalidation, serialized preparation, ready leases, cap/retirement/quarantine;
CPU race tests, not actual frontend adapter/fence acceptance or activation.
Local sky radiance field: `docs/diffuse-sky-field-2026-11-09.md`.
Shared64x32 hemisphere lookup/canonical GPU bake, authored3072ray comparison,
selected receiver mean error<.66%, batched component1.72x, NO runtime activation.
Authored Earth doorway sky: `docs/earth-house-sky-2026-11-09.md`.
Real DEM/factory receivers, production atmosphere and3072 GPU occlusion rays;
independent CPU agreement, nonzero diffuse RGB. Not full-image/FPS acceptance.
Production point-atmosphere ABI gate: `docs/point-world-atmosphere-2026-11-09.md`.
Actual D3D12 canonical world/height queries and F64-rebased packets,11cases,
six old-camera witnesses; no stub geometry, no doorway/FPS/runtime activation.
Fog/forest host precision and scratch lifetime:
`docs/local-fog-frame-precision-2026-11-09.md`. Pure128B packet subtracts anchors
before local offsets/F32; resize scratch retires only after submit/discard,
never against a queue fence taken while its encoder is still unsubmitted.
CPU/mock tests are not new GPU/image/FPS acceptance.

Selected main-based Forest release: `docs/forest-selected-release-2026-11-08.md`.
Commit96478624b excludes research optics/native, preserves main default WGSL;
selectedNode3205/Naga26/Dawncontrols pass. Deploy42520369034 SUCCESS and trusted
public revision/bundles/menu/SVG checks pass; ordinary browser/FPS remains open.
Native forest without Glass: `docs/native-forest-absence-2026-11-08.md`.
Shared absence profile, CPU topology admission, unified transmission predicate;
actual Vulkan Specular retained/Glass absent and21 binary artifacts exact.
No controlled FPS improvement or general native ringless-scene activation.
Explicit orbital absence / forest first-frame admission:
`docs/orbital-geometry-absence-2026-11-08.md`. Shared manifest/host/frame capability,
branch-only elision, default byte parity and actual D3D12 planet/object controls.
Not ordinary browser/FPS acceptance or native absence-profile activation.
Native production profile: `docs/native-release-profile-2026-11-08.md`.
Release Jolt window~122FPS selectedforest vs dev~81; scoped launcher profile/
resource root, validated log-summary tool. No universalFPS/startup/package gate.
Native window/exact BVH refit: `docs/native-window-bvh-2026-11-08.md`.
Menu/forest/free/settings tested in real window; per-vertex scratch eliminates
repeated corner transforms with exact cooked-pose and21 Vulkan binary parity.
Observed~81FPS is not100FPS/sustained acceptance; release profiling next.
Actual native forest graph image: `docs/native-forest-capture-2026-11-08.md`.
Planet/624trees/astronaut/Jolt/fog, raw640x400 A/B/A and400 CPU rays retained.
GPU query later blocks~3ms but first baseline nonstationary; no window/FPS claim.
Native forest scene route: `docs/native-forest-integration-2026-11-08.md`.
Shared mesh/palette, full624 Jolt membership, F64 placement, astronaut and mono
fog beforeDOF; native Jolt support + actual Vulkan fog pass, ordinary image/FPS open.
Native generic rigid upload/plume ownership: `docs/native-rigid-ownership-2026-11-08.md`.
Explicit palette/atlas sampling, rocket-only plume warmup and coordinated
publication/teardown; native forest frame/fog/runtime acceptance remains open.
Shared native forest admission: `docs/forest-native-authoring-2026-11-08.md`.
Actual shared factory/mesh/palette export, strict Rust loader, all624 colliders,
F32 size boundary regressions, shared fog Naga/ABI; native runtime still open.
Forest contacts/settings: `docs/forest-contacts-settings-2026-11-08.md`.
Real Jolt selected trunk/walk/rebase cases; temporary Lab control restore
preserves user preferences and forest fog. No ordinary/native/FPS acceptance.

Forest prototype: `docs/forest-prototype-2026-11-08.md`. Browser scene/menu,
624lowpolytrees/one mergedmesh, sharedcolliders/actor/free, localfog afterMRT.
ActualisolatedGPUimage+raw/CPU witnesses, trustedLAN build; NOT ordinary/FPS/
native or complete tree shadows/reflections/volumetric lighting acceptance.

Forest/local medium and relief deadline: `docs/local-fog-relief-deadline-2026-11-08.md`.
Shared smooth ellipsoid extinction CPU/WGSL with512actualGPU cases exists;
forest scene/trees were not yet implemented at that earlier checkpoint; see
the later prototype above. Full in-scattering lighting remains open. Overview/fine30s
deadlines separated, verified new LAN build; public/browser recovery unclaimed.

Per-lens optical guides: `docs/dof-component-guides-2026-11-08.md`.
Optional96B Specular source rows, isolated RHI layer exporter, actual secondary
normal/material plus virtual depth, independent physical component moments and
additive sum. Default64B byte-exact; real4/8 images/cost stillFAIL, no activation.

Low-sample optical reconstruction rejected: `docs/dof-low-sample-rejection-2026-11-08.md`.
Actual4/8 samples, physical F32 moments, optional radial strata and separate
spatial uncertainty proxy have retained GPU/CPU receipts. Lower HDR RMSE still
loses radiance and leaves outliers. No default/native/deploy admission; next
per-contribution optical guides, not combined-HDR filter gain tuning.

Actual split planar radiance images: `docs/dof-planar-layer-images-2026-11-08.md`.
`specular-planar-sources.mjs`64B/pixel, real `glossy-optical-eligibility.mjs`,
`dof-additive-composite.mjs`; explicit face certificates and sparse true transport.
Both full-view HDR controls improve, but noise/edge/motion/cost remain unaccepted.

Planar source focus/intersection normals: `docs/dof-planar-source-2026-11-08.md`.
Shared `shaders/webgpu/planar-optical-source.mjs`; actual path/GPU controls,
not completed DOF. `ray-scene.js` selects matching box exit distance/normal.

Optical pre-mix path data: `docs/dof-transport-aov-2026-11-08.md`.
Shared readonly factory `shaders/webgpu/optical-transport-aov.mjs`, actual GPU
capture `tools/optical-transport-aov-gpu.mjs`; no runtime/image/FPS admission.

Physical geometry demand: `docs/dof-geometry-demand-2026-11-08.md`.
Shared source-bound policy independent of history, tiny guarded tile weights,
actual sparse colored transport and reference parity. Full reflection optics,
motion and runtime/frame budget remain OPEN despite component savings.
Rejected optical HDR reuse: `docs/dof-radiance-reuse-rejection-2026-11-08.md`.
Actual colored two-cache/fallback candidate fails HDR quality and transport cost;
live code removed. Preserve selective ray demand vs history-reactivity distinction.
Correlated optical visibility: `docs/dof-correlated-visibility-2026-11-08.md`.
Shared count-only reducer of canonical64 primary rays; real closer-occluder
counterexamples and compact raw receipt. Not final color or default activation.
Hidden optical background: `docs/dof-hidden-character-background-2026-11-08.md`.
Scoped character-primary exclusion, full secondary shadows/reflections, bounded
near-side admission and GPU sparse/dense equivalence. Final layered composition,
sphere overlap and ordinary screenshot acceptance remain open.
Consecutive Lab DOF/history: `docs/dof-consecutive-lab-motion-2026-11-08.md`.
Full posed-mesh64frames, actual ray motion metadata, split/reactive/final/post
and independent negative history.384exact arrays and changed-pixel witness
oracles; CPU-capture cadence affects GPU timing, not an engine speedup claim.
Actual Lab bokeh reconstruction: `docs/dof-actual-lab-reconstruction-2026-11-08.md`.
Real zero-lens fullmesh HDR -> shared fine/coarse source-area reconstruction;
three pose/camera snapshots, exact focused-material witness and raw GPU timings.
Three selectors currently one operator; ordinary/hidden-background/native gates open.
Optical transport scheduling: `docs/dof-transport-scheduling-2026-11-08.md`.
Localhost controller128 tiles, copied RHI readiness contracts, unchanged WGSL/
pixels and controlled29.27%GPU/33.31%CPUrecord gains. Rejected Sun knob removed.
Not a bokeh quality fix, ordinary FPS admission or production activation.
Optical support scan fusion: `docs/dof-support-scan-fusion-2026-11-08.md`.
One validated F32 transform/bounds/word-change traversal, preserved raw packet
ownership checks. Controlled CPU component gain34.39%, GPU image parity; final
optical quality/frame budget remains unaccepted.
Moving Lab optical qualification: `docs/dof-moving-lab-cost-2026-11-08.md`.
Canonical authoring/full FBX poses, real GPU timestamps,624-pass profile and
30 exact instrumented/control artifacts. Quality and cost FAIL, not promotion.
Finite optical receiver domains: `docs/dof-finite-receiver-domains-2026-11-08.md`.
Coplanar finite face unions, normalized dual-basis clearance, bounded unresolved
shadow support and conservative emitter/domain hull exclusion. Full moving
Lab GPU/image/frame-budget acceptance remains open.
Optical shadow invalidation: `docs/dof-shadow-height-hull-2026-11-08.md`.
Conservative binary64 height-hull pair rejection before crossing-plane FULL;
actual Lab face inventory and byte-exact live/game GPU requalification.
Finite receiver domains/moving-Lab quality remain open.
Opt-in game optics: `docs/dof-game-route-2026-11-08.md`.
Localhost dryLab host/controller, actual full-pose/packed-scene support and
submit ownership. Actual512x320static64frames/26WGSL pass; ordinary browser,
motion, performance, world/water/native and default activation remain OPEN.

Optical RHI/presenter routing: `docs/dof-rhi-scene-bridge-2026-11-08.md`.
Idle prepare/status, immutable frame snapshot/stage, actual scene/focus target
dispatch, submit/error cleanup and rawHDR metering. Production methods tested
in VM; app producer/automatic demand and realGPU ordinary image/FPS remain OPEN.

Optical final output: `docs/dof-presentation-bridge-2026-11-08.md`.
Shared presentation shader/owner, pending graph ticket borrow and production
bank/registry factory. Actual output512pixel parity, guarded graph105/74 exact;
ordinary app/combined GPU integration and screenshot fix remain OPEN.

Line-lit optical transport: `docs/dof-line-transport-2026-11-08.md`.
Explicit dry line profile, actual three-role GPU controls and point-default
requalification. Optional graph only; ordinary duplicate-silhouette bokeh
remains open. Non-isolated browser packet guards no longer require SAB global.

Optical character GPU inputs: `docs/dof-character-gpu-inputs-2026-11-08.md`.
Bounded immutable packet/policy slots, fresh fences and actual RHI lifecycle;
managed full-mesh105 readbacks/74 hashes exact, three concurrent consumers pass.
Not ordinary optics, GPU validation attestation, native parity or FPS acceptance.

Production character optical pose bridge: `docs/dof-character-pose-bridge-2026-11-08.md`.
Presented root/local/F64-origin ownership, lazy typed payload, CPU/GPU BVH
snapshots and actual host commit/discard. Full-asset CPU parity only; ordinary
optics remain open.

Sparse optical provenance: `docs/dof-sparse-provenance-2026-11-08.md`.
Explicit physical-validity/fallback separation, no false samplecount increment,
independent fullguide demand, emptytile omission and byte admission. ActualGPU
controls pass; automatic work selection and ordinary scene hookup still OPEN.

Exact full-view optical primary: `docs/dof-primary-hoist-2026-11-08.md`.
One visibility dispatch before tiled shading, opaque ticket and no new storage.
Actual960 A/B/A19.4%GPUgain/3.26%drift,14exact outputs; current74moving frames
105outputs+74hashes exact. Not ordinary bokeh/FPS/native or deployment.

Wide optical support: `docs/dof-wide-support-2026-11-08.md`. Exact logarithmic
dilation removes384capacity resets in optionalgraph. Actual960x544count11,
F64freshmean and9wideGPUmaskcontrols pass; no ordinarybokeh/FPS/deploy claim.
Representative optical cost: `docs/dof-view-budget-2026-11-08.md`. Actual960x544
identifies CPU binding churn and static-history failure at384support cap.
Bounded opt-in binding reuse cuts CPU recording46%; GPU speed not admitted.
View-pass consolidation rejected. No ordinary bokeh/FPS/default/deploy claim.
Borrowed optical history: `docs/dof-borrowed-guides-2026-11-08.md`. Removes
duplicate guide/normal history without precision/math changes; live180B/px.
Actual74freshframes/105readbacks and owned-default requalification exact.
Not ordinary bokeh repair, whole-frame performance, native dispatch or deploy.
Fresh optical graph: `docs/dof-live-graph-2026-11-08.md`. Full-mesh sampled
HDR -> central guides -> support -> submitted temporal, actual74fresh GPUframes.
Strict nominal budget, exact static correspondence and lifecycle controls. Not
ordinary integration, final bokeh, whole-frame FPS or deployment acceptance.
Bounded optical reactive support: `docs/dof-optical-reactive-support-2026-11-08.md`.
Whole finite-light shadow bounds, physical lens support, disocclusion/reflection
seeds and reused separable dilation feed submitted history. Actual GPU masks
and real-mesh geometric witnesses pass; not live rendered imagery or FPS.
Submitted optical history: `docs/dof-temporal-owner-2026-11-08.md`. Pureframe
epochs and boundedRHIowner, actual3-frame batches/cuts/Off release pass. Not
livegameproducer scheduling, full reactive support, moving images or FPS.
Actual central optical guides: `docs/dof-central-guides-2026-11-08.md`.
Stable fullmesh/previouspose depth+CoC+motion drives retained HDR accumulation;
separate xyz/zeroalpha normal pack avoids planetary distance F16overflow.
Not submittedowner, movingimage, full supportreactivity, ordinary/FPS/deploy.
Optical temporal accumulator: `docs/dof-temporal-accumulator-2026-11-08.md`.
Small shared bounded resolve/display; actual retained HDRmeans and15GPUcontrols
agree with independentCPU. CENTRALguides mandatory; liveproducer, footprint
reactivity, submitted owner, moving images and performance still OPEN.
Optical motion/focus bridge: `docs/dof-optical-motion-2026-11-08.md`. Actual
full-mesh previous-pose correspondence and separate motion/reactive targets;
material-as-motion rejected, CoC/depth preserved. No ordinary activation,
complete temporal reconstruction, final bokeh/FPS or deployment acceptance.
Complete optical HDR/cost rejection: `docs/dof-complete-transport-2026-11-08.md`.
Actual fullcharacter/material+Direct/Spec/Gloss+boundedmeans, byte-exact batching;
batchspeed gate FAILS. Next budgetedreconstruction and focus/motion ABI, not more
whole-scene samples. No ordinary route/deploy or final bokeh/FPS acceptance.
Character optical primary: `docs/dof-character-primary-2026-11-08.md`. Actual
fullmesh BVH/UV/material, CPUbrute and complete primary optical-ray controls;
no ordinary producer/raster parity, fullDOF or performance acceptance yet.
Optical Glass: `docs/dof-staged-glass-2026-11-08.md`. Shared physical medium
predicates preserve world anchors, real tube GPU/CPUcamera agrees. Ordinary
bokeh remains open; next character/rigid ownership and whole-image integration.
Dry optical Glossy: `docs/dof-staged-glossy-2026-11-08.md`. Shared camera adapter,
five-stage1120B instead of5344B, actual byte-exact compaction/CPU-camera controls.
Ordinary screenshot still has unaccepted bokeh; no activation or measured FPS.
Staged optical reflections: `docs/dof-staged-specular-2026-11-08.md`. Five-stage
stored-lens Specular agrees with CPU camera and rejects wrong-lens control;
no additional stage/default activation or game performance acceptance.
Authoritative optical ray: `docs/dof-lens-state-2026-11-08.md`. Zero-extra-target
F16lens, quantized before visibility; actual Direct/Indirect camera agreement,
rawSpecular source/Naga only. Late raster/other legs/noise/cost remain open.
Per-pixel optical sampling: `docs/dof-pixel-estimator-2026-11-07.md`.
Same physical ray across visibility/Direct, CPU origin/direction comparison;
noise not accepted final bokeh. Shared ray-state/all-effects integration open.
Fresh optical image: `docs/dof-fresh-frame-2026-11-07.md`. Real per-lens shared
visibility/Direct plus independent CPU rays/F64 averaging; sixteen samples
still ghost, split fails overlapping reconstruction. No default/deploy/FPS.
Optical integration ownership: `docs/dof-aperture-owner-2026-11-07.md`.
Bounded tile means/immutable slots/fenced arenas and deterministic disc samples;
CPU and local retained-HDR GPU controls only. Ordinary bokeh remains open.
Native aux/profile/DX12 bridge: `docs/native-dof-auxiliary-and-query-fix-2026-11-07.md`.
Three constructors,15pipelines per Vulkan/FXC/DXC; storage-query naming fix.
No complete native split execution; separate generated-output mutation tests.
Native post DOF input: `docs/dof-native-post-policy-2026-11-07.md`. Removes small
postdenoise only after actual optical output; Vulkan/DX12 raw HDR bypass passes.
Native full split execution/history and ordinary visual acceptance remain open.
Split-resolution DOF: `docs/dof-split-resolution-2026-11-07.md`. Source-weighted
two-resolution operator passes1280GPU controls and stable paired component
speed; browser querysplit QA, no game/native/default acceptance yet.
DOF exact-work closures: `docs/dof-exact-optimization-rejection-2026-11-07.md`.
Unrolled/shared-tiled cost gates fail; archived QA sources only. Next bounded
CoC-aware sample/mip policy, preserving exact-reference quality comparisons.
DOF mixed-source/cost rejection: `docs/dof-coherent-sources-2026-11-07.md`.
Four source f32 radii preserve mixed2x2 footprints; exact gather too slow for
activation. Next source evaluation cost, not more unchanged impulse sweeps.
Current handoff: `docs/agent-status.md`. Full acceptance scope:
`docs/platform-parity-goal.md`. Read one routed skill, then the needed reference.
Historical implementation/evidence details remain in
`skills/references/feature-map-through-2026-11-07.md`; search them selectively.

DOF reactive history: `docs/dof-reactive-history-2026-11-07.md`. Area QA owner
propagates unsafe provenance through blur support; real GPU current/previous
halo rejection and safe-history controls pass. No ordinary/public acceptance.

Rocket exhaust/persistent smoke: `docs/rocket-launch-contract.md`, acceptance
added 2026-11-07. Existing shared Rust billboard state is not surface lighting
or volumetric smoke transport; the HDR/local-light/persistence gates remain open.

Astronaut geometry/crowd scale: `docs/character-scale-audit-2026-11-07.md`.
Actual FBX counts match cooked assets; no raster LOD or crowd FPS acceptance.

Secondary Sun demand: `docs/secondary-solar-demand-2026-11-07.md`. Shared shader
enable/visibility gating; extended-atmosphere doorway irradiance remains open.

Point diffuse sky: `docs/point-diffuse-sky-2026-11-07.md`. Shared indirect-only
origin correction, unchanged other-pass bytes; no completed aperture GI/FPS gate.

One-bounce energy/occlusion: `docs/indirect-energy-2026-11-07.md`. Actual generated
scalar tests and a real controlled D3D12 numeric GPU gate cover constant sky
and opaque blocking, not actual atmosphere/house image quality or FPS.

DOF radius/sky-depth: `docs/dof-coc-repair-2026-11-07.md`. Shared gather/metadata
CoC correction and real scalar GPU evidence; all-mode visual acceptance open.

CURRENT DOF shape rejection: `docs/dof-final-chain-and-shape-2026-11-07.md`.
Actual full-chain30GPUcontrols pass but filled-disc shape fails all3methods at
R24 (15-53% dark core). Existing energy gates are insufficient; do not activate.
Filled-disc successor: `docs/dof-disc-candidate-2026-11-07.md`; explicit query
`layeredDof=disc` passes unchanged energy/shape and owner GPU gates, ~1.70ms
full-chain controlled960x544 component. Default/public/method/XR gates stay open.
Continuous-area/autofocus successor: `docs/dof-optical-history-and-area-2026-11-07.md`.
`layeredDof=area` fixes adjacent-CoC popping; real-submit optical history guard
handles autofocus/compare/compile promotion. Mixed2x2 and moving halo bugs OPEN.

Opt-in ordinary DOF routing: `docs/dof-browser-routing-2026-11-07.md`.
Shared owner before final optics, raw exposure HDR retained, compare snapshots,
no duplicate old filter. Water/late actors explicitly gated. Native exports
validate with Naga, no native dispatch. Game image/FPS and XR remain open.
Successor `docs/dof-source-radiance-2026-11-07.md` replaces wet/late exclusion:
source-depth water attenuation before DOF, no repeated attenuation after it;
exact generated source GPU12controls pass, cold-bank readiness guarded.

Layered DOF candidate: `docs/dof-layered-prefilter-2026-11-07.md`. Actual controlled
image reveals remaining gather artifacts; standalone near/far prefilter and
four-plane area mip reduction pass exact-source D3D12 dispatch gates,
but ordinary browser/native filtering/composition/resources are not integrated.
Successor `docs/dof-layered-gather-2026-11-07.md`: complete standalone chain now
executes all3methods and visibly removes sparse copies on the same fixture.
Mixed-radius/occlusion/footprint and ordinary game integration gates stay open.
Actual impulse quality now FAILS: `docs/dof-impulse-quality-2026-11-07.md`.
Retained21case/126frame GPU energy/moment evidence rejects the current layered
gather despite prettier images. Do not activate it until source-radius weighting
and filter phase pass independent numerical/image/cost acceptance.
Successor `docs/dof-binned-gather-2026-11-07.md` now passes those retained21case
energy/moment budgets unchanged; controlled constants/image/timestamp evidence
and independent CPU scatter reference retained. Ordinary/browser/native routing,
phase/bin-edge coverage, exact visibility and real-scene/FPS remain open.
Resource host: `docs/dof-resource-owner-2026-11-07.md`. Shared plan +bounded
optional WebGPU owner now pass actual all-mode byte-equality/odd-eye isolation
and fake-device lifecycle checks. Not ordinary scene or native host routing.

## Current Performance Evidence

Controlled current Primary camera batch:
`docs/primary-camera-batch-2026-11-07.md`, single-submit native owner in
`native/src/bin/primary-replay/batch.rs`. Qualified orientation sensitivity7.5x,
not ground-clearance/FPS proof. Shared primary regional elision remains QA-only
and UNADMITTED after native timing drift; `docs/primary-regional-elision-2026-11-07.md`.

Isolated current Primary over retained scene:
`docs/retained-primary-profile-2026-11-07.md`,
`native/src/bin/primary-replay.rs`, shared QA resource owner
`native/src/bin/specular-replay/resources.rs`. Exact finite repeats/omission
pass, but timing trends1.99->4.26ms and camera is overhead, not ground view.
No steady/FPS conclusion; next explicit view/batch qualification. Production
source is unchanged by this QA route; shader/scene inputs remain shared.

Post-target source/cache isolation:
`docs/post-target-relief-isolation-2026-11-07.md`. Shared manifest omits unused
relief declarations for resolve/output/DOF, preserving all executable functions.
Actual-source fake-GPU lifecycle42->41 requests Lab/Earth; no FPS/driver claim.

`docs/current-specular-source-2026-11-07.md` qualifies the current published
five-module shader graph (`bedb82a5...`, Solar `7955...`) over retained inputs.
Old Solar `f811...` compiler trials are historical, not current startup.
The current regional opt-out/default comparison passes ~6.9-7.6% Vulkan
component gain, NOT whole-game FPS. Ordinary browser acceptance remains open.

Current-source compiler rejections, not runtime changes:
`docs/sky-sun-call-fusion-2026-11-07.md`,
`docs/global-field-reuse-exit-2026-11-07.md`,
`docs/relief-fixed-storage-2026-11-07.md`. Source transforms stay under tools/;
retained logs and fixed failure gates have regression tests. No candidate was
activated. Do not repeat source spelling/capacity sweeps or infer FPS from
pipeline creation. Next integrated startup evidence should use existing
device-session cache counters before changing preparation/lifetime policy.

Shared regional implementation: `shaders/webgpu/regional-parent-elision.mjs`,
frozen registration and `ray-pass-manifest.js::finalizeStageGraph`. Only dry
fused single-point Expand is admitted. Source/publication and exact controls:
`docs/regional-parent-elision-release-2026-11-07.md`.

## Routing

| Area | Canonical Skill | First Reference |
| --- | --- | --- |
| Shared layers, RHI, resources, backend portability | `air-render-architecture/SKILL.md` | `docs/engine-layer-contract.md` |
| Light, intersections, shadows, glass, reflection/path transport | `air-light-transport/SKILL.md` | `shaders/webgpu/ray-pass-manifest.js` |
| Lens, DOF/bokeh, HDR/exposure, AA, motion/history/upscaling | `air-temporal-camera/SKILL.md` | `docs/post-history-motion-2026-11-04.md` |
| Character import, materials, UVs, skinning, silhouettes | `air-character-rendering/SKILL.md` | `tools/bake-character.mjs` |
| Game scenes, torus, controls/camera, spawn/collision | `air-world-scenes/SKILL.md` | `docs/world-precision.md` |
| World/GPS, terrain/photos, permanent sources, celestial frames | `air-geospatial/SKILL.md` | `docs/world-geospatial.md` |
| Jolt, contacts, radial gravity, local solver origins | `air-physics/SKILL.md` | `docs/native-jolt-integration.md` |
| Vessel fluids, lake waves/basin, water optics and coupling | `air-water/SKILL.md` | `docs/water-system-contract.md` |
| Spatial/procedural audio and acoustic media | `air-audio/SKILL.md` | `engine/audio/` |
| Graphics/runtime/precision/performance acceptance | `air-render-validation/SKILL.md` | `docs/gpu-performance-next-gates-2026-11-05.md` |
| Bounded delegation, reviews, integration and costs | `air-agent-workflow/SKILL.md` | `docs/agent-workflow.md` |

Skill paths are relative to `skills/`; code/docs paths are repository-relative.
The game/world/gameplay/physics/graphics/platform/input boundaries must remain
explicit. Shared source does not imply native parity. Browser requires WebGPU;
there is no implemented WebGL fallback or MetalFX. Native uses wgpu24.

## Useful Contracts

- Shader capability/immutable source specialization: `docs/world-shader-capability.md`.
- Transport layout/offset/binding lifetime: `docs/transport-bind-state.md`.
- Optional reflection/base-preserving demand: `docs/glossy-demand.md`.
- Secondary footprints/filtering: `docs/mip-runtime-review-2026-10-01.md`.
- Actual cache/bank identities: `docs/shader-bank-identity-audit-2026-11-07.md`.
- Bounded cache lifecycle counters: `docs/pipeline-cache-diagnostics-2026-11-07.md`.
- Native/mobile/XR/store limits: `docs/mobile-and-xr-readiness.md`,
  `docs/demo-store-readiness.md` and the full goal.
- HTTPS/LAN: `docs/lan-webgpu.md`; HTTP200 does not prove remote WebGPU access.

Methods, scene lists, dimensions and acceptance claims in archived checkpoints
are dated evidence. Recheck actual code; do not revive a closed candidate from
an old "Next" paragraph or turn an optional method into a default silently.

## Direct Query Candidates
Shared local/sky/surface pool:
`../docs/direct-local-composition-2026-11-10.md`.464B overlay,15IDs/12modules,
one body pipeline for four IDs; browser opt-in and same-source native export,
full/micro numeric proof. Solar visibility, ordinary activation and FPS open.

Composed sky/surface graph and RHI opt-in:
`../docs/direct-query-composition-2026-11-10.md`. Reuses464B/slot0 and one body
pipeline, preserves original shading; full Direct numeric proof, not startup/FPS.

Surface solar extinction query candidate:
`../docs/direct-solar-query-2026-11-10.md`. Canonical independent body root,
original Beer/color math,48B tile records, full Direct numeric evidence;
boundary matrix, common graph integration and ordinary startup still open.

Primary sky query host integration (default OFF):
`../docs/direct-sky-query-host-2026-11-10.md`. Browser bank-specific catalogs,
two stable allocation plans, isolated native clear-sky profile exports and
exact historical-source reversal checks. Ordinary startup/FPS acceptance open.

## Feature Knowledge Contract

For each implemented/changed feature, keep these in its skill or linked
repository reference, not only in chat/worker output:

- Source of truth: entrypoints, shared data/shader contracts, platform adapters.
- Method: actual algorithm and rationale; distinguish UI alternatives from what executes.
- Invariants: units, frames, precision, ownership/lifetime, layouts and ordering.
- Verification: reproducible command or scene/settings, expected observation,
  tested revision/date, and the exact assembly/compile/GPU/visual/performance scope.
- Limits: platform gaps, unsupported cases, unfinished gates and failures that
  would otherwise be repeated.

Promote reviewed worker discoveries into tracked references before closing the
milestone. Keep unverified findings as candidates. Update this routing index
and the relevant knowledge together; documentation must not outrun acceptance.

## Latest DOF Visibility Evidence

`docs/dof-aperture-integration-2026-11-07.md` maps shared integration kernels,
48B pure frame packet, optional native export and actual HDR/alpha/count/raw
controls. Cropped-mask correspondence and frame/generation/sequence ownership
remain explicit caller duties. Three arithmetic samples are not an accepted
optical distribution; ordinary/full-effect integration and frame budget remain.

`docs/dof-aperture-direct-2026-11-07.md` maps the shared five-stage dry Direct
adaptor, optional native export and actual visibility->HDR/reference controls.
Sampled camera legs must not change nominal precision anchors or authored
lights. Automatic demand/owner, other sampled effects, multi-sample integration,
history and ordinary image/frame-budget acceptance remain open.

`docs/dof-aperture-visibility-producer-2026-11-07.md` maps shared manifest pass,
`ray-primary-entry.js`, immutable `engine/render/aperture-visibility-frame.mjs`,
explicit native export, actual sphere visibility GPU controls and raw receipts.
Separate G-buffers and view-local uint demand are mandatory. Existing lighting
still reconstructs pinhole rays; matching optical transport and automatic demand
owner remain required before final HDR integration or default activation.

`docs/dof-hidden-visibility-2026-11-07.md` isolates the single-layer information
deficit with an analytic two-world construction and independent lens-ray CPU
checks (`tools/dof-hidden-plane-reference.mjs`). A shared bounded visibility
producer is required; coefficient tuning or near sorting cannot recover absent
hidden material data. This is not an implemented runtime solution.

`docs/dof-geometric-occlusion-2026-11-07.md` maps the independent geometric
oracle (`tools/dof-occlusion-reference.mjs`), actual shared-owner execution
(`tools/dof-occlusion-gpu.mjs`), retained F32/GPU/PNG evidence and seven math/
receipt checks. Spherical camera focus and nearest-hit visibility are explicit;
finite quadrature convergence is measured, not assumed. Current near depth
ordering/hidden-background errors remain unaccepted; no default/public change.
# Prepared Fog Rays (2026-11-09)

`docs/local-fog-prepared-2026-11-09.md`: shared WGSL cached view crossings/total
and exact homogeneous-core integration; eight scattering samples unchanged.
Actual owner controls and forest near HDR parity; compact timestamps retained.
Browser/root-native opt-in, not selected-native fog parity or whole-game FPS.

# Static Raster Primary Material (2026-11-09)

`docs/raster-primary-material-2026-11-09.md`: actual unlit three-MRT producer,
explicit material/Hit decoder and raw GPU depth/UV/nearest-view controls.
Candidate prerequisite, NOT game dispatch or FPS/secondary/native acceptance.

# Static Mesh Query (2026-11-10)

`docs/static-mesh-query-2026-11-10.md`: common BVH packet/standalone GPU query,
nearest/any-hit and explicit unresolved statuses. Actual108432tri static forest
and independent brute-force controls. Not production transport or FPS acceptance.

`docs/rebased-terrain-query-adapter-2026-11-13.md`: F64 local-mesh/frame adapter
to that packet; authored centimetre-plane GPU control. NOT scalar-field coverage
or ordinary terrain activation. Source `engine/render/rebased-static-mesh-query.mjs`.
Prepared meshes successor and real base DEM tile:
`docs/geographic-mesh-query-2026-11-13.md`, GPU68ray controls and exact initial
render/query data equality. Not a raster image, solver or composed-v4 certificate.

# Dense Forest Grass Profile (2026-11-10)

`docs/forest-grass-density-2026-11-10.md`: browser36tufts/m2, larger blades,
same active triangle cap, bounded streaming and actual near-depth coverage gain.
Standard shader/data retained; whole-game/native FPS gates remain open.

## Global Relief Preparation Cache

`engine/terrain/global-relief.mjs` privately caches radius-independent angular
bounds, not GPU packets. `tests/global-relief-packet-cache.test.mjs` owns exact
old-formula, field/radius/mutation and once-only scan tests. Measurement and
limits: `docs/global-relief-packet-cache-2026-11-11.md`.

## Finite Point-Angle Candidate (2026-11-12)

OFF method: `shaders/webgpu/point-zero-angle-source.mjs` plus
`engine/world/point-finite-angle-envelope.mjs`; guarded quotient2^-12 with
mixed-branch union/FTZ, never certify raw atan2 at zero. CPU273clear/12237queries
describes changed graph only. RTX12305fields exact/43controls,10buffersreleased;
replay `tests/point-zero-angle-evidence.test.mjs`, archivec65fe913/694798B.
Details/invariants/limits: `docs/point-zero-angle-2026-11-12.md`.
GPU traversal, ordinary FPS and runtime/default/deploy acceptance remain open.

# Actual GPU Queue Follow-up

`tools/relief-gpu-wavefront.mjs` and `shaders/webgpu/relief-queue-controller.mjs`:
bounded ping-pong indirect queue, explicit latitude graph, four guarded field
pipelines/five dispatches per wave and serialized controller. Actual273rays/
12077queries in five epochs, per-ray counts exact to retained reference.
Evidence/limits: `docs/relief-gpu-wavefront-2026-11-12.md`; offline tests
`tests/relief-gpu-wavefront-evidence.test.mjs`. Still OFF,~25ms cost includes
forced empty waves, no full-RHI/image/platform acceptance or pending-as-clear.

Aerial camera-volume prerequisite (OFF): `engine/render/aerial-volume-layout.mjs`,
`tests/aerial-volume-layout.test.mjs`, `docs/aerial-volume-contract-2026-11-13.md`.
Explicit edge/depth nodes, paired spectral texels, f32-normal/resource guards.
OFF source `shaders/webgpu/aerial-volume.mjs`, owner `rhi/webgpu-aerial-volume.mjs`;
15tests/16Naga,2RTXpipelines/32syntheticlookup controlsPASS. FullRHI followup:
`docs/aerial-volume-rhi-result-2026-11-13.md`,12HDRPASS. Cost/display:
`docs/aerial-volume-cost-result-2026-11-13.md`,12newHDR/displayPASS but costREJECTED,
viewhorizon+55%. No ordinary import/admission/FPS; exact endpoint demand next.
Demand reference: `tools/helpers/aerial-volume-demand-reference.mjs`,4CPUtests
cover complete spatial corners/upperdepth bracket, including qualification-size
views. F64host only; no GPU/F32 bound/culling or speed qualification.
OFF demand implementation: `shaders/webgpu/aerial-volume-demand.mjs`,
`rhi/webgpu-aerial-volume-demand.mjs`, `tools/helpers/aerial-volume-demand-rhi-qa.mjs`.
24Naga/7actualGPUoracle controls PASS;12fullRHI HDR/displayPASS but costREJECTED.
`docs/aerial-volume-demand-result-2026-11-13.md` pins source/artifacts/nextdiagnostic.

# Observed-size solar history evidence (2026-11-13)

Canonical v4 root comparison: tools/helpers/solar-upper-canonical-probe.mjs,
tools/solar-upper-canonical-gpu.mjs; docs/solar-upper-canonical-2026-11-13.md.
175enabled/disabled positions,100clearallMISS,25positiveinside terrain controls.
350rawrecords replay; source/frame exact. Not continuous coverage/GBuffer/FPS.

Retained-v4 grid query GPU: docs/solar-upper-real-query-2026-11-13.md and
tests/solar-upper-real-query-evidence.test.mjs.150modelpositions+600invalid,
rawpacket750decision replay. Still NOT actualcanonicalterrain/raycoverage/FPS.

OFF upper-grid interval query: engine/world/solar-upper-grid-packet.mjs,
shaders/webgpu/solar-upper-grid-query.mjs; tools/solar-upper-grid-query-gpu.mjs.
docs/solar-upper-grid-query-2026-11-13.md +rawGPUreplaytest.45D3D12syntheticresults,
positiveclear/badinputsUNKNOWN; not actualterrain/sourceidentity/GPUcertificate.

CPU adaptive solar upper-grid: engine/world/adaptive-solar-relief-boxes.mjs,
tools/solar-upper-grid-tightness.mjs, docs/solar-upper-grid-tightness-2026-11-13.md.
Direct solar projection/authenticated axes+origin; full geographic leaves retained.
Actual150query/3variant replay: adaptive25/25clear400m, uniform0/25; CPUcosthigh.
No GPU/complete-source proof, no renderer wiring or FPS claim.

Geographic reference upper-box producer: engine/world/geographic-shell-box.mjs,
engine/world/relief-geographic-boxes.mjs; docs/relief-geographic-boxes-2026-11-13.md.
Immutable actualv4 CPU replay64boxes, reference max422.723m; tests include fine
neighbors/dateline/poles. Not roundedGPU/complete-source/projection-tightness proof.

Solar AABB upper-grid prototype: `engine/world/solar-box-upper-grid.mjs`;
`tests/solar-box-upper-grid.test.mjs`4tests; `docs/solar-box-upper-grid-2026-11-13.md`.
CPU/F64 one-way clearance for suppliedboxes only, UNKNOWN fallback, boundedwork.
No terrain coverage/GPU certificate or speedclaim. Complete upperboundproducer
and roundedGPUproof are prerequisites to renderer integration.

Local shadow cleanup: `docs/local-shadow-dead-code-2026-11-13.md`;
removed unused softShadow in ray-shadow-local.js.42actual transport modules
retain pre-cleanup byte lengths/SHA256 (fixture+local-shadow-dead-code.test.mjs).
No active shadow changes or measured speedup; sphereSilhouetteBlock stays live.

OFF local-stage startup candidate: `shaders/webgpu/headlamp-shadow-specialization.mjs`.
Selected hard/sample4/analytic branch preserved; F32method classification.
`docs/headlamp-shadow-specialization-2026-11-13.md`:4source/Naga tests and
incomplete360s AUTOLAYOUT compilerprobe (canonicalnotready/analyticnotreached).
No speedclaim/default; next actualRHI explicitlayout/options and atomicmethodbank.

OFF header validation candidate: `shaders/webgpu/relief-header-invocation-cache.mjs`;
per-invocation readonly tri-state cache, unchanged packet predicate/query bodies.
`tests/relief-header-invocation-cache.test.mjs`3source/Naga checks; no GPUcost.
Limits/admission: `docs/relief-header-invocation-cache-2026-11-13.md`.

Follow-up attribution: `docs/solar-attribution-ablation-2026-11-13.md`;
tools-only `atmosphere-solar-ablation-device.mjs` + `solar-ablation-report.mjs`.
Actual C/V/U atmosphere30.015488/.262144/.065536ms; same inputs exceptclock/tick.
Visibility-bypass HDR equals canonical in oneview only; no general safetyproof.
7focused tests inclNaga/rawarchive. Next conservative query acceleration, not
removal of terrain shadows or repetition of rejected gather schedules.

Implementation: `tools/helpers/observed-rocket-view.mjs`,
`tools/helpers/output-hdr-capture.mjs`, `tools/rocket-rhi-frame-gpu.mjs`.
Method: F32 camera/light replay before residency, aligned HDR readback, dry
source-keyed completed solar history. Invariants: preserve basis/height/body,
reject incompatible presets, canonical warmup on camera change, defaults OFF.
Evidence and limits: `docs/solar-history-observed-view-2026-11-13.md` and
`tests/solar-history-observed-view-evidence.test.mjs`. Stationary788x559 GPU
59.310->29.688ms, displayexact/HDRgatePASS; not browserFPS, movingreuse or startup.

Adaptive raster rejection: `docs/adaptive-relief-raster-gpu-2026-11-15.md`;
`tools/adaptive-relief-raster-gpu.mjs` uses actual paired raster/BVH owner.
4225pixels covered,2.985mm exceeds2mm;17replay/control tests preserve FAIL.
No runtime activation or FPS acceptance; diagnose retained setup first.

Adaptive ray-plane qualification: `docs/adaptive-relief-ray-plane-2026-11-15.md`;
paired owner opt-in forwards existing shader method, defaultfalse.4225pixels
max.115mm passes2mm;27focusedtests. No runtime/fullworld/FPS admission.

Terrain worker preparation: `engine/world/packed-relief-preparation-owner.mjs`,
`env/browser/packed-relief-preparation.mjs`; explicit OFF host, oneactive/latest
pending, stale generation suppression. See `docs/packed-relief-preparation-owner-2026-11-15.md`.
ActualNodeworker7tests, not browser/GPU/physics/FPS acceptance.

GPU terrain generation publication: `rhi/terrain-surface-publication.mjs`;
`docs/terrain-surface-publication-2026-11-15.md`. OFF, actualGPU singlegeneration
depth/query preserved,29focusedtests/multiswapmockonly. No scene/physics/FPSclaim.

Adaptive full-RHI non-admission: `docs/adaptive-terrain-rhi-2026-11-15.md`;
`tools/helpers/adaptive-relief-rhi-patch.mjs` uses actualtarget/centralraygate.
Offviewtrial8.978ms is NOTFPSproof; correctedview budgetfails,21replaytests.
Next spatialtiling/LOD, no capraise or offview substitution.

Preparation budget attribution: `docs/adaptive-terrain-stencil-cost-2026-11-15.md`;
RHI helper errors preserve round/sample cause; descriptor shared with replay.
Cheapfirstcandidate rejected/removed,18tests replay. Next inclusive viewLOD,
not unchanged stencil search or multiplied per-tile budgets.

Projected terrain LOD: `engine/world/terrain-projected-error.mjs`, optional
triangle policy in adaptive builder; `docs/adaptive-terrain-view-lod-2026-11-15.md`.
CPUcandidate only/newstatusblockspublication, not uniform5cm/GPU/FPS acceptance.

View LOD canonical GPU rays: `tools/view-lod-roots-gpu.mjs`,
`docs/view-lod-roots-gpu-2026-11-15.md`; finitefield/coveragepass,2.550m grazing
depthdifference NOTroot/image/FPS acceptance.17raw/Naga/control tests.

Actualview LOD raster: `tools/view-lod-raster-gpu.mjs`,
`docs/view-lod-raster-gpu-2026-11-15.md`;.244mm placement/187samples PASS,
21tests/raw/Naga, NOTcanonicalimage/FPS;2.550m grazingroot issue staysopen.

Dense canonical LOD: `tools/view-lod-dense-gpu.mjs`,
`docs/view-lod-dense-gpu-2026-11-15.md`;163840rays/25tests, normals PASS,
depth4.229m notaccepted/1explicitunknown outside tile. RHIhook aftertrace;
next rasterfirst+fallback/sourceviewidentity/fullscene cost, not currentactivation.

Fullrange rootwork: `tools/helpers/seeded-root-work.mjs`,
`docs/seeded-root-work-2026-11-15.md`. 12.239M samples/1989terminalexhaustions,
MRTunchanged; negatives NOTcertifiedsky. No timing/default/FPS acceptance.

Fallbackrow attribution: `tools/helpers/seeded-fallback-bands.mjs`,
`docs/seeded-fallback-bands-2026-11-15.md`. Upper/horizon costly; lowercovered.
ExactMRTreplay/Naga; splitcostnotadditive/negativeNOTcertifiedsky. No FPSclaim.

Primary passattribution: `tools/helpers/seeded-pass-attribution.mjs`,
`docs/seeded-pass-attribution-2026-11-15.md`. Actualterrain-onlytimestamps
covered.0655/fallback4.522ms; next uncoveredcohort. NOTfullRHI/FPS acceptance.

FullRHIseeded QA: `tools/helpers/seeded-primary-rhi-capture.mjs`,
`docs/seeded-terrain-full-rhi-2026-11-15.md`. SixrealimageABBAABcohorts,
stablevariantimages but performanceNOTaccepted/drifting. No default/deploy;
next covered/fallback attribution, not unchangedfullrerun.

Guardedfrustum viewpolicy: `engine/world/terrain-frustum-error.mjs`,
`docs/terrain-frustum-preparation-2026-11-15.md`.6868tri/99605calls with5cm
visible+1mguardedoffscreen; actualGPUprimaryPASS, depth1.074m remainsOPEN.
No continuous/physics/livegame/FPS admission; exactcache/cosine alternatives rejected.

Realterrain seedowner: `tools/raster-seed-owner-gpu.mjs` terrainmode,
`tools/helpers/raster-seed-terrain-result.mjs`,
`docs/raster-seed-terrain-2026-11-15.md`.113471real tilepixels, outsideMRTexact;
scalar4.229m discrepancy staysOPEN; notordinaryscene/FPS/physics admission.

Seed resourceowner/framegraph: `rhi/raster-seed-primary-pass.mjs`,
`rhi/webgpu-frame-targets.js`, `docs/raster-seed-owner-2026-11-15.md`.
ActualGPU4x2 realentries + mockframegraph ordering; opt-in, not livegame/FPS.

Seed frame/disjoint dispatch: `engine/render/raster-seed-frame.mjs`,
`shaders/webgpu/raster-seed-dispatch.mjs`,
`docs/raster-seed-dispatch-2026-11-15.md`. Ten actualGPU maskcases,12tests;
CPUepochs only, no RHI/fullscene/FPS acceptance, defaultOFF.

Covered primary primitive: `shaders/webgpu/raster-seeded-primary.mjs`,
`docs/raster-seeded-primary-2026-11-15.md`;6primitive+10invalidGPUcases/18tests,
source/secondaryunchanged, objecttieprecedence fixed. OFF; no fallback/RHI/FPS.

