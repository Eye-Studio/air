---
name: air-render-architecture
description: "Design or change RHI, GPU resource contracts, render passes, and native Vulkan/Metal portability in the Eye-Studio/air engine. Use for backend parity, bindings, buffer layouts, frame targets, and render architecture changes."
---

Source attribution: ../../docs/lighting-call-pressure-2026-11-16.md. Static
call pressure is NOT compilerIR/work. OFF coarse first-row sharing8->4sites
passes65,440exactGPU samples per v3/v4packet, but compileREJECT101.299soriginal
vs111.434scandidate. No unchanged retry/fullRHItrial. Independent Specular review
points to separate visibility arena while
preserving384B continuations, not rejected448B/576B layouts. No activation.

MatchedactualRHI sky v3: ../../docs/primary-sky-view-matched-rhi-2026-11-16.md.
3frozenviews ABBAAB/96samplesperrole/state,18exactfinalimages/no recurrentbuffer/
texture/imageupload;medianANDP95<=1.05 pass, sky~7-9% GPU improvement. Original
source recompiled with compatibleextendedG3layout, not separateoffRHI. Producer
perpass timestamps suppressed/unwritten INVALID; only fullframebookends valid.
Actual v4 camera-resident matrix also passes:18exactimages/96samples per role
and state, ground8.847->8.782ms/sky3.146->2.490/opposite12.059->11.731.
Browser/stereo/moving/native and defaultpolicy stillopen, priorDirect-onlyfailure
retained. Don't repeat frozen v3/v4 matrices or claim globalFPS/startupfix:
actual DirectLighting/SpecularLighting API waits remain about100s each.

Actual sky view QA routing: ../../docs/primary-sky-view-rhi-integration-2026-11-16.md.
RHIoptionfalse default; banklocal admittedleaf/checklist and G3uniform, original
encoder submit/discard/fence hooks. LocalframePerf+primarySkyViewState on clear
dryworld only; unsupportedcloud/query/secondaryorigins reject.24tests/assembly,
actualrocketRHI GPU6.947ms authored512x320/errors0 is smoke NOTmatched/browserFPS.
Next matchedactualRHI/moving/stereo/bank/native, no repeat smoke or deployment.

OFF sky view-state owner: ../../docs/primary-sky-view-owner-2026-11-16.md.
16B/view STORAGE|UNIFORM group3binding0, exactsameframe/source/view/encoder,
no crossframevalidity; same-slotmutationreject, allocationrollback/fenceddispose.
9mock+3source tests; actualsynthetic2eyes/2frames GPU/errors0, no skyimage/FPS
or host/native activation. Next controlled actualsplit-sky graph; don't repeat
synthetic probe as optics acceptance. Token identity is not immutable-byte proof.
ActualcontrolledDirect owner now64exactF16frames/oppositeSun8sky/errors0; both
passes includedtiming. Firstdayrun method1.5budgetFAIL retained; secondpasses
but no stablecostacceptance. Next current sky-rich+stale/omission, not selecting
goodrun or unchangedtimingrepeat. No browser/native/default/FPS claim.
Current sky-rich owner gate PASS:all61440sky/16exactF16/errors0, day3.932->3.211ms
oppositeSun9.601->8.782ms fullDirectinclproducer. Actualstale/omission controls
affectall184320RGBchannels, beforeprepareacquire rejects. Earlier surfacefailure
stillretained. Next frontendopt-in/fullframe, not repeat or globalFPS claim.

OFF paired-emitter candidate: ../../docs/direct-emitter-pairs-2026-11-16.md.
2legacy240B records/480B logicalpixel,5rounds,30MiB256tile; odd inactive9 guards
before writes/originreads.8CPU+15owner/27NagaPASS;64GPUexact images versus serial
querygraph/errors0 but ALL8modes slower. REJECTED/no unchanged grouping sweeps.
OriginalDirect parity/cost/coldcache unproven; crossrun timing drift substantial.

OFF local-emitter batching: ../../docs/direct-emitter-batch-2026-11-16.md.
Legacy240B records unchanged; E9 uses2160B/logicalpixel and dispatchZ selection,
five local stages once, ordered visibility gather. E1 exact.7CPUtests/27full
Naga modules PASS; no GPU/performance acceptance.128tile33.75MiB vs old15MiB.
Originalbaseline timeout300s; candidateonly127s and serialqueryAB178.7s complete.
64exactF16images/errors0/8line+headlamp witnesses, no originalDirect parity/cost.
Localcandidate lighting68ms APIwait but sky/solar dominate; no coldcache claim.
REJECTED cost7/8modes even versus serialquery. Next compact storage/tile overhead,
not unchanged batching or memorybudget increases. Allowners terminal.

OFF masked sky-query initialization:
Full controlled Direct gate now REJECTED:7modes all1.6-2.4x slower than original,
56exact finiteF16 images/poisonstate1/8sky pixels, child23312terminal0/117.17s.
No unchanged reset-store sweeps/budget relaxation. Query batching/compaction
and graph dispatch/storage cost are next, NOT smaller clear deletions.
../../docs/direct-sky-query-initialization-2026-11-16.md. Removing13slot clear
alone is UNSAFE (stale state1). Candidate adds expected-bit guard before reads
in all5bodyaliases, preserves counted full stores;8CPUtests/6Naga modules.
156case actualGPU consumer-only probe:26stale reads prevented/26live preserved.
Fullproducer/graph/image/originalcanonical cost OPEN; do not activate from probe.

Rowattribution: ../../docs/seeded-fallback-bands-2026-11-15.md. Remainingcost
isupper/horizon; uppermixesnegative+farpositive, notpuresky. Need cohortproof
before far-field redesign. Splitguards/passcosts aren't additive; no FPSclaim.

Primaryterrain attribution: ../../docs/seeded-pass-attribution-2026-11-15.md.
Fallback dominates terrain-only compute (~98.6%); coveredoptimization notnext.
Timestamp observer QA splits passes/bind replay, leaves owner unchanged.
No fullRHI/production timing inference; exactobjectbuffers missingfromarchive.

RHI QA integration: ../../docs/seeded-terrain-full-rhi-2026-11-15.md.
CompletedrealABBAAB finalimagesstable but costNOTaccepted (drift/no reliablewin).
Zero recurringallocations/+640Bwrites. Need covered/fallback cost attribution
before redesign; localrastercoverage alone doesn'tprove wholeframe acceleration.
Pipelinecache creates compatible butdistinct BGL objects; observers need exact
structuraldescriptor matching. HeadlessVM borrowedF32 must be copied to owner
realm; strict admission stays. Failed initialreceipts aren't frameacceptance.

Seed resource owner/framegraph opt-in: ../../docs/raster-seed-owner-2026-11-15.md.
Per-view fixedtargets/224Bmetadata, explicitsubmit/discard/fencedretirement.
drawView encodeSeededPrimary replacestrace only on synctrue; falsecanonical.
No lateprimary/optics/trackedsolar mix. ActualGPUowner4x2 emptyfallback4MRTexact,
syntheticseed8pixels depth10; framegraphmockonly, no ordinaryterrain/FPSclaim.

Seed admission/split modules OFF: ../../docs/raster-seed-dispatch-2026-11-15.md.
Owned frame descriptor and shared224B reader, two disjoint selectedmodules.
ActualGPU10maskcases/exactlyonce/canaries,12tests/Naga. Review coverage/sign
key omission fixed+GPUretested. EpochsCPUonly; descriptor
is not geometryauthority. No ordinaryRHI seedproduction/scheduling/FPS claim.

Covered primary stage OFF: ../../docs/raster-seeded-primary-2026-11-15.md.
SharedWGSL appends object-only clone, canonical/secondarysource unchanged.
Selectedstage excludesplanetqueries; invalidseed returnsresolvedfalse, canonical
fallback must be separate/disjoint. No RHIscheduling/seedtargets/hostidentity
or nativeactivation. ActualGPU6primitive+10invalidcases/18tests/Naga. Equaldepth
objectswin afterreviewfix; no livecharacter/FPSclaim. Next resource+maskcontract.

DenseLOD architectural audit: ../../docs/view-lod-dense-gpu-2026-11-15.md.
Currentwebgpu-frame-targets encodePrimarySurfaces runs AFTERtrace dispatch;
addingtile doesn'tskip scalarprimarywork. Next explicitrasterfirst/preseed and
canonicalfallback/objectocclusion/sourceviewidentity, not silentcallbackmove.
Dense113471tilepixels allcanonicalhits,17219otherhits+1unknown needfallback.
Atmosphere/secondarycost separate; no fullsceneimage/FPS acceptance.

Opt-in terrain GPU publication: ../../docs/terrain-surface-publication-2026-11-15.md.
rhi/terrain-surface-publication.mjs serial latestgeneration preparation/frameboundary
swap/fenced retirement+explicitfailure retry. Emptyframecancel reviewfix tested.
Actual1generationGPU depth/query preserved;29focusedtests, multi-swapmockonly.
Host rebasing/BVH still synchronous; no worker-browser-GPU/physics/FPS admission.

Terrain CPU generation owner OFF: ../../docs/packed-relief-preparation-owner-2026-11-15.md.
Oneactive+onelatestpending job, copied source/frame, workertransfers, latestonly
CPUready, invalidation/deadline/disposal. Does not atomically publish GPU/physics;
browserentry notexecuted, no scene registration or FPSclaim.7tests/realNodeworker.

Paired static surface explicit planetMaterial/rayPlaneDepth forwarding:
../../docs/adaptive-relief-ray-plane-2026-11-15.md. Defaultsfalse; invalid
combination rejects before allocation, existing disposal preserved. Actual
adaptive raster depth.115mm/4225pixels passes2mm.27focused tests. Not scene
activation, scalar replacement certification, native parity or FPS acceptance.

Visibility scaling source audit: ../../docs/visibility-scaling-audit-2026-11-14.md.
Grass already has bounded tile/density LOD and instancing. Inspected combined
trees/static submission lack cluster projected-error selection; no GPU acceptance.
Geometry scaling does not solve atmospheric relief-query cost. Keep shared
prepared asset data and per-view selection separate from backend submission.
Initial shared-mesh submission primitive: ../../docs/rigid-index-ranges-2026-11-14.md.
Optional bounded ordered indexRanges share one pass/uniform slot; empty host
entries are removed before first-depth-clear selection.18CPU/mock tests, no
active forest selector, native parity, GPU image or FPS acceptance.
Follow-up branch candidate DOES attach flat forest clusters:
../../docs/forest-cluster-culling-2026-11-14.md. Ground remains unconditional,
shadow casters remain full mesh.41CPU/mock tests, no GPU/FPS/native acceptance.
Do not confuse flat conservative culling with hierarchical LOD or occlusion.

Opt-in scene-buffer content identity: ../../docs/scene-content-identity-2026-11-14.md.
CPU comparison cost: ../../docs/scene-content-cost-2026-11-14.md. Exact word
comparison replaces per-byte callbacks; 100k-triangle no-op-queue median falls
69.70 to 2.33ms. Not real upload/FPS evidence; default remains OFF.
Admission audit: ../../docs/solar-history-integration-gates-2026-11-14.md.
Tracked RHI keys now include live target generation/dimensions (SCN2 prefix);
standalone SCN1 remains compatible. Resize tests are CPU, not GPU qualification.
Next: positive canonical primary ownership and RHI submit/abort lifecycle.
Managed lifecycle now explicit opt-in: ../../docs/solar-managed-submission-2026-11-14.md.
Original branded owner plus separate submission controller; canonical fallback
while waiting/failed. Host integration tested, GPU controller tested, not full RHI.
Subsequent full-RHI managed run: ../../docs/solar-managed-full-rhi-2026-11-14.md.
Canonical ray-primary/distant authored scene, no raster Rocket;14frames converge,
displayexact. No HDR/mutation/balancedcost or ordinary FPS acceptance; startup176s.
Real sphere-content mutation follow-up: ../../docs/solar-managed-mutation-rhi-2026-11-14.md.
42historyframes,3resets/6reuses,6storedHDR+display comparisons pass. Generation
only key differences. Not independent Gbuffer depth proof or ordinary FPS.
Positive primary admission: ../../docs/solar-canonical-primary-admission-2026-11-14.md.
Dispatch-local encoder/pipeline/target/view certificate after actual trace;
custom primary/afterPrimaryTrace refused. Captured source/pipeline drift rejects.
Host tests/review only; previous GPU archives predate guards, no default promotion.
Solar history validation accepts null/undefined success; non-null resolved GPU
errors reject publication as do rejected promises. Always wait for queue fence.
Post-change actual28frame GPU smoke: ../../docs/solar-history-lifecycle-gpu-2026-11-14.md.
Synthetic primary depth, not full-RHI/FPS or resolved-error GPU branch evidence.
Do not indiscriminately key albedo textures; authenticate cached closures first.
Private exact packed-byte copies keep unchanged uploads stable; changed/throwing
writes and terrain/relief swaps invalidate before reuse. GPUplans or escaped
refit output refuse identity.16tests+scopedreview. Not a complete history key:
assets/depth/uniforms/sourcebank/fences remain separate gates. DefaultOFF.
RHI trackSceneContent opt-in nowpacks owned generation before bank-bound uniform
key, refuses knownexternalprimary/raster/refit paths.23CPU/lifecycle tests and
scopedreview, no GPUacceptance. Trackingpersists after prep failure untildisposal.
../../docs/scene-content-history-key-2026-11-14.md; assets/depthcoverage stillopen.
GPU mutation control now28frames spherebuffer-fed syntheticdepth,genchanges
resetexact and2completedreuses. Notrealprimary/fullRHI/FPS qualification.
../../docs/solar-content-mutation-2026-11-14.md/rawpairs+keys+source replay.

Explicit scaled-primary metric depth:
Opt-in mapped atmosphere is now routed via RHI.drawView request, source-bank/
renderer-branded owner and replacement framegraph dispatch. Caller owns submit/
discard/disposal before RHI teardown. Disabled-map fullRocket executed; postreview
host guards CPU-tested only. See covered-sun-shadow-query-2026-11-13.md for scope.
Optional atmosphere map owner: rhi/atmosphere-shadow-map-pass.mjs, explicit
group2 +144B perviewuniforms/fallbackdepth, borrowedscene/output/map. Onepending
encoder, submit/discard/fenceddispose. Actual6roleGPU matches qualifiedruntime
buffers; no ordinaryregistration/performance. docs/covered-sun-shadow-query-2026-11-13.md.
Optional rayPlaneDepth:true is metre planet-only, default OFF; shared shader
and rigid owner validate camera-relative projection and pack viewport words
96/97/99/100 on private frame. Actual six-view owned GPU matches QA raw bytes:
docs/primary-ray-plane-depth-2026-11-13.md. Not ordinary integration/FPS proof.
Planet primary is two-sided (cullMode:none), matching resident query behavior;
static/late remain back-culled. Actual4-view real-patch GPU coverage below missed
4225pixels before fix and0after; other view raw buffers/static controls unchanged.
docs/terrain-primary-coverage-2026-11-13.md. Depth2mm gate STILL FAILS up to3.949mm;
do not loosen it or infer scalar coverage/precision/default acceptance.
Disposal fence rejection must propagate BEFORE owner/target destruction or lease
release. Existing disposal attempt reset permits retry; seven deterministic host
tests in character-rhi-retirement.test.mjs cover refused fence with both primary
owners. See docs/rhi-fence-retirement-2026-11-13.md. No actual device-loss recovery
proof; do not assume a failed fence confirms loss. Upload-error texture retirement
now has the same retain-on-failed-fence rule, aggregating original/fence errors;
12late/static/planet mip/upload controls plus7disposal controls pass. Textures
remain in rigidTextures for eventual fenced scene disposal; bitmaps always close.
Explicit planetary material: docs/planet-primary-material-2026-11-13.md.
planetMaterial:true creates separate primary129 producer with albedo*.68;
terrain passes canonical roughness.82/reflection0/emission0. Static128 default
WGSL/raw outputs unchanged. CPU/shared decoder recognizes exact128/129, clears
unwritten hit3UV and retains body classification. RHI routes handles to static/
planet owners in one batch; never clear shared depth once per owner. Actual
GPU controls +fullRocket image qualify material fix, not all views/FPS/default.
RHI-owned primary API: await uploadPrimaryMesh(mesh,{colorURL,flipY,repeatTexture})
then drawView(view,{primarySurfaces:[{mesh:handle,frame:Float32Array104,material}]}).
Prepare uploads before beginFrame (new owner needs its frame arena initialized).
Metre-local static geometry only in this owned default path. Mesh arrays snapshot
before upload awaits; textures/mips/jobs share existing rigid lifetime/fence.
Owner beginFrame once per real frame, dispose after upload drain/GPU fence.
Cannot mix ordinary primary list with external callback or optical-frame path.
Actual fullRHI owned-route evidence: primary-surface-owned-rhi-20261113/gpu.zip;
material response/headlamp and exact restored display/HDR pass. Not scene
activation, scalar terrain suppression, shadow parity or FPS acceptance.
Pre-lighting insertion boundary: `rhi/webgpu-frame-targets.js` dispatch option
`encodePrimarySurfaces` runs after Trace ends, before observation/direct light.
It borrows encoder, hitView/albedoView/materialView, dimensions and eye viewport.
Never submit, retain, destroy borrowed targets or silently swallow failure.
Output-only dispatch does not invoke it. This hook alone skips no scalar work
and has no game activation. Tests: `tests/primary-glass-demand-host.test.mjs`.
RHI creation option `primarySurfaceEncoder` defaults null; forwards viewSlot,
view/frame and copied uniformData. This is a synchronous borrowed encoding hook,
not a resource owner: prepare/upload beforehand and fence caller-owned retirement.
Thenables abort the frame before observation/light, but cannot cancel arbitrary
caller async code; never start asynchronous work inside this callback.
RHI supplies `sceneHitView` from existing copyMetricDepthForCharacter before
invoking the producer, plus borrowed depthView. Ordered reuse across eyes/late
passes is safe; never retain. `rhi/primary-surface-batch.mjs` maps prepared
mesh/frame104/material lists to createRigidPrimaryPass, clearing depth on first
draw per eye (whole attachment clear), loading thereafter. Late rigid retains
its own fresh metric snapshot/clear policy. Caller owns beginFrame and fences.
Actual far-base batch execution: `tools/planet-overview-raster-gpu.mjs` third
argument `batch`; archive `docs/evidence/planet-primary-batch-20261113/gpu.zip`.
All raw hit/albedo and PNG outputs equal direct control byte-for-byte,400pixel
metric occlusion retained. This qualifies adapter encoding, not full RHI/light,
near composed terrain or FPS. Replay: planet-primary-batch-evidence.test.mjs.
Static primary consumer: `ray-pro-gbuffer.js` masks UVs to zero for flags128,
because the three-target producer never writes hit3. Preserve existing bit64
radiance/motion decode and low classification bits. Match exact128, not arbitrary
mixed flags. Full loader test uses poisoned stale UV; native Naga validates the
actual consumer with its texture bindings. Actual GPU probe:
`tools/static-primary-consumer-gpu.mjs <webgpu/index.js> <absolute-output-dir>`;
D3D12 report/source in `docs/evidence/static-primary-consumer-20261113/`.
Poisoned static UV clears while ordinary UV/material/depth remain intact;
no full lighting/scene or FPS acceptance. Regression:
`node --test tests/static-primary-consumer.test.mjs tests/ray-primary-gbuffer.test.mjs`.
This closes a material-consumer hazard, not scene routing or FPS acceptance.
../../docs/planet-overview-raster-2026-11-13.md. Default WGSL/raw outputs unchanged;
scaled-primary camera.w carries exactF32 metersPerUnit, depth/occlusion staymetres.
Actual admitted Moon-view photo/material raster and400pixel metric blocker pass.
Default/scaled Naga validate; no game/full-frame/nativeGPU/FPS acceptance.

CPU-only projected geometric LOD admission:
../../docs/geometry-screen-lod-2026-11-13.md. Actual projection scales/viewport,
metre camera sphere, externally certified displacement, off-axis depth term,
outward core arithmetic. Unknown/sampled errors and near overlap keep reference.
Base-only overview now has the CPU radial certificate documented in
../../docs/planet-overview-lod-2026-11-13.md, with source identity checks.
This is not runtime LOD activation, GPU-v4/shadow/reflection/physics policy,
native integration or FPS acceptance. Preparation is offline/residency work,
never a per-frame coverage scan.

New atomic raster/BVH owner, QA-only activation:
../../docs/rebased-static-surface-2026-11-13.md. Snapshot before awaits, private
both-path publication, borrowed materials, pending-encoder guards and fenced
rollback/disposal. Actual paired4225ray and raster buffers match split bytes.
No physics/scene/native/FPS acceptance; original raster2mm gate remains false.
Actual scene insertion map and finite CPU domain routing:
../../docs/static-surface-integration-boundary-2026-11-13.md. Late rigid drawing
does not replace primary/atmospheric scalar work. Preserve uncovered ray segments;
CPU partition always scalarReplacementCertified=false, not a GPU skip certificate.
OFF GPU plane-domain interval router now executed52cases:12UNKNOWN/17DISJOINT/
23OVERLAP, F64 uploaded-coefficient replay passes. Exact F32 planes only;
inner/outer uncertainty bands retain fallback. No F64-geography/v4 authority.
Prepared mesh domains now derive outward bounds from final F32 vertices before
owner awaits. Real geographic domain/rays included in119GPU controls; current
owner/raw payloads requalified unchanged. Containment !=complete scalar terrain.

Geographic raster/query qualification is NOT accepted:
../../docs/geographic-raster-query-2026-11-13.md. Existing primary raster owner
versus same prepared triangle CPU oracle differs by3.214mm on4225pixels;
2mm gate failed. Investigate rather than silently widening the tolerance.
Camera uses rebased model, zero camera and existing ray-match projection.
Diagnostic1/256pixel setup reduces sampled raster residual to0.107mm, but is
not a portable bound/driver rounding proof. Actual1m displacement is detected
at all4225pixels; original2mm gate remains false, archived report accepted=false.

F64 LOCAL mesh to existing static BVH adapter:
../../docs/rebased-terrain-query-adapter-2026-11-13.md. Rebase anchor-origin
before rotation/addition/F32 cast; explicit right-handed frame and required UVs.
Prepared meshes now reproduce packet geometry; caller-owned edits require joint
republication. Actual v2 six-ray and base DEM68ray tests are separate from raster
or ordinary integration: ../../docs/geographic-mesh-query-2026-11-13.md.
Actual small GPU query passes, but alternative triangle geometry is NOT a
certificate for scalar v4 relief or a scene/native/FPS integration.

Parent-local cache full-RHI cost is rejected despite exact sampled output:
`../../docs/parent-cache-full-rhi-cost-2026-11-13.md`. Two QA group2 textures
preserve canonical groups0/1, but 85.8MB of precomputed scans did not recover
baseline cost. No default registration or repeated blind cache/bound sweeps.

Packed grass integration: ../../docs/forest-grass-integration-2026-11-09.md.
One aligned dynamic-offset frame arena per view, bulk upload, borrowed rigid
palette and depth/shadow targets. Pin buffers through actual submit/fence;
discard abandoned encoders. Never alias eye arenas or destroy borrowed inputs.
21 actual GPU frames preserve all3MRTs; isolated CPU timing is not game FPS.

# Air Render Architecture

IMPORTANT actualgame-clock audit: ../../docs/solar-game-clock-admission-2026-11-14.md.
Direction-fixed normalclock fixtures are NOT ordinaryworld: app rotates Sun.
Sampled120realupdates yield120exact resets/0reuse. Do not keep qualifying this
stationary experiment as mainFPS fix. Host gates prep on12F32stable Sun frames,
without key relaxation;30host tests. Next moving-world transport/startup work.

Browser QA readiness/diagnostics: ../../docs/solar-history-browser-qa-ready-2026-11-14.md.
One4196loopback sourceHTTPS process;7HTTPsources exact, no browser access/GPUproof.
Read-only submission counters commit after validated completion; scoped trial
getStatus captures its renderer.18host tests; rootdist/4173/public untouched.

Ordinary host trial: ../../docs/solar-history-browser-session-2026-11-14.md.
Localexplicit dryRocket query, shared engine/render session, deferredprepare,
coalescedresize/source, fencedownerrelease and menuclose.48host tests/ESMbundle;
no browserGPU/default/deploy acceptance. Preserve oldrootdist/4173.

Late raster admission: ../../docs/solar-managed-late-raster-2026-11-14.md.
Pendingrigid/character flags no longer reject background history: late composition
follows cached integral. ActualRocket144frames/72reuse,6HDR/displayexact,
6358pixelmodelwitness. GPU8.126->6.881ms observed, not ordinarynear-pad/browserFPS.
Animatedcharacter onlysource-order reviewed; customprimary/refit remain refused.

Managed SCN3 normal-clock follow-up: ../../docs/solar-managed-clock-cost-rhi-2026-11-14.md.
Actual144measured/72reuse; rawtime/tick change,51owner-derived lanes stable,
HDR/displayexact. Atmosphere1.507->.0655ms; wholeframe8.061->6.619ms observation,
not identical-work attribution across allpasses. Staticcamera/Sun, no rasterRocket.

SCN3 balanced full-RHI cost: ../../docs/solar-managed-cost-rhi-2026-11-14.md.
144measured/72reuse, sixABBAAB;8.454->6.685ms GPU, alluniforms/HDR/displayexact.
Both roles track content; static/frozen canonical primary, no raster Rocket.
Not untracked production/moving/browser FPS. Startup170s; no default/deploy.

Owned scene-texture identity: ../../docs/scene-texture-history-identity-2026-11-14.md.
SCN3 adds imagery epoch, unavailable during all pending/superseded writers or
failure/disposal; canonical fallback precedes key packing/scopes.25host tests
and scopedreview, no new GPU/default/FPS acceptance. Conservative, no pixel hashes.

Source-bound normalclock follow-up: ../../docs/solar-history-normal-clock-2026-11-13.md.
Explicit dryWaterSource RHI capability rejects wet/malformed scene uploads.
Projected owner derives lanes from its own ready trace+canonicalatmo bank;
branded pack after finalwrites. Actualv4RHI advancingtime/tick144frames,
72reuse receipts/HDRexact+4resetcontrols, median12.780->10.093ms at512x320.
Not ordinary788x559/movingFPS/startup/native acceptance. Both defaultsOFF;
production complete scene/depth identity still absent. Readiness guard CPUtested.

Dry dependency audit: ../../docs/dry-water-source-audit-2026-11-13.md.
primaryWaterfalse alone retained wave graph. New manifest dryWaterSource=true
opt-in removes it, requires explicit primaryWaterfalse and future disabled-water
packet/generation admission. Not wired to RHI/default/native. Actualv4 trace
83279->74161chars/atmo61634->59109/Naga, no GPUcost/image acceptance. Limited
source projection unions traceMain+canonical atmosphereMain; failclosed aliases,
for-initializer shadows/layout changes. External depth producers remain caller-owned.

Solar paired follow-up: ../../docs/solar-history-pair-2026-11-13.md.
Partial-cycle moving controls FAILED; never promote their ~20%observed timing.
Canonical warmup now harvests selected term within the same12query integral and
displays fullvalue. Corrected actualv4RHI ABBAAB:72measuredreuse receipts, HDRexact
static+4resetcontrols; median12.845->10.093ms at frozen512x320. Not ordinaryFPS,
moving acceleration or startup acceptance. DefaultOFF; fulluniform key remains.

Frozen solar fullRHI: ../../docs/solar-history-full-rhi-2026-11-13.md.
Scene7+history2 failed device8; actual pass now packed singlebinding with disjoint
halves and owner-authenticated high16 half index. Twelve phases then finalimage
exact in authored512x320Rocket. No pairedFPS/startup/moving acceptance. Optional
sourcebank/framegraph hook, full uniformbytes after finalwrites plus caller scene
key. Keep historical unpacked archives distinct. DefaultOFF, no deployment.

OFF frozen solar-cycle transaction: engine/render/solar-cycle-lifecycle.mjs;
docs/atmosphere-solar-cycle-2026-11-13.md. Commit only submitted work, discard
without phase advance. Actual owner still needs previous/next FP32 buffers and
complete input fingerprint; this host protocol alone supplies neither. Later
queue/device failure requires invalidation, not reuse of a submitted ticket.
Optional rhi/solar-cycle-history.mjs now owns pingpong resources;14actualGPU
readbacks/6pixels verify discard, fullcycle, reuse and reset. Synthetic estimates
only, no fullRHI integration. Publication awaits explicit validation+queue fence;
confirmed loss forbids publication. Partial allocation rolls back before encode.
OFF atmosphere-solar-history-pass.mjs now executes actual atmosphereMain with
synthetic primary inputs:14GPU output pairs, completed/reset F16 exact; Naga.
Requires matching fulltarget mono metadata (no offset). Prep+retirement failure
retains AggregateError.retire retry. Sourcebank/framegraph/fingerprint and real
scene cost still NOT wired/qualified. See solar-cycle doc Owned Finite-Primary.

Cache backend agreement: ../../docs/parent-cache-gpu-agreement-2026-11-13.md.
ActualRTX4104scanrows bitexact; cached279rootrows byte-identical to uncached.
QA texture group2bindings0/1, twoRGBA32F, explicit224MiBCPU/96MiBGPUpayloadcaps.
Not a production resource contract. FullRHI integration must retain original
group0/1 identities, exact packet cache key and fence lifetimes. No ninthSSBO,
default use, performance, universal numerical or mobile acceptance established.
Corrected sample fixture observes4104distinct rectangles; earlier4104rows had
duplicates and remain historical. Packet SHA identity !=cache format version.

OFF parent-grid cache preparation: ../../docs/parent-local-grid-cache-2026-11-13.md.
Private F32x8 records reproduce intended4x4 scans; explicit budget before scan,
copyAtlas returns separately budgeted caller-owned memory. Real coarse+fine
atlas85.82MB, significant mobile cost.5tests/CPU actual128records pass; no GPU
resource contract, numerical backend agreement or FPS acceptance. Do not put
preparation in frame loop or activate rejected parent-local shader by default.

Preparation telemetry: ../../docs/relief-preparation-release-2026-11-13.md.
Main65ef23297 published with immutable per-bank leaf transition snapshots;
queue/preparation wall times are NOT GPU or isolated compiler times. Status may
return active fallback after cancelled lease release. Preserve rejection identity
and attempt guards; no timers or per-poll array rebuilds. Public delivery does
not establish visual/FPS/native acceptance.

OFF exact-demand scheduling: ../../docs/aerial-volume-demand-protocol-2026-11-13.md.
New builder/owner/QAadapter add small currentGbufHit0->r32uint bounds pass,
then volume producer/unchanged resolve. Budgetbothtextures, no9thSSBO; clearS
validity before culling. Unsupported numeric profiles retain FULLwork. 24Naga,
7actualGPUcorner-oracle controls; fullRHI cost REJECTED despite12HDR/displayPASS:
../../docs/aerial-volume-demand-result-2026-11-13.md. Need real reuse/fallback
reason/node counts, not more cutoff/shape tuning. No ordinary registration.

OFF camera-volume prerequisite: ../../docs/aerial-volume-contract-2026-11-13.md.
Source/3Downer OFF;15tests/16Naga +actual2RTXpipelines/32syntheticlookupPASS.
Metric depth weights, pairedRGB, sampledSunmask mismatch fallback (NOT bound).
Full-RHI follow-up ../../docs/aerial-volume-rhi-result-2026-11-13.md:12HDRpairs/
12realvolumeencodes PASS. Cost followup ../../docs/aerial-volume-cost-result-2026-11-13.md:
12newHDR/displayPASS, wholecost REJECTED/viewhorizon+55%; no ordinary admission.
Next exact current-frame finite-primary demand must include complete corner/
upperdepth footprints; no leader-only sky culling or threshold sweep.
F64host reference tools/helpers/aerial-volume-demand-reference.mjs has4CPUtests
including full512x320/odd views. It does not establish GPU/F32 mapping equivalence
or implement culling. Future skipped nodes must be invalidated each frame.
Dawn caught orphaned entry
attributes Naga accepted; replace authenticated attributes with function.
Endpoint-relative canonical quadrature is not a cumulative cache. Specify terrain
shadow-boundary and surface-endpoint reconstruction before interpolation; retain
RGB S/T and canonical fallback. Horizontal footprint trial rejected; no retry.

Aerial RGB repair: ../../docs/aerial-rgb-field-2026-11-12.md.
Exact raw/runtime graphs authenticated separately; RGB uses paired horizontal
rgba32float texels (S/valid,T), unchanged binding10/2D layout. Double coarse width,
check limits; invalid producer/rescaled data uses ONE canonical fallback. Stable
channelwise Beer scaling, never scalar alpha. Naga/actual RTX pipelines+30storage
cases pass. Followup ../../docs/aerial-rgb-rhi-result-2026-11-12.md:12sameframe
finite-primary HDRpairs pass unchangedgate/rawreplay; actualproducer/resolve
dispatches recorded. NOT finalimage/visibility/cost/default release admission.

Post session reuse: ../../docs/post-session-cache-2026-11-12.md.
Three unchanged compute leaves use document cache with per-owner post-await
guards. Exact-code validated module sharing avoids duplicate cold tile checks;
retained/inFlight users pin modules, failures/retirement evict them. 55 focused
tests plus actual RTX pipeline identity/reuse pass; not dispatch/image/FPS or
ordinary cold-start acceptance. Blit/upscale/resources remain scene-local.

Pending overflow sharing: ../../docs/pipeline-overflow-sharing-2026-11-12.md.
Exact device-local inFlight identity outlives retained-LRU admission; overflow
requests coalesce until settlement without retaining ready overflow results.
Prune layouts against both registries, clear both on device loss/retirement,
and preserve every live consumer guard. 33 mock/session tests pass; not proof
of ordinary startup gain, persistent binary caching, or the reported stall fix.

Relief vector ABI audit: ../../docs/relief-vector-abi-audit-2026-11-12.md.
Browser binding18 capacity20635844B has1scalar tail; direct array<vec4f> loses
addressability and changes arrayLength. Logical packet extent is not capacity;
native allocates exact packet bytes. No source-only cast/padding admission.
10host/alias/Naga testsPASS, NOT GPU or startup acceptance; no new compile job.

Sharedpendingcacheconsumer fix: ../../docs/shared-pipeline-consumers-2026-11-12.md.
Register eachpending request's synchronousguard; anylive admitsimmutablework,
allclosed skipswork/device retirement authoritative. Clearguards onsettlement,
notonreadyhits. EachRHI mustcheck ownlifetime beforepublication.34root/22selected
tests+assemblyPASS; selecteddeploy43180195458SUCCESS/exacttrustedpublicrevision+
6bundles/4UIassets verified. Deliveryclosed/no repeateddeploy orTelegramtests.
NotGPU/FPS/startupacceptance; rootdist deliberatelyunchanged.

Local-emitter demand boundary: ../../docs/local-emitter-absence-2026-11-12.md.
OFF shared absence transform+F32 uniform contract,8Naga/3actualdrypipeline
observations (16..79ms), not output/startup/FPS acceptance. Specialize affected
leaves only, share unchanged graphs. Publish complete policy at realframeboundary;
pending ON must withhold lamp AND lens energy. Recheck bank/consumer generation.
DryDirect27completeoutput pairs now exact (5779c25darchive); otherfamilies/wet
remain OPEN. rhi/local-emitter-variant-owner.mjs is unit-tested, with no ordinary
activation. QA-only RHI wiring now exists:
../../docs/local-emitter-rhi-integration-2026-11-12.md.103focused/27presenter
checks, defaultfingerprints unchanged; actualintegratedGPU gate stillOPEN.
ActualGPU follow-up: ../../docs/local-emitter-rhi-result-2026-11-12.md.
12cohortlast images/HDR exact, but BothONwarmmax costFAIL; firstsubmit94.622s.
Remaining SpecularSolar42.170s/DirectPrepare16.878s, no unchangedretry/deploy.
Frozen per-realframe pipelines/effectivepacket; skip pending beforeencoder and
historycommit. Avoid compilePass/owner.prepare recursion and canonical-firstboot.

Startup priority follow-up: docs/terrain-first-sun-result-2026-11-12.md.
Eagerreflection admission moved aftermandatoryPost/character/refit awaits;
samepromise/failure/frame-demand lifecycle.22mock/order tests, NOstartupgain
claim yet. Stage-startgaps includeI/O/scheduling, not isolatedcompile duration.

OFF tiled atmosphere encoder: rhi/atmosphere-tiled-gather.mjs. One boundedrequest
buffer +32B/tileupload/readback; copyheader->dispatch->copycounters, NOT repeated
queue.writeBuffer overwrites within one encoder. Callerowns actual fence and must
abandon partial failed encoder. ActualRTX512x320horizon640tiles/144active:
174572queries/0overflow,byte-exactHDR,262176Brequests. Raw evidence+offline checks
in docs/atmosphere-request-gather-2026-11-12.md. Still scalarvisibility,640passes,
not runtime activation, all-state qualification or fullcost/FPS acceptance.

Full atmosphere integration gate: docs/relief-atmosphere-integration-audit-2026-11-12.md.
174572actualSunqueries vs273fixture. Reuse bounded query-owner lifecycle, explicit
UNKNOWN and actual gather/resolve accounting; naive per-pixel queue not qualified.
Group3 does not enlarge storage-buffer limits. Local HTTPS loopback is optional
same-process alias; see docs/local-loopback-listener-2026-11-12.md, restartblocked.

Optional exact96B workidentity validation: docs/relief-work-provenance-2026-11-12.md.
Radial produces raw-word tag before reset; controller compares entire request.
Epoch must own global data AND shader graph/policy. Actual stale positives
reject and knowninside staysUNKNOWN. Debug buffer/bindings/cost not free; fast
path without tags still requires exact ordered matching views. Not runtime-ready.

Typed parallel queue OFF: docs/relief-parallel-queue-2026-11-12.md. Init/process64/
finalize; atomicAdd slots, bounded per-ray reservation and fail-closed rollback.
Same96B ABI with typed U32 ray/depth/epoch at12/40/44; do not transport metadata
through subnormal f32. Actual5epochs273clear/perraycountsexact/~11.4..11.8ms late;
negative cases safe, not fullframe/P95/platform acceptance. FirstCASfail retained.

Full queue negatives: docs/relief-gpu-queue-negatives-2026-11-12.md. Actualcapacity
512/staleepoch/roundlimit failclosed; changed root changes traversal. Reserved
query count includes pending children, not equal evaluated count until drain.
Harness marks whole generation UNKNOWN while pending; not per-ray partial exit.

Actual GPU-generated queue integration OFF: docs/relief-gpu-wavefront-2026-11-12.md.
273rays/12077queries across5epochs, per-ray reference counts exact; active-count
guards plus reset/evaluate/controller ordering.32forced waves cost~25ms after
initial transient, includes empty waves/control log copies. Not prerecorded
replay, fullframe FPS or runtime acceptance. Preserve pending/fault UNKNOWN.

GPU queue controller OFF: docs/relief-queue-controller-2026-11-12.md.6actual
RTX control fixtures pass. Input/output buffers physicallydistinct; one invocation
mutates queue/ray state. Guard stage invocations by GPU active count, not capacity.
Indirect XYZ offset16. Finalize only nofault/noUNKNOWN/no pending queue, never
from cleared-leaf counters alone. Full pingpong traversal/performance still OPEN.

Resident prerecorded relief replay: docs/relief-resident-replay-2026-11-12.md.
Same12077queries/70passes in one submission, disjoint aligned views, all bytes
exact.30samples late9.3..9.7ms with P8->P0 telemetry; not GPU-generated adaptive
queues or fullframeFPS. Next bounded GPU queues/indirect counts and fail-closed
overflow; keep preparation and readback cost separate from timestamp interval.

OFF host wavefront reference: tools/relief-wavefront.mjs; tests/relief-wavefront.test.mjs.
Per-ray budgets and complete interval coverage; only strictly positive complete
field bounds prove clear. Atomic epoch/ticket checks reject stale/reordered
results; cancellation invalidates in-flight work. Four CPU tests only, no GPU
queue/F32 interval upload or runtime acceptance yet. Never treat exhaustion as clear.
Follow-up GPU workload (AIR_RELIEF_WAVEFRONT=1 tools/relief-split-gpu.mjs):
packReliefWavefront encloses endpoints in F32; bind ranges limit runtime arrays
to active count. Actual273rays exhaust34944queries/19batches, allUNKNOWN on
RTX3060Ti, therefore REJECTED, not runtime integration. See handoff/evidence ZIP.
Cell tightening also rejected: docs/relief-wavefront-diagnosis-2026-11-12.md.
Same FIFO CPU replay succeeds; GPU coordinate/enclosure inflation remains.
Instrument intermediate reasons before altering error reserves or queue policy.
Parent diagnostic capture now localizes67m witness to.558degree latitude range;
zero hierarchy fallback in160segments. QA DIAG-tagged outputs are NOT field
bounds. Preserve this distinction when decoding; see same diagnosis document.
Angle candidates remain OFF: docs/relief-angle-reserves-2026-11-12.md.
Atan-only improves query counts but not accepted runtime cost; asinUnion has
a symmetric inherited-error proof gap despite273clear samples. Never use that
all-clear count as certification or remove the default reserve without proof.
Safe asin partition option preserves unchanged symmetric source-error bounds
on closed gap-free F32 partitions.245/273clear,15465queries but121msGPU: still
OFF/costFAIL. Reviewer accepted coverage, not full RHI/transport certification.
Explicit parent latitude is a NEW arithmetic graph, not an asin bound fix;
source-only prototype must obtain its own scalar/GPU/cost evidence. Residual
28ray frontier has valid straddling parents, not failed GPU stages.
Explicit latitude NEWgraph GPU evidence now docs/relief-explicit-latitude-2026-11-12.md:
actual scalar execution2064/12305 changed,max2.08mm,9575enclosed;273clear but
98.894msGPU costFAIL. Own archive/scheduler replay, not old asin relabeling.
Explicit graph transforms now exact-body/comment-safe scoped; all6compiled
source bytes unchanged. Shared split-channel validation applies independently
of old numeric agreement; all5fixed NEWscalar enclosures and adaptive states
checked. This closes review hardening, not consumer/image/performance gates.

Split query candidate OFF: ../../docs/relief-split-2026-11-12.md. Fivepasses/
fourpipelines shareonepointpipeline, distinctimmutableactor/cameraroleuniforms.
Work96B(bound80+state16), separatepasses orderstorage, explicitcommonBGLs;
pinfield/hierarchy/cases/work/roles tillfence. Exact2461records in5batches,
missingcamerafailsclosed. Epoch/view+changed-input lifecycle stillrequired;
theseareQA bindings,NOTnative/browserregistration orproductionacceptance.

Terrain hierarchy sidecar OFF: ../../docs/height-envelope-query-2026-11-12.md.
SeparateAHE1u32packet,not silentexistingreliefABI extension. QA0:0binding is NOT
production slot. Publishcanonicalfield+hierarchy revisionatomically,checkactual
storage/maxBufferlimits,retireoldgenerationonlyafterfence; arraysmutablebyowner.
8192dimensionlimit canmean447MB,not minimumWebGPUguarantee. RTXcomponent1036
queries only; noRHI/continuousvisibility/FPS acceptance. Legacy sourcesunchanged.

QA source reuse: tools/helpers/local-shadow-method-rhi-pair.mjs option
reuseEquivalentSource=false bydefault. Explicitlayouts/no descriptororbindhooks
whenenabled; identicalcode shares onecandidate ONLYperoriginalrecord. Fourmethod
buckets/sources/diagnostics retained with reusedFromMethod provenance; no claim
of4newcompiles.13unitTests coverdefault/nondefault/state/hook isolation.
FullRHIvisibilityloop stillcostFAIL: ../../docs/local-visibility-loop-rhi-2026-11-12.md.

Local visibility loop candidate: ../../docs/local-visibility-loop-2026-11-12.md.
Shared ESM local-visibility-loop-source.mjs OFF; two exactfunctions only, same
sample/order/thresholds/resources. ActualD3D12 Direct95.398->37.689s,
Specular102.868->36.857s pipelineAPIwall,18exactseedcases each. Sourcegrew757B;
not coldstartup/FPSproof. RealanimatedBVH/terrain fullRHI and allmethod/pose
cost/transition gates NEXT before activation. Archivesa28eaa0c/84752fb4,
15testsPASS; oldcaptures/defaults notrelabelled. No paid Cursor retry.

Local-light compile diagnosis: ../../docs/local-light-compile-closure-2026-11-11.md.
Retained actual candidate Directlocal141.064s,Specularlocal153.983s pipelineAPI
walls; Directmodule16.08ms. Runtime shadow-method branches multiply textual
terrain/BVH callsites; no measured inlining count. Next bounded shared-source
mode-dependent emitter sample loop preserving positions/counts/order/exact2.5
thresholds, then changed-source GPUcompile/image/cost. No blind resplit/capcut,
unchanged retry, or claim that smaller WGSL guarantees faster compilation.

Exact root uniform-view preflight: ../../docs/character-root-uniform-preflight-2026-11-11.md.
ActualDawn/D3D12 13060 samebuffer storageRO+32Buniform at0/525056, twoGPUwrites
thenread-only pass produce exact rawwords;8released/no errors. Alias legality
only, NOT root math/fullRHI/Metal/refit/perf. Group3 collisions/actualalignment/
growth/writable scopes need admission; no renderer activation. Same physical
buffer needsUNIFORM at creation. No unchanged legality retry; archivefbf95918.

Optional local-shadow banks: ../../docs/local-shadow-method-2026-11-11.md.
Isolated ce72912ec/de60 source candidate, NOT default/root integration. Same
combined Direct/Specular dispatches, specialize before shader-cache key; F32
method bucket in bank identity. Pending setting changes must hold active UBO
method; publish only at real beginFrame, same for both eyes. Recheck cloud/
relief context and new reflection demand; drain jobs and expose errors, no
automatic retries.17mock lifecycle tests PASS, not full-RHI GPU acceptance.
Initial dry Labmethod3 now fullRHI verified separately:12exact images/full actor,
both pose cost gatesPASS/147released. Runtime transitions remain mock-only;
wet/Earth/Rocket/native still open. ../../docs/local-shadow-full-rhi-2026-11-11.md.

Per-view solar candidate: ../../docs/camera-solar-metadata-2026-11-11.md.
Exact camera OD once/view, separate16B uniform/storage, scene0:20 and pruned
producer0:0/16/18 +3:0. Never alias496B FrameUBO or scene inputs. Clear validity
before every view; current-bank publication and unready inline fallback required.
V1eager query costs~3.34ms without primary misses and FAILS3ground gates.
V2 implements exact8x8primary-miss demand afterTrace/beforeDirect; same16B/view,
valid2 means skipped and NEVERcached. All72HDR/RGBAexact, ground regressionfixed,
but noonhorizonP95FAIL1.2247; OFF. Fullsuite3593PASS/82skip. Longer prepared QA
schema changes sample population, cannot waive original failure/transition costs.
V3 shared packed-frame COST gate omits all new passes outside abs(Sun.radial)<.1;
inline math remains canonical, not visibility culling. All72HDR/RGBAexact but two
cost-OFF P95gatesFAIL; OFF. Fullsuite3602PASS82skip. Stop metadata tuning/retries;
review existing exactzero camera-source draft (no newpasses/resources), unqualified.

Latestreceiver-loopv3: ../../docs/lab-character-specular-rhi-2026-11-11.md.
Isolated5d244e5f5 keeps384B+180B flags, queryZ1/canonicalsampleloops and4cached
canonicalstages. FullcharacterRHI48imagesexact/212released, butall8median
5.45..8.33% FAIL5%; OFF. Earlierportable-v2 nocharacter timing doesNOT qualify
thisnewgraph. Fallback-texture ownership repair is independent and selected.

Portable external flags: ../../docs/rocket-specular-portable-flags-2026-11-11.md.
Dry Query/Local remove guarded UNUSED waterSurface binding17 and use owner-local
per-view reduced scene groups:6scene+2transport buffers=standard8. Four canonical
stages retain byte-identical source/layout/cache objects. Actual portable-v7
device8/adapter16,60canonicalRGBAexact, all10median/P95 gatesPASS; OFF pending
positive-occlusion/character/browser/native gates. Never silently raise limits.

External shadow flags: ../../docs/rocket-specular-external-flags-2026-11-11.md.
Canonical384B/four unchanged cached pipelines are source-tested, but actual
GPU rejected seven scene buffers+records+flags=9 against enabled device8.
Adapter advertises16 != requested/enabled limit. Candidate OFF; early admission
now rejects before layouts/compilation. Do not raise mocks/limits and claim
portability. Need fewer bindings or an explicitly qualified higher-limit tier.

Batch shadowcontract: ../../docs/rocket-specular-shadow-batch-2026-11-11.md.
Opt-in6stages/576B/direct45f32lanes, bounded per-view Z and noReduce. All10median
gatespass butstate9P95+9.21%FAIL; OFF. Nextseparateoptionalflagsarena fromstable
384Bcontinuation to avoid recompiling/coupling unrelatedSolar/Expand/Compose.
36MiB explicitbatchtilepreference is not a changedglobaldefault or VRAMmeasure.

PairedQA ownership: ../../docs/rocket-specular-retained-pair-2026-11-11.md.
Keep productiondocumentexclusive. Testadapter uses2officialfactories/oneactual
device/sharedimmutablecache; separatecanvas/scene resources, boundedlogical
descriptorbudget/fencedrelease. Actual195resources/0live atcleanup, butquerygraph
coststillfails5%. Not a productionconcurrent-scene API or wholeFPSqualification.

Rocket bootstrap rejection: ../../docs/rocket-pair-bootstrap-2026-11-11.md.
Pair bank rendersv3/32word thenv4/64word exactly, but canonicalv3fallback
median12.845ms vs6.619ms FAILS5%: dormantrootpreference must NOT activate.
Only specialized ordinaryRocket progressivepreview is selected, actualfirst
visible7.077sfromRHIcreate; adaptive source policy unchanged. Preview != full
lighting readiness/fastindividualcompiles/browserFPS/nativeparity.

QA primary-tail graph: ../../docs/relief-primary-tail-rhi-2026-11-11.md.
Shared16Bheader/112Brecord queue; seed->prepare->31boundedadvances->canonicalfinish
before lighting. Count unchanged afterseed, prepare indirectargs only ONCE.
Cache bindings by pipelinebank +scene/target identities; clear header before
primary, not arbitrary encoder creation. Serial QA borrows fenced resources,
NOT ordinary multiview immutable admission. Correct pixels but cost regression;
no game/native activation or full-platform claim.

Production headless RHI host: ../../docs/rocket-full-rhi-profile-2026-11-11.md.
tools/helpers/headless-rhi-host.mjs loads real factories/registrations from one
explicit source root and retains hashes, without app/DOM imports or GPU mocks.
Share typed-array constructors across VM boundaries; Dawn enum namespaces can
be functions. Point-detail scene packets require current pointFrames and late
rigid draws require rasterRigidPending; don't silently omit either in probes.
Full-frame offscreen execution is distinct from ordinary browser acceptance.

Secondary-origin host admission: ../../docs/secondary-origin-host-2026-11-10.md.
Browser strictsecondaryTransportOrigins defaultsfalse, applied per assembledbank
after querycomposition; native strictflag requiresisolatedoutdir. Sharedmodule
pruneschangedstages only, ABI/order unchanged.42Naga/twoexports not hostGPU/FPS.

Selected regional admission: ../../docs/regional-selected-admission-2026-11-10.md.
Minimal clean-main port admits strict fine-v1 only under ordinary dry-Earth
permission; coarse-only startup stays full. Selected3497PASS/Naga/native check
are not selected GPU acceptance. Later selected-only42buffer GPU equality is
recorded in ../../docs/regional-selected-gpu-release-2026-11-10.md; it compares
to an authenticated prior full reference, NOT current selected full execution.

Shared regional capability: ../../docs/regional-runtime-integration-2026-11-10.md.
Canonical shader/registration now lives in shaders/webgpu; world validator in
engine/terrain. RHI accepts regional-v1, preserves atomic data/source banks and
borrows the unchanged full-clear aerial pair. Five runtime Direct sources equal
executed archive bytes. Naga/source/lifecycle checks are NOT ordinary runtime
acceptance; game default and native profile selection remain unpromoted.

Regional source qualification: ../../docs/regional-relief-compile-2026-11-10.md.
Version1 may include602fine: NEVER coerce it to overview-only. A rejected header
can hide behind resident mesh and still produce32matching frames. Require schema
admission AND actual fine-height witnesses. Regional candidate preserves primary
fine math and5stage16B Direct; compile46.8->3.55s/28.0->3.64s. Not runtime wired.
Next integrate shared regional-v1 bank atomically with data, not another QA flag.

Storage initialization pass: ../../docs/direct-query-storage-2026-11-10.md.
composeOptimizedClearDirectTransport is browser/native shared runtime entry;
after A, B writes only8metadata fields and removes10Sun resets. Preserve biased
small-body origin/readiness and SKY13reset before partial scatter preparation.
Same464B ABI/cat/order; exact2newleaves, older factories/proofs unchanged.
Source-level736Bstore removal is NOT measured bandwidth; cost stillfails2modes.

Local initialization pass: ../../docs/direct-query-initialization-2026-11-10.md.
Browser/native isolated assembly invokes optimizeClearQueryInitialization AFTER
clear composition. Only one leaf/reset loop changes, same464B ABI/catalog/order;
older factories/proofs unchanged. Guard actual LOCAL branch, not any matching
Sun text. State4near lanes may retain poison fields; consumers must not use them.
Original5stage cost stillfails3modes, so default/deploy remain OFF.

Inactive query demand: ../../docs/direct-query-demand-2026-11-10.md. Uploaded
F32words35/90 prove disabled headlamp/absent integral-count line sources. Only
local body/character occurrences optional; producer/reduce/lighting MANDATORY
for cursor, ambient/emission/errors. Mask/depth copied at full indices before
filter; retained depths control indirect eligibility. Unknown state retains
queries; threshold is Math.fround(.001), fractional counts NOT guessed.

Mode-bounded Direct: ../../docs/direct-query-depth-2026-11-10.md. Shared table
uses uploaded F32mode14; head1/4/1, line1/3/5 with exact2.5line3,Sun1/10/1.
Host owner snapshots per-occurrence bounded depths BEFORE allocation; apply to
direct AND indirect-bank eligibility. Never skip stages/increase depth. RHI
captures immutable graph policy; cloud/default keep static. Native isolated
export shares metadata but ordinary native consumption remains OPEN.

Clear cost gate: ../../docs/direct-directional-cost-2026-11-10.md. Canonical vs
shared owner A/B fails4mode budgets under Chrome contention: keep default OFF.
Prior static1080p clear launches126.5M/408.5M without/with line capability;
these are NOT active rays or instruction counts. Bounded scratch29MiB vs1MiB.
Do NOT omit directLighting as local-only: it owns ambient/emission, and lighting
without local completion also violates cursor/readiness. Optimize demand/queue
with exact lighting and pool lifecycle, not more disconnected leaf splitting.

Clear Direct composition: ../../docs/direct-directional-composition-2026-11-10.md.
All3 existing query flags select18IDs/13modules and19/59dispatches in browser
and isolated native export. Five body IDs and two character IDs alias actual
pipelines, not just source. Same464B pool: kind3 directional vs kind2 local;
per-lane writes/serial errors, preserve sky/ring guards and canonical sampling.
Defaults OFF; numerical proof is not whole-game startup/FPS acceptance.

Local integration: ../../docs/direct-local-composition-2026-11-10.md.
464B overlay has explicit kind2/slot ownership; never reuse source distance as
returned root or overwrite sky rows. Parallel query lanes only write lane state;
serial reducer owns shared error. Emitted catalogs15 vs execution16/56 differ.
Cloud16B plan has no repeated IDs: inspect actual manifest, not feature flag.

Composed Direct pool: ../../docs/direct-query-composition-2026-11-10.md.
Reuse464B sky slot0 for later surface extinction, not appended48B allocations.
Sky/ring early-outs precede ANY writes; distinct phase/state meanings must be
translated explicitly. Three IDs reuse identical WGSL/layout/pipeline. Cloud
bank keeps16B ABI; plan-keyed owner lifetime unchanged. Default activation open.

Staged local shadow candidate: ../../docs/direct-shadow-queries-2026-11-10.md.
Actual shared factory240B/pixel, five32B query lanes and readiness at68. Unique
catalog9, execution50with lines/10without; cursor is per-pixel scratch, not a
mutated tile uniform. Both real GPU color variants match F32 words; invalid/
missing dispatches reject. NOT ordinary-browser/native activation or frame cost.
Integrate catalog vs schedule separately; do not repeat qualified microprobes.

Rocket compile boundary: ../../docs/rocket-compile-isolation-2026-11-10.md.
Headlamp and line sample loops retain repeated body/character query closures;
color-only stage splitting does not remove them. Current canonical body query
compiles independently, but is root-only and not ordinary-host activation.
Plan tiled producer/query/reducer with original early-out/order/interval math,
generation readiness and fenced immutable inputs; cost/equivalence gate before
changing browser/native schedulers. No cold-cache speedup or game fix yet.

Static query stage: ../../docs/static-mesh-query-2026-11-10.md. Reuse existing
BVH packets and canonical triangle predicate; four SSBOs, independent32B batch
slots, borrowed rays/results, submit/discard +queue-fenced ownership. INVALID/
EXHAUSTED are unresolved, never fake visibility. Actual full static forest query
qualification is NOT Direct/Specular/GI/game/native-host or frame-ms acceptance.

Static unlit primary material owner: ../../docs/raster-primary-material-2026-11-09.md.
Shared32B MRT/416Bframe, explicit flags128 (not late16/motion64), real material
Hit decoding, nearest immutable ray-depth occlusion. Actual GPU and Naga pass;
NOT game dispatch or FPS acceptance. Do not move the legacy prelit output early
or mask transport before actual secondary mesh/material visibility exists.

Shared prepared fog: ../../docs/local-fog-prepared-2026-11-09.md. Explicit
browser/root-native generator opt-in, unchanged128B/224B resources and lifetime.
Selected release has no native fog consumer; one shared shader does not imply
host feature parity. Baseline output bytes and historical pins stay unchanged.

Per-view demand: ../../docs/forest-view-demand-2026-11-09.md. Resolve/cache
actor once before drawView, retain conservative frame admission and projected
shadow demand, notify history after dispatch. Actor SSR reads arbitrary scene
pixels: never drop covered ray work without coherent reflection inputs.

Forest near/far owner: ../../docs/forest-cascade-integration-2026-11-09.md.
Two existing depth owners share one encoder/frame snapshot and whole-encoder
submit/discard. Optional224B/320B layouts are explicit; do not silently resize
default144B/240B packets. All casters enter both maps; preserve world frame/Z.
Component GPU execution is not native parity or whole-frame performance.

Required SVG atlas portability: `../../docs/static-model-cache-2026-11-09.md`.
ImageBitmap SVG failure falls back to bounded Image/canvas external-image source;
abort/revoke/close ownership is retained. Required rigid atlases propagate actual
HTTP/decode failures. Mac forest recovery remains unverified, not a GPU fix.

Optional game GI demand: `../../docs/indirect-game-demand-2026-11-09.md`.
Default exact, explicit reconstructed setting. Game scene +presenter full mono
phase0 qualification; RHI checks core/source/body and UPCOMING target limits.
Canonical prepares before reconstruction. Cached exact-fill extent plan rejects
8K4096tile overflow; generated frames retain real-view eligibility. One job,
latched failure, real-boundary publication/history reset and teardown drain.
UI distinguishes runtime-active from intent and unrelated owners. CPU/build
qualification is not fullscene/browserFPS/native/default acceptance.

Reversible indirect demand: `../../docs/indirect-demand-boundary-2026-11-09.md`.
Intent-only setter; real-frame ON/OFF publication resets histories via RHI.
Same-bank OFF waits for exact indirect; host owns its preparation. Late prepare
respects OFF, settings cannot revive a mismatched bank, re-enable reuses owner.
Host tests only; player eligibility/demand integration and native remain OPEN.

Reconstruction host seam: `../../docs/reconstructed-indirect-host-motion-2026-11-09.md`.
Explicit prepareIndirectContinuation reconstruction:true uses shared compiler/
cache/source-bank contracts; publish once at real-frame boundary, not completion
callback. Reset temporal/motion/exposure histories on switch. Prepared!=ready.
Outer readiness must include BOTH child readiness, including fence quarantine;
free outer capacity does not admit work after child failure. Optional API only,
no automatic game/default/native activation or unqualified field combination.

Sparse reconstruction owner: `../../docs/reconstructed-indirect-2026-11-09.md`.
pixelStride2 changes execution plan, NOT full camera or metric G-buffers. Six
storage textures +coverageSSBO; mask only adds one classify SSBO. Reset pixel
validity before maskskip. Sparse+fallback owners share pipelines and both-fence
lifetime. Preflight BOTH tile plans before allocation; propagate cancellation
inside child compile callbacks. Actual16.318ms component, no game/default/native
admission; preserve explicit missing/fill provenance and exact sample pixels.

Optional estimator policies: `../../docs/indirect-sample-budget-2026-11-09.md`.
Budgeted owner wraps exact compile requests; default4/pixel preserves identity.
Compact1/2 lanes keep allocation/dispatch upper bounds and root/ready protocol.
Sample-major4 permutation must update classify, pixel associations and resolve
together; never mix with compact budget silently. Both remain tools-only;
small measured savings do not qualify a new production architecture.

Staged field owner: `../../docs/staged-sky-indirect-2026-11-09.md`.
Pure engine frame matcher; owned124->128 snapshots before admission callbacks.
Producer plus tiled consumer share encoder; each slot owns80B domain, borrowed
textures pinned through both fences. Repeated submit returns identical promise;
partial encode requires whole discard. Explicit createWithSky Pro API only.
Actual two-Sun same-encoder validation is not VR/native/default acceptance.

Tiled exact owner: `../../docs/indirect-continuation-owner-2026-11-09.md`.
Pure view-local64x64 plan/dynamic uniform planes, bounded scratch/frames, current
496B browser packet padded into owned512B snapshot per encoded view. No cache/
interpolation; unsupported domain forces exact fallback. Classify owns state
reset; roots/readiness reset per tile, one compute pass with10ordered dispatches.
Fences register synchronously; failed fences quarantine until loss, partial
encoders require whole discard, null discard safe. Explicit clear/dry surface
Pro/RHI route, bank+resource ownership, missing canonical rejects entire frame.
Actual horizontal/vertical/stereo controlled pixels match static graph bitexact;
no default scene, primary-camera image, fullframeFPS or native acceptance.

Reference isolation: `../../docs/indirect-composed-reference-2026-11-09.md`.
Canonical hit oracle uses independent80B inputs/16B output,7SSBO; arbitrary
four-ray sky oracle wraps unchanged point graph into2x2 output +phase inspection.
Namespaced resources, same immutableG0/Sun, own poison/readback/fences. Root
pipeline may reuse only exact code/entry/layout. Diagnostic arbitrary rays MUST
NOT enter production geometry-reuse owner. Numeric9case agreement does not
implement bounded frontend tiling/lifetime, native parity or frame budget.

Indirect compile decomposition: `../../docs/indirect-sky-compile-split-2026-11-09.md`.
Continuation merges48B pixels/96B lanes into one bounded SSBO to
stay within8storage buffers;32B view-local tile and nonzero tags. Root stages
reuse unchanged exact query source; readiness is not completion. Ordered
dispatches, NaN-poisoned results, immutable inputs and queue fences are mandatory.
Six-stage classify89.8s, seven-stage trace85.3s; ten-stage scene/hit split has
one root pipeline reused3times. Initial largest stage18.6s; corrected GPU sky-
only smoke passes. Sampled hit/composed follow-up above is separate; fullframe budget and
host/default activation remain open; never equate added passes with acceptance.

Staged sky frontend: `../../docs/point-sky-frontend-2026-11-09.md`.
New point-sky indirect controller reuses bounded producer, requires explicit
trusted admission callback, snapshots final uploaded512B frame and actual scene
epoch buffers. Central compiler/cache gets exact per-stage layouts; bank identity
gates dispatch. Register submit synchronously; both producer/domain fences must
retire before reuse, quarantine failed fence until loss. Partial encode requires
whole-encoder discard, no fallback/retry. Explicit API only, no scene/default/
native/GPUfrontend/FPS admission. Exact fallback consumer is still large; small
producer stages do NOT prove fast startup. Five actual prepare modules NagaPASS.

Actual storage epochs: `../../docs/scene-geometry-epochs-2026-11-09.md`.
Scene-buffer owner advances opaque immutable tokens BEFORE every active terrain/
relief write, including point rebases and failed attempts. Inactive preparation
does not invalidate; transaction commit/rollback publishes/restores buffer+epoch.
`getGeometrySnapshot()` is allocation-stable until a real write/swap; disposed
owners reject. Never mutate exposed GPU buffers outside this owner. No frontend
sky activation/native equivalent is claimed by this dependency API alone.

Exact geometry lifetime: `../../docs/point-sky-geometry-reuse-2026-11-09.md`.
Private program/key tokens validate root read contract and snapshot F32 config/
reference plus F64 origin and immutable storage epochs; GPU buffers also match.
Shared bounded producer2geometry/3frames, sameencoder prefix reuse, postsubmit
queue reuse, fence pins, discard rebuild and loss quarantine. Host MUST advance
epochs on byte writes and retain borrowed storage; view is current-submission.
Actual changedSun23A/B/A records exact; stable component ratio.0772 after64warm,
14/16stable, rejected early trend retained. No game/native/spatial/FPS activation.

Staged point sky: `../../docs/point-sky-query-2026-11-09.md`.
Five shared stages, one exact body-query kernel reused for view/Sun roots;
real borrowed G0, typed manifest binds, no traversal in gathers/resolve. Actual
fullrelief child25856 exit0/7.360s;16identical images,3missing/tag controls reject.
Per-execution resets+graph+inspection diagnostic median19.202ms: NOT suitable
for unconditional100FPS producer. View roots dominate. Next exact geometry/
camera/config/residency lifetime split from Sun updates, prove changedSun reuse;
never skip view roots solely because retained2048rays all missed. No activation.

Borrowed sky producer: `../../docs/borrowed-scene-sky-2026-11-09.md`.
Optional sceneLayout/stage.sceneGroup retain actual G0 camera/terrain16/relief18;
F64 anchor-origin config only, no copied/rebased scene. Own config/domain/texture
slots and preserve fence/discard rules. Missing group rejects pre-allocation.
Real full-relief2048node data passed numerically but child exceeded120s total
cap: process acceptance FAILED, do not repeat unchanged or enable. Spherical
control exited0/10.468s. Next split point body visibility and integration with
stage timings; no scene/native/FPS activation or broad spatial qualification.

Optional sky-indirect graph seam: `../../docs/sky-indirect-integration-2026-11-09.md`.
Shared controller/explicit Pro preparation use central compiler+pipeline cache;
target dispatcher takes one variant OR canonical pass. Protect owned encoder
after input spreads. Match actual uploaded Sun/body/profile and F64 view origin
before forwarding input; elevation alone cannot reject stale Sun intensity.
ActualD3D12 controller image equals qualified house output,1/1retired/errors0.
Not scene-authored/automatic, no relief/cloud/native/fullframeFPS acceptance.

Frame-local sky producer: `../../docs/frame-sky-field-2026-11-09.md`.
prepare outside frame; stage immutable bounded slots; encode bake BEFORE obtaining
consumer group, share across eyes; submit before ticket.submitted fence. Encoded
abort requires matching discarded encoder; failed fences quarantine until loss.
Default3slots,32KiB each, no cancellation on changing frame Sun/anchor. Actual
D3D12 changing-Sun sequence retires3/3, not native/frontend/FPS acceptance.

Sky integration next gate: `../../docs/indirect-cost-profile-2026-11-09.md`.
The asynchronous field owner exact-keys anchor/Sun, clears current on set and
publishes after completion. Do not assume set-every-moving-frame supplies a
usable field. Need frame-coherent bake-before-consumer ordering and bounded
resource/submission lifetime, or proved approximation bounds. Never loosen
exact keys or bind stale radiance to make a benchmark fast. Not integrated yet.

Stochastic ABI: `../../docs/indirect-render-sample-tick-2026-11-09.md`.
FrameUniforms.prevCamUp.w (word123) is an exact f32 integer serial1..16777215,
zero historical time fallback. RHI/native own it per real frame, not per eye,
world tick or accumulation count; wrap to1. Browser upload explicitly overrides
mutable compare packets. Preserve512B allocation and previous basis.xyz. Shared
staged indirect is the only opted consumer. Native packing test and controlled
GPU path test are separate from ordinary native/browser performance acceptance.

Sky consumer input: `../../docs/sky-radiance-consumer-2026-11-09.md`.
Group2 texture+immutable80B uniform, F64 current-origin subtraction and exact-key
lease; stage/submit/fence or pre-submit abort, max3tickets, loss quarantine.
Null input requires canonical pass, never missing light. Actual GPUfallback
controls pass, not game-graph/native/image/frame-cost acceptance. Tiny tested
domain is not room-sized spatial qualification; canonical core stays compiled.

Actual sky-field adapter: `../../docs/sky-radiance-gpu-owner-2026-11-09.md`.
Shared bake builder +minimalG0(0/16)/G1(12/13), immutable512/64/512B buffers,
F64 anchor-relative packing, central compiler/submit callbacks, final queue fence.
Actual D3D12 A/halfSun/movedAnchor/OFF/A controls and4/4 texture retirement pass.
No active game graph/native parity or whole-frame acceptance. Consumers still
need exact fallback/domain policy and real occlusion. No independent private
async error-scope stacks; callback contracts must be validated by frontend.

Sky field lifecycle: `../../docs/sky-radiance-field-lifecycle-2026-11-09.md`.
Backend-neutral exactF64 dependency state, one serialized build, stale completion
rejection, consumer leases and deferred retirement. Default cap3 includes pinned/
retiring fields and reserved build. Retirement failure quarantines owner; no
automatic retry storm. Adapter build must publish usable resources; consumers
release only after completion fence. CPU lifecycle tests are NOT actual GPU
fence/graph/native acceptance. No runtime activation yet; domain/error gates open.

Native forest absence: `../../docs/native-forest-absence-2026-11-08.md`.
Shared forest profile disables only orbitalGeometry. CPU-only frame topology
comes from actual authored ring and is captured/admission-checked independently
of profile. Glass compilation/progress/demand uses primary_transmission(), not
world_geometry. Actual Vulkan21 binary artifacts exact; first timing cohort
nonstationary, no FPS claim. Other native world profiles keep legacy behavior.

Explicit orbital absence: `../../docs/orbital-geometry-absence-2026-11-08.md`.
Nonzero planet radius previously synthesized orbital geometry despite host
ring:null, rejecting browser forest frames without transmission. Shared
orbitalGeometry:false removes only that branch; renderer and frame both declare
absence before publication. Default WGSL exact; real D3D12 trace controls pass.
Do not weaken the transmission guard alone. Native forest activation is above;
other native profiles retain true. Ordinary browser image/FPS remains open.

Native forest/fog integration: `../../docs/native-forest-integration-2026-11-08.md`.
Shared WGSL, immutable128B per encode, distinct scratch+copyback after actor MRT
before DOF. Mono full-view only. Matching warmup publishes/clears all owners.
Actual Vulkan attenuation/alpha/resize-before-submit pass; not ordinary scene
image/FPS/XR acceptance. Never substitute shader validation for those gates.

Native rigid ownership: `../../docs/native-rigid-ownership-2026-11-08.md`.
Generic admitted mesh+RGBA upload is separate from rocket-only plume ownership.
Choose sampling explicitly: rocket mip/repeat/aniso8; palette one mip/nearest/
clamp without mipmap compilation. Publish/clear plume with matching warmup;
require actual owner+rocket pose+rigid frame for composition. Later forest
frame/fog integration is recorded above; CPU checks are not GPU acceptance.

Production RHI optical route: `../../docs/dof-rhi-scene-bridge-2026-11-08.md`.
Explicit idle prepare/status, immutable stage after scene/refit, exclusive mono
draw into actual scene/focus, rawHDR meter and no repeated postDOF/history.
Private ticket retires only afterqueue.submit; pre-submit abort tries all owners,
submitted slots never discarded. Readiness includes inputowner; dispose drains
preparation/graph before borrowed scene. VM tests only; game producer, actual
RHI GPU/image/FPS and default/native acceptance remain OPEN.

Optical output bridge: `../../docs/dof-presentation-bridge-2026-11-08.md`.
Lazy registry/view owner shares production bank scene layout/compiler admission.
Ticket-scoped presentation uses same encoder/central primary and borrowed targets;
never alias graph/child history. Caller owns disposal. Zero new fullview storage
for presentation, explicit mono/no late raster/no repeated postDOF/history. Actual
outputGPU512pixel parity; combined registry GPU/image/FPS still not accepted.

Optical character GPU input bridge: `../../docs/dof-character-gpu-inputs-2026-11-08.md`.
Lazy RHI prepare/stage, at most three separate geometry/policy slots, exact ABI
and topology checks, full initial/prefix reuse upload. Submit before fence hook;
queue completion is NOT validation. Fresh teardown fence includes discarded
writes; failures quarantine until loss. Abort tolerates already-invalidated
tickets without freeing slots. Actual managed graph105 outputs/74 hashes exact,
three concurrent GPU consumers pass. Ordinary bank/output/native remain open.

Sparse optical input ownership: `../../docs/dof-sparse-provenance-2026-11-08.md`.
Optional graph physical-demand texture DISTINCT from allones centralguide mask.
Borrowed reconstructed fallback never physicalcount/history. Skip empty tiles,
budget extra4B/8x8mask before allocations. Actualsubmit-before-nextencode protects
shared demand queuewrite. Dense defaults unchanged; ordinary/platform parity OPEN.

Wide optical masks: `../../docs/dof-wide-support-2026-11-08.md`.3textures,
ceil(log2W)+ceil(log2H) maximum32BUBs perflight, each immutable/fenced. Caller
negotiates graph.reactiveDilationLimit; legacylinear384API unchanged. Added
nominal1920B at960x544/3flights, no fullviewtexture. Seed+step+finish smallWGSL.

Optical recording cost: `../../docs/dof-view-budget-2026-11-08.md`.
Binding cache: ONEIO(7identities), ONEoptical(sequence+demand), tileLRU256/maxTiles;
recordkeys include role/access/slot/range. Validate onhits, clear ondispose.
Borrowed compute pass never endedbyowner; all dispatches preserved. Viewpass
costREJECTED/defaultstaged; cachedefaultOff. CPUgain is NOT wholeframe FPS.

Borrowed optical history: `../../docs/dof-borrowed-guides-2026-11-08.md`.
Graph owns centralguide/normalpairs; temporal borrows submitted references and
never destroys them.48B/px temporal,180B/px whole optical view plus records.
Queue ordering protects two pairs/three submitted frames; resize/dispose fence.
Actual old/new outputs byte-exact, NOT whole-frame speed or ordinary activation.

Submitted temporal owner: `../../docs/dof-temporal-owner-2026-11-08.md`.
RHI ownership is separate from pure epoch policy. Immutable 32 B slots use
fenced reuse; history/display cost 96 B/pixel, default cap 64 MiB per view.
Off/dispose release resources. Preserve lifetime generations after discard;
afterSubmit is a CALLER assertion, not proof of submission. Cleanup failures
retain resources/budget; a failed fence never authorizes freeing them. Actual
three-frame batches and 28 tests pass, not live producers/reactivity/FPS/native.

Boundedopticalexecutor: `../../docs/dof-complete-transport-2026-11-08.md`.
64x64records6.23MB; optional4slot24.9MB stagefrontier isPERFREJECTED/nogain.
Offzeroallocation, immutableborrowedpackets, sameownerfailurelatch/no retry.
ScopeexplicitdryLabHDR, no ordinaryconsumer/wholegame/nativeperformanceclaim.

Optical ray state: `../../docs/dof-lens-state-2026-11-08.md`. SharedABI reserves
Hit3.zw F16lens: quantize BEFOREtrace, keepUVxy; noextra target. Exclusive ray
primary/no lateRaster required; labels/lensbounds NOTGPUfreshnessproof. Actual
Direct5+enabledIndirect CPUcamera/control checks pass,24optionalNaga exports.
Ordinaryframegraph/otherlegs/character/native/FPS remain OPEN.

Optical integration: `../../docs/dof-aperture-integration-2026-11-07.md`.
Shared48B rect/sequence ABI; meanRGBA32F pingpong separate from original/output
F16HDR. Activeextent vscapacity permits128²pool512KiB (NOTtotalrenderer).
Mask local to integrationrect must be cropped/repacked; counts NOTgeneration.
Frame reset/immutable sequence/submission/discard/fencedresize owner stillopen.
ActualGPU+2Naga exports do NOTactivate ordinary/native rendering.

Sampled Direct: `../../docs/dof-aperture-direct-2026-11-07.md`. Reuses5compact
dry modules/16B record and group2 tileABI; opticalpacket/mask move togroup3.
Sameimmutable snapshot required across visibility+all5stages. No globaluCamPos
override: precisionanchor funcs use NOMINALframe while explicit camera legs
move. ActualLab HDR controls pass,15Naga exports only; no ordinaryowner/default.

Optical visibility producer: `../../docs/dof-aperture-visibility-producer-2026-11-07.md`.
ManifestapertureVisibility is demand-only/notstartup. Group2sample16B + sampled
uint8x8tilemask; separate primary-format4Gbuffers. Off/unselected untouched,
viewlocalmask/eyeoffsettargets; immutable currentview ownership required.
Nine actualD3D12 controls pass, fiveNaga exports only. No radiance owner yet;
ordinary transport uses pinholeorigin/direction and MUSTNOTconsume this as-is.

Native optical bridge/compiler: `../../docs/native-dof-auxiliary-and-query-fix-2026-11-07.md`.
Per-profile SourceRadiance/ResolvedOutput/FocusMetadata use existing finish ABI;
catalog8, no startup request. Real15pipelines each Vulkan/FXC/DXC pass. Naga
storage-query names now include format/access to avoid duplicate HLSL helpers.
Native full split/sampled owner and actual auxiliary dispatch remain OPEN.

Native DOF seam/post policy: `../../docs/dof-native-post-policy-2026-11-07.md`.
After late raster -> correctedHDR -> optional owned split chain -> resolved
output. Storage-only ProImagePass cannot represent standalone sampled/mip ABI.
Current native only suppresses extra postdenoise after actual OutputDof; shared
predicate/mandatory input tested Vulkan+DX12. No native split execution claim.

Opt-in final HDR/DOF seam: `../../docs/dof-source-radiance-2026-11-07.md`.
Shared source correction ->layered DOF ->resolved optics preserves meter raw HDR,
alpha/provenance and per-eye bounds; existing scratch/temp textures are borrowed.
Demand-only auxiliary stages, no default shader changes; snapshot readiness only
after cloud/core publication. Native shared exports/Naga pass, runtime still open.

Candidate DOF owner: `../../docs/dof-resource-owner-2026-11-07.md`.
Shared pure view plan packs48B/16B and separate-eye ceil-half mips. RHI owner
defaults Off, coalesces demand compilation, distinct uniform buffers per view,
explicit begin/submit-or-discard, fenced retirement, no waits in encode path.
Failed fences quarantine until device loss, never prove completion; disposal
errors retained. Actual D3D12 all3mode byte equality +odd-eye isolation pass.
Opt-in browser routing and Naga export now exist as above; FPS/native runtime open.

Post-target relief isolation: docs/post-target-relief-isolation-2026-11-07.md.
resolve/output/outputDof consume frame targets, not relief intersections; retain
world optical semantics and caller validation, but omit unused relief chunk.
Actual source lifecycle fake-GPU checks:Lab/Earth42->41 build requests; reentry0.
Earth cohort reuse was ALREADY34requests/8hits; no new gain there or FPS claim.

Current Solar source-only candidates are CLOSED failures:
docs/sky-sun-call-fusion-2026-11-07.md (25.217->30.593s) and
docs/global-field-reuse-exit-2026-11-07.md (25.217->39.201s).
No after/image/native matrix or production activation. Existing field reuse
did not add a field call, but still failed compiler gate. No spelling sweep.

Fixed relief storage also compiler REJECTED:
docs/relief-fixed-storage-2026-11-07.md. Separate runtime-array layout24.777s
vs fixed-array35.903s, same43MBminimum; no production resources changed.
Capacity is not logical-length/publication authority; stale tails/disabled64B
scenes/v4/native ownership remain open. Do not repeat capacity/spelling sweeps.

Masked fallback also COSTFAIL: docs/relief-domain-masked-gpu-2026-11-07.md.
Producer->fast->canonicalfallback,16Bcompletionbinding12;resultbeforemask,
passcompletionbeforeconsumer. Missingfast/staletagsforcecanonical ALLqueries.
MaskisfallbackINPUTnotfinalpresentationreadyflag. FullGPU1.34694xslower;
noordinaryactivation/repeatsweeps. Representativeframeprofilenext.

Split domain cache rejected on actual GPUcost:
docs/relief-domain-cache-gpu-2026-11-07.md. Header64B/record32B/admission16B;
frame/source/querybits+tags+membershiprequired. ProducerpasscompletionNOT
slot0ready is publicationbarrier. QAidenticalcapturedresources areNOTa live
publicationowner/rolloverpolicy. NoCPUperraytables. FullGPU17.826vs13.500ms:
doNOTactivate/sweepslots;measureconsumer/recoverybeforefurtherproducerwork.

QA-only actor-frame uniform cost FAIL: docs/relief-frame-uniform-2026-11-06.md.
144B group0/binding19 packet must match immutable binding18 generation; unmatched
descriptors retain original fallback. No production ABI/owner change. Dedicated
probe proves uniform consumption, not root sensitivity or portable acceptance.
Separate resource-free root-local context ALSO cost FAIL:
docs/relief-root-context-2026-11-06.md. Explicit local lifetime/main-path IR reuse
does not guarantee speed; no production source/ABI/graph activation.

Fixed integer-texture relief transport is cost REJECTED, not a production RHI:
docs/relief-texture-2026-11-06.md. Binding18 R32Uint +binding19 logicalcount,
5.16Mword readback and positive roots preserve bits, but GPU/compile cost worsen.
No sampler/filtering/budget/ordinary owner change. Do not retry width/format
spelling variants without new evidence; malformed/OOB native/Metal remain open.

Current Dawn profiling: docs/nsight-dawn-pass-ranges-2026-11-06.md. Descriptor
labels are not timing ranges; opt-in explicit groups recover named scopes after
actual adjacent PIX loading. Preflight alone is not load proof. Sampled rates
are not causal time/occupancy/register attribution. Atomic Job ownership and
disk logs bound diagnostics; the polled output cap is not a filesystem quota.

Query prototypes are not ordinary renderer contracts. Compact owner invariants:
same-encoder producer/finalize/indirect-root order, fenced retirement, current
record maps, no CPU query-count readback; dispatch remains capacity. Actual
numeric gates passed but cost failed: docs/sky-query-compaction-2026-11-06.md.
Direct first-producer/root fusion also failed cost; it forged no generic-owner
completion certificate and added no ordinary fused-result API. Evidence/limits:
docs/sky-query-first-fused-2026-11-06.md. Do not activate or repeat closed variants
unchanged. Ordinary full-scene/FPS/native/Metal acceptance remains open.

Earlier evidence, not pending scheduling instructions:
docs/sky-query-layout-2026-11-06.md (fixed-capacity packing/shared Sun cost fail),
docs/sky-query-color-2026-11-06.md (12query producer/resolved color identity and
lower compile cost, GPU cost fail; typed-origin rejected), and
docs/sky-query-gpu-2026-11-06.md (ABI-v2 fresh readiness/tag, same-encoder root
dependency and gather/root controls). Preserve canonical origins/reduction order;
bound view/Sun reads without reinterpreting offsets using truncated capacity.
Do not retry closed variants unchanged. Earlier native Solar-input export:
docs/solar-input-gather-2026-11-06.md.

Body-query prototype: docs/body-query-runtime-2026-11-06.md. Shared root closure,
bounded WebGPU owner,32B/4B ABI;11,463captured rays match raw-record reference
bitwise on Dawn/D3D12 with changed/omitted controls. NOT ordinary activation,
Solar/image/cost/native-host parity. Compiler ABI: docs/body-query-stage-2026-11-06.md.

Exact per-view camera context QA, NOT admitted/runtimeABI:
docs/solar-relief-work-2026-11-06.md. Fresh384B reserved tail AFTER ordinary
scratch capacity, perTile producer stage before consumer/current snapshot,
unchanged ordinary resources; omit producer exposes poison. No crossframe cache.
Failed cost gate; don't activate or change grouping to chase a lucky result.

QA hierarchy transfer: docs/relief-hierarchy-gpu-2026-11-06.md. Fresh export
arrays/frozen metadata,45912B appended AFTER complete binding18allocation; all
old bytes preserved, same-generation shader offsets/resource prepared together.
NOT a production packet ABI/version or publication owner. Do not reuse padding
or activate this capture-only extension; failed cost and F32 gates remain open.

ShaderProfile::for_scene centralizes exact existing native scene selection;
ordinary renderer and fixed replay share it. Water/lab/orbit/line-count priority
tests preserve all5defaults/custom scenes; no new global Earth activation.
Method and actual localDEM Earth+Orbit GPU gates:
docs/native-earth-fixed-frame-2026-11-06.md.

FrameState::apply_scene_settings is the ONE native scene/settings packing path;
renderer delegates then ensures render size. Fixed full Orbit GPU fixture uses
that same path and real scene/player/character/transport owners, not copied QA
math. Invariants/actual Vulkan+DX12 quality and cost caveats:
docs/native-orbit-fixed-frame-2026-11-06.md. Not browser/native parity completion.

Ordinary native Orbit now uses WorldDryRelief, conditional read-only binding18
and one immutable SceneBuffers snapshot across primary/transports/atomics.
Separate generated global capability table, offside admission before cohort
switch. Method, actual Vulkan/DX12 primary witnesses and costly Glass limit:
docs/native-orbit-global-relief-2026-11-06.md. Not Earth collider/detail/FPS parity.

Native relief storage generations: docs/native-global-relief-storage-2026-11-06.md.
Off-side immutable buffer preparation, fixed device/body scope, owner+generation
commit guards, exact-SHA reuse and retained snapshots. Actual Vulkan/DX12 binding18
QA sampler passes, NOT ordinary scene-layout/profile activation or Jolt migration.
No owner polling/readback/queue overwrite; OOM/device-loss recovery remains open.

Base global world transfer: docs/global-relief-native-transfer-2026-11-06.md.
Shared JS field producer -> LE/hash/radius manifest -> generated native contract
and immutable world packet; full real source CPU roundtrip exact. This is NOT
binding18/profile activation or collision parity. Admit owned generations and
rollback CPU/Jolt/props/GPU together before enabling ordinary Earth geometry.

Android Gradle host: docs/android-host-main-2026-11-06.md. Code-free NativeActivity
packages shared air_native cdylib + matching NDK libc++ + verified common assets.
Pinned tools, opt3/nativeJolt/locked Cargo, real artifact/ELF admission and marked
generated-only replacement; no manually dropped/stale SO acceptance. Debug-only
not publisher/store signing. Vulkan binary waits supply live ignored zeros with
timeline metadata; preserve timeline signal values and actual future wait values.
No APK/runtime/image/performance claim without current artifact/device evidence.

Shared native App: docs/shared-native-host-2026-11-06.md. lib.rs owns the one
App/renderer/scenes/input/physics; main.rs only invokes air_native::run. Android
entrypoint uses winit's matching AndroidApp, prepares verified package resources
then the same event loop. No Android renderer/game/shader copies. Native unit
and GPU tests now live in --lib, not --bin gl-native; run-native.ps1 -TestOnly
must target --lib. Suspension releases surface owners/input, retains game state;
real device lifecycle/image/thermal gates remain separate from CPU tests/checks.

Shared native resource payloads: docs/shared-native-assets-2026-11-06.md.
Neutral native-runtime-assets-package.mjs inventory ->manifest exact bytes/SHA
->platform/packaged_assets.rs streaming verification/private no-replace publish.
Keep limits/portable-ID/case-conflict/marker-last/hash checks aligned. Reuse
rehashes files without reopening archive; never overwrite corrupt cache. Mobile
assets::discover requires installed root, not environment/checkout fallback.
Android host adapter/call, iOS bundle verification and actual APK/IPA remain open.
Windows CPU materialization is not Android/iOS filesystem/runtime acceptance.

Windows demo staging: docs/windows-demo-package-2026-11-06.md. Use actual Cargo
JSONL success + gl-native opt3/debugfalse/native-jolt artifact and matching
generated rocket manifest. native-runtime-asset-inventory.mjs is the authored
asset closure; never copy whole source/cache trees. Inspect normal/delay PE
imports before output creation; optional static-CRT policy is not dynamic-load
closure. Hash-check copied EXE against inspected bytes. Refuse existing output,
retain publicationReady:false until rights/runtime/installed-game/store gates.

Desktop resource mounts: docs/native-resource-mount-2026-11-05.md.
Platform assets::discover selects explicit absolute AIR_RESOURCE_ROOT, executable
sibling assets, macOS Resources, then debug-only checkout. Invalid explicit
roots fail closed. Texture warmup propagates errors, character/rocket readers
use the same mount. Release must not borrow the compile-time checkout. This is
trusted filesystem selection, not an archive provider or symlink sandbox.
Relocated CPU decoding is not a complete installed game or mobile/VR acceptance.

Native reflection demand: docs/native-reflection-demand-main-2026-11-05.md.
CanonicalJS needsGlossy +Cargoexport16featuremasks; nativeFrameOptions omits
dryOFF/no-consumer Specular, retainswater/GI/Glossy andmandatoryprimaryGlass.
Bypassatmosphere readsGlass/Direct, neverstaleSpecular. Labpoison/OrbitGlass/
Lakewater gates are separate from ordinaryapp/FPS/backendparity/publicdelivery.
No newWGSL/default; combinednative Glass/Specular compilation remainsunsplit.

Mobile/XR release inventory2026-11-04: docs/mobile-and-xr-readiness.md.
Main has an Android NativeActivity Gradle host/internal ARM64 debug APK, not
accepted mobile runtime; no iOS Xcode host or optional OpenXR feature. The primary dirty
XR implementation is NOT included by cloning main. Native
mobile provider/device acceptance remains a portable-package gate. Keep platform
activity/surface/asset/input lifecycles outside shared gameplay/WGSL. Run
node tools/mobile-preflight.mjs (exit2 means not install-ready); the isolated
tests/mobile-gpu-probe.html only tests one WebGPU pipeline, not game/FPS.
SteamVR, standalone headset and non-Steam PC streaming have independent gates.
Never label SBS, successful Naga, SDK presence or one submitted pair VR-ready.

Research gates updated2026-11-03 in renderer-candidate-decisions-2026-10-31.md:
canonical body-query fission5fff3cfc8 is actual-world COSTREJECTED despite exact
8field images; no main implementation/default. Private primary point writer
e5fd9f9e adds safe CPU-prepare failure/UNKNOWN handling, but is not geometry LOD,
native integration or complete f32 first-crossing authority. Do not whole-merge
the older candidate; preserve main shader contracts and closed-method ledger.

Near-first curved sector DFS fcaf6d54 CLOSED; linked source/evidence in
docs/renderer-candidate-decisions-2026-10-31.md. Current canonical root on5052
authentic secondary rays: whole+23.55%/outgoing+22.39% component cost. No retry
of packing/stack/capacity/threshold/counter stripping. Nonfallback row witnesses
required; aggregate query totals can hide full fallback. Body-only cheap timing
is not a whole-Expand attribution. No body-query pass fission implemented yet.

Shared parent-elision finalizer: docs/point-parent-elision-release-2026-11-03.md.
Relative pure helper import via existing point fusion registration reaches
browser/native/test loaders, no host/RHI bindings or extra pass. Preserve
existing eligible bank guards and original source path for comparison.
Production outputs byte-match measured research transform after legacy fusion.

Compact dry Specular scheduling: docs/specular-depth-2026-11-02.md.
Use shared getSpecularTransportStages with the SAME primaryWater capability as
WGSL generation: explicitfalse selects one leaf/Z1, true/omitted retains Z4.
Browser graph/resource owners and native export must use the getter, not the
legacy constant. Shader bytes/layout/sampling unchanged; eight-field GPU exact
and bounded nonregression do not imply major Earth FPS or faster compilation.

Exact point fusion: docs/point-fusion-release-2026-11-02.md. Shared pure generator
registered by browser/native/test loaders. Apply AFTER continuation/directional/
parent rewrites and pruning; never early in transport assembly. Capture
constructor opt-out outside shadowing compilePass options. Only clear/dry/
single-v3 banks; full/v4/cloud/water unchanged. Preserve resources/dispatch/LOD.
Seven-field GPU equality and bounded6%cost gain do not prove native gameplay,
ordinary moving-view acceptance or public delivery.

Compiler source-bank priority cycles: docs/compiler-foreground-ownership-2026-11-02.md.
rhi/webgpu-pro-pipelines.js owns shared attempt tokens and parent lineage;
foreground family promotion must affect ALREADY queued descendants as well as
later children. A captured boolean or pass-name Set alone is insufficient.
Match promise+token identity on cleanup; preserve background Aerial and queued
stop/lazy admission contracts. Source/real-queue regressions prove scheduling,
not that all NVIDIA stalls or Earth FPS are fixed; WGSL formulas are unchanged.

Portable packaging: docs/web-runtime-copy-2026-11-02.md. Build's tested copy
helper preserves logical release filtering and materializes ONLY two declared,
SHA-verified geodata directory links; other included/nested/file links reject.
Do not blanket-dereference arbitrary asset links or delete developer junctions.
Keep helper in explicit deployment import closure. Actual complete output SHA/
no-link audit is separate from donors/tests, renderer FPS and native acceptance.

Adaptive dry-Earth candidate: docs/adaptive-relief-default-2026-11-01.md.
Strict complete v3/single-v4/pair startup only; absent/unknown keeps full, never
auto-overview. Preserve canonical full-clear aerial pair across source swaps,
current group0 per view, cloud OFF recovery and cancellation/rollback. New
parentSolarON live mono+stereo transitions pass basic execution; first uncached
pair preparation still137s. Clean8cc ordinarydefault nowactualsingle/aerial
ready80.37s/errors0, compare2views/fallback andrestore pass. Not pairedcold
startup/FPS/headset/HDR/native/public acceptance. Avoid repeating oldfixedCRC.
Published844e8348/deploy41293352587SUCCESS; exactHTTPS and actual publicEarth
image/errors0 verified. Solar30.486s observedpublic, NOTpairedcold/FPS. Current
decisions: docs/renderer-candidate-decisions-2026-10-31.md; oldledger archived.

Earth preview-first browser candidate: docs/earth-progressive-startup-2026-10-31.md.
Ordinary Earth only, explicit0 opt-out, precision controls and other scene
defaults retained. RHI/native defaults unchanged; final-ready/image/menu/public
gates required. No shader-math/FPS or fast final compilation claim.
Pair-v4 cost rejection/cache distinction: docs/point-pair-v4-rejection-2026-10-31.md.

Browser device/cache: docs/device-session-pipeline-reuse-2026-10-29.md.
Lazy exclusive document lease, exact explicit-layout/source cache key, no scene
resources cached; one active loss observer. Critical borrowed-resource retirement
failure retains lease for retry, later cleanup failure discards it. Pro-only,
browser-only. Public930/Deploy40919830605 and actual public Lab reentry prove
14cachehits on device1/errors[]. V2 Orbit Glass reuse is separately versioned;
V3 Orbit/FPS/first-cold/reload/native acceptance is NOT implied. See exact gates.

Ordinary repeatable scene host: docs/scene-factory-reentry-2026-10-29.md.
Fresh per-entry app closure, tracked boot/RHI/physics drain, serialized/cancellable
menu admission and owner-safe metrics disposal precede device reuse. Glass keeps
explicit full-document fallback. This precursor alone did not provide cache
reuse; the later document-device integration is described above. Preserve
clean release/runtime gates; source tests are not FPS proof.

Animation UI lifetime follow-up: docs/character-animation-ui-lifetime-2026-10-29.md.
The helper change listener also needs the scene abort signal; retiring only app
listeners leaves its captured player alive. Keep one selection handler, not the
helper plus a duplicate app handler. Event tests are not heap/GPU/cache proof.

Explicit reflection-OFF demand: docs/specular-off-demand-2026-10-29.md.
Dry/no-GI/no-forced-consumer frames may omit Specular compile/dispatch, retaining
Glass and cloud/atmosphere consumers with the actual color-owner binding.
Typed f32/NaN guards and pendingOFF->ON readiness are mandatory. Shared shaders
unchanged; browser host tests are not native parity or enabled-effect FPS proof.

Scene callback lifetime: docs/scene-callback-retirement-2026-10-29.md.
Browser scene listeners use its abort signal; RAF/diagnostic timer handles are
cancelled on close and late callbacks cannot render/update UI. Keep document
settings/menu ownership separate. Host tests are not runtime/FPS acceptance;
soft navigation/device leasing/cache integration remain separate work.

Cooperative secondary sky API candidate:
`docs/specular-cooperative-sky-2026-10-28.md`. Shared compact-tile callback
factory uses existing leaf.color/384B records and64lane ordered quadrature;
explicit dry/clear capability, no ordinary admission until GPU/cost/scene gates.

Rejected Specular six/seven-stage trials: `docs/specular-solar-splits-2026-10-28.md`.
Actual149.74s/141.72s totals do not improve recent133.60s ordinary baseline;
numeric168components exact and omission controls pass, not a speedup. Pure
transforms moved to tools/candidates, ordinary graph/source remains unchanged.
Do NOT rerun completed jobs. Next target is cooperative secondary sky quadrature,
not still more passes around the same nested atmosphere closure.

Lazy cloud banks: docs/cloud-bank-startup-2026-10-27.md. Ordinary clear startup,
one compilerTail across private clear/full banks, shared layout/stride ABI,
catch up optional demand before publish ONLY on a real frame boundary. Pending
effective cloud clone must not mutate game settings; generated frames cannot
consume the history reset. Cooperative full requires legacy cloud compositor
before readiness. OFF pauses queued target work, disposal drains both banks;
actual image/cost/native/public remain separate gates.

Cloud capability: docs/cloud-capability-2026-10-27.md. Explicit strict
cloudTransport=false removes only disabled clouds from shared graph/RHI; true
default is unchanged, no ABI/pass added. GPU pipeline86.343s/20.228s suggests
direction, not startup/FPS acceptance. Browser now uses the lazy banks above;
native remains full-capability. Never silently drop a requested ON feature.

Unaccepted header memoization: docs/relief-header-cache-2026-10-27.md.
Readonly binding18 allows invocation-private valid/invalid state; actual GPU
768components exact,256vs2208instrumented checks. Terminal279s vs217s rejects
promotion; candidate is TEST-ONLY. Dynamic loop bounds also rejected258.8s/
115.9s: docs/dynamic-atmosphere-2026-10-27.md. Do not restart completed jobs or
treat call counts as FPS/compile improvement.

Cooperative atmosphere candidate: docs/atmosphere-cooperative-2026-10-27.md.
Four rays/64lanes, shared2Ddispatch/local12sample optics, canonical equations.
Raw segment is NOT a final image; separate final compositor preserves F16/glow.
Diagnostic browser integration/lazy legacy-cloud fallback, native export/Naga;
ordinary defaults/native frame integration/full runtime acceptance remain open.

REJECTED cold-cost primary sky candidate: docs/primary-sky-ownership-2026-10-27.md.
OFF by default, internal assembly opt-in only. Automatic direct31ms came with
atmosphere213s; no startup win.24normal modules byte-identical to7ed after
restoring defaults. Explicit experimental dry-world gate moves ONLY primary sky from
compact Direct prepare to existing terminal atmosphere. Preserve RGBA16F
quantization before glow, reconstruct outside medium guard, reject custom
graphs omitting atmosphere. Lab/wet/default/secondary/monolithic unchanged.
Actual32GPU controlled cases/three mutants pass, not cost or whole-scene quality.

Dual point interests v4: docs/planet-point-camera-2026-10-27.md. Same binding18,
two bounded descriptors/samples,20635844B enabled capacity/64B disabled. Both
128B frame templates share buffer commit/rollback; validate all before writing.
Frame producer must follow actual camera composition, not just actor payload.
675actualGPU rays pass numeric gates; ordinary/native/FPS/public are separate.

Planet point-field v3: docs/point-relief-integration-2026-10-27.md. Binding18
retains v1/v2 parent, appends40float descriptor/128B local frame +point samples.
RHI metadata and buffer commit/rollback together; origin changes update128B,
not the whole height map. Shader array length is CAPACITY, not used length.
Shared point sampler uses named storage, not storage-pointer arguments rejected
by wgpu24/Naga. Ordinary data/Jolt/native/public activation remains OPEN.

Shared parser/primary pass selection: docs/shared-wgsl-selection-2026-10-27.md.
EngineWgslModuleSelector owns six generic helpers; glass exports identity aliases
only. Load shared owner before feature builders on BOTH hosts/fixtures. Six
single-entry compute passes trim unreachable funcs; preserve monolithic and
continuation INPUTS. All retained text/globals exact, no ABI change.1713Node/
15skip/Naga + native Vulkan/DX12 core warmup/capture pass; no FPS/cold-start claim.

Atmosphere pass closure: docs/relief-query-profile-2026-10-27.md. Shared manifest
historically used fail-closed module selector only for assembled atmosphere;
85918/200fn ->42686/77fn, global99554/221->53533/95. Retained functions/globals
unchanged, no ABI change. Do not prune transport inputs before continuation
builders consume wrappers. Source shrink is not measured compile/FPS gain.

Solar units/clear-air transport: docs/solar-energy-2026-10-27.md. Shared pure
header chunk, no new pass/binding/texture; numeric fixtures must consume the
actual factory. Historical emitter hashes stay unchanged via exact reviewed
solar-only restoration, never broad hash replacement. Actual WebGPU analytic
and native Vulkan/DX12 controls pass; full image/cost remains unaccepted.

Planetary source transactions: docs/planet-relief-publication-2026-10-27.md.
prepareGlobalRelief stages a separate validated storage buffer and ALL view
bind groups at idle RHI, commits/rolls back handles together, retires only the
loser on dispose. Never overwrite live relief before Jolt/host acceptance.
Candidate binding is explicit; don't pass Array.map's index as buffer arg.
Actual GPU Alps/date A/B/A/retire checks pass; no shader/pass/ABI change.

World base atmosphere: docs/world-base-atmosphere-2026-10-26.md. Browser world's
base readiness includes atmosphere independently from optional reflections,
matching native. getDispatchPlan explicitly selects litColor/fxTemp input;
atmosphereDirect group aliases binding9, output stays distinct fxColor. No
copy/new shader/double atmosphere; Lab base unchanged. Actual browser pending-
to-ready and Vulkan shared-pass controls pass; excessive haze/FPS still OPEN.
Runtime0ee26c16 public CI+exact HTTPS bytes and ordinary Earth startup verified;
do not confuse deployment with fine-pack distribution or geographic quality.

HDR metering owner: docs/hdr-exposure-meter-2026-10-26.md. Generic RHI service,
shared WGSL module/native Naga export, unexposed fxColor consumer before optics,
32B copied only after matching encoder submission, one outstanding map,<=5Hz.
No awaits in frame; dispose drains lazy compile/readback before device destroy.
ActualGPU and Earth integration verified; native runtime/all-scene cost OPEN.

Fine planetary binding18 extension: docs/fine-relief-field-2026-10-26.md.
Header slots9..15 append602square bounded elevation residency; zero offset
retains parent, no new binding/pass. Validate capacity/header BEFORE upload,
retain fine/blend gradient bounds and same CPU field. ActualGPU Alps/date
readback/reverse controls pass; no native fine upload or image/FPS acceptance.

Partial planetary children: docs/partial-imagery-2026-10-26.md. Atlas alpha is
coverage, not planet transparency. Mips average coverage-weighted linear RGB;
recover child RGB by alpha before mixing the geographic parent. No new ABI or
pass. Actual GPU mip10/disable checks pass; native photo upload remains absent.

Planet albedo/window: `docs/planet-imagery-window-2026-10-26.md`. Global day
albedo and streamed photos are sRGB resources in both hosts; mix decoded linear
colors, not old unorm/pow1.04 parent with linear child. Browser world atlas
1024/11mips, Lab1px placeholder, publish bounds after mip completion; native
photo consumer still absent. GPU color/disable gates are not FPS acceptance.

Native solver selection: docs/native-path-settings-2026-10-26.md. Typed Settings
must apply to FrameState AFTER scene presets; existing scheduler owns optional
Indirect readiness. Default Ray/off must skip actual dispatch; compiled pass
reuse is in-process, not persistent cache. Actual DX12 on/off/on checked.

Native shared Rocket plume: docs/rocket-shared-plume-2026-10-26.md. Exact browser
metric-depth WGSL,96B camera/48B bounded512 instance packet, HDR after rigid and
before optics; preserve FX alpha ZERO/ONE, sample distinct metric hit not FX.
Native uses metric occlusion without hardware depth. Actual DX12/Vulkan GPU and
ordinary web/native images/cutoff verified. Per-capture buffers not pooled yet;
no volumetric smoke/RT shadows/XR or universal100FPS acceptance.

Ordinary DX12 policy: docs/native-dxc-policy-2026-10-26.md. gfx/instance.rs
prefers complete packaged/SDK DXC pairs, respects explicit WGPU compiler choice,
keeps backend/validation flags unchanged, strict AIR_DXC_DIRECTORY, warns FXC
fallback. Metadata discovery is NOT load proof: actual HAL+Modules+Rocket image
confirmed DXC, stages30..47s ->2..5s.123nativePASS22ignored; no bundled DLLs or
universal subsecond compile guarantee. New GPU warmup test uses this same policy.

Ordinary Rocket composition: docs/native-rocket-gameplay-2026-10-26.md.
SceneActors::Rocket loads exact mesh/SRGB mips/atlas instead of actor. Generic
late rigid slot copies metric hits to distinct sampled input, uses owned depth,
MRT flags80 then common output/DOF; old graph wrappers unchanged. Native model
history commits after accepted submission. Ordinary DX12/Vulkan images checked;
rigid ray shadows/reflections/flame/smoke/XR still open. The observed FXC30..47s
issue is addressed by the newer DXC policy above, not another shader split.

Native content demand: docs/native-actor-demand-2026-10-26.md. WarmupRequest
keys profile+SceneActors for readiness AND stale optional/base worker acceptance.
Explicit character texture demand skips decode/NativeCharacter pipeline/BVH when
absent; preserve old WORLD/LAB constants' actor=true behavior, use WORLD_ONLY/NONE.
Actual background loader plus finite/byte-identical unused-actor Pro frames pass
Vulkan/DX12.108nativePASS22ignored at that milestone; ordinary Rocket now consumes
this demand. Not full shader specialization/FPS acceptance or new concurrency.

Native rigid Pro: docs/native-rigid-pro-2026-10-26.md. Same web WGSL bytes,
build-validated416B Frame, immutable per-view UBOs; Rgba16/32/16 metric MRTs.
Require distinct sampled scene-hit texture by actual wgpu identity, including
cloned handles; reject owner/viewport/format/size/usage before encoder mutation.
Actual source Rocket + two pre-submit captures/occlusion/motion/focus GPU-tested
on Vulkan/DX12. Now consumed by ordinary Rocket above; full ray integration open.

Explicit native asset demand: docs/native-lake-images-and-texture-demand-2026-10-26.md.
DecodedSceneTextures takes SceneTextureRequirements, not ordered world/lab bools;
WORLD/LAB/CHARACTER_ONLY/ALL or named profile-derived fields. Actual asset family/
omission tests prevent silently selecting checker fallback in a world diagnostic.

Native Lake consumer: docs/native-lake-gameplay-2026-10-26.md. Pure admission
now lives in scene/surface_packets.rs (SceneBuffers reexports for probes).
Actual scene data selects WorldWater; upload heights on scene load, immutable
origin copies before each eye trace; weather header changes do not rebuild shaders.

Native surface owners: docs/native-surface-packets-2026-10-26.md. Actual JS ABI
constants drive v1/v2 terrain/water admission and lazy storage growth. Encode
immutable f64local origin updates BEFORE each view, not queue writes shared by
stereo views; capture groups after growth. GPU two-view/rejection controls pass,
but ordinary Lake consumer/physics/optics integration remains open.

Ordinary DX12/HLSL: docs/dx12-hlsl-struct-array-2026-10-26.md. Standard wgpu
environment selection now works in renderer; default auto unchanged. Pinned
Naga24 storage-array temporary uses named-type-aware writer, preserving common
WGSL/ABI. Actual reflection pipelines/startup checked, not full visual parity.

DX12 barrier fix: docs/dx12-storage-uav-barrier-2026-10-26.md. Native vendor
wgpu-hal24.0.4 override emits same-state UAV barriers for tracked storage-image
transitions, including write-only->read-only. Do not substitute CPU waits or
duplicate passes. Remove override only after GPU chain/HDR parity gates pass
with replacement backend. Vulkan/Metal code and shared shader ABI unchanged.

Upload-admission candidate: docs/character-upload-admission-2026-10-26.md.
Size-aware probe predicts cold allocations and bypasses disabled/oversized/idle-
fragmented pools. It is NOT a reservation; only the current synchronous mono
host can rely on no interleaving. Gate after sim/audio/HUD, before packet/history
mutation; count deferred CPU separately. Default OFF, no accepted FPS gain.

Mapped character upload experiment: docs/character-mapped-upload-2026-10-26.md.
Bounded MAP_WRITE/COPY_SRC slots remap only after exact encoder submission;
map failure must preserve other unsubmitted snapshots. Host currently mono-only:
queue fallback writes cannot mix with staged copies across shared eye targets.
OFF by default; local upload gain migrated elsewhere, no full-frame acceptance.

Dense dry ownership experiment: docs/glass-dense-dispatch-2026-10-26.md.
getGlassTransportStages chooses dry Z3/full Z12 for lighting; match actual
entry legIndex mapping to descriptor depth in BOTH hosts/export. Immutable
metadata alone cannot make a sparse shader dense. Same1104B ABI/three legs;
numeric GPU equivalence and ordinary browser/native image/reverse checks pass.
Browser Glass~4% lower; no whole-engine FPS/native-total speed guarantee.

Experimental sky stage: docs/glass-sky-stage-candidate-2026-10-26.md. API-only
six-stage transform now has explicit dry-only browser/native host wiring.
Normal graphs stay five stages. getGlassTransportStages drives compiler, owner
and safe export together; native timing uses named stage slots, not positions.
Browser framePerf=1&glassSkyStage=1 / build AIR_GLASS_SKY_STAGE=1 are diagnostic
opt-ins, NOT accepted production defaults. Initial browser GPU cost regresses;
retain the five-stage default until matched runtime evidence supports promotion.

Conservative visibility: docs/character-raster-demand-2026-10-26.md. Pure actual
posed AABB + actual model/viewProj, 2px coverage guard and propagated f32 dot
error, invalid data fails open. Separate primary raster demand from ray/shadow
scene ownership; only browser character consumes it yet, not city/native LOD.

Dry Glass layout: docs/glass-hit-dedup-2026-10-26.md. Manifest-derived1104B
pixel/192B parent replaces1392B; leaf.hit is the only resolved-Hit storage.
Do not hardcode prior stride in either backend. Wet/full3024B and tile policy
unchanged. Numeric GPU/full-shader checks are distinct from ordinary FPS.

Background demand: docs/background-frame-demand-2026-10-26.md. Pure browser
5/1FPS unfocused/hidden mono policy after sim/audio/HUD, before uploads/history;
foreground/stereo/precisionQA bypass. Do not ship rejected completionbudget or
empty-submit flush as a fix. Native scheduling unchanged; isolate other GPU owners.

Bounded tiles: docs/transport-tile-policy-2026-10-26.md. Browser compact<=512B
records prefer256 (<=32MiB); larger records retain128. Freeze owner tile shape
for all views, validate128 before resource-only256 fallback. Global256 regressed
Glass and was rejected. Native policy unchanged; no overall CPU/FPS claim.

Native atmosphere input contract: docs/native-atmosphere-units-2026-10-25.md.
Use the same dimensionless thickness multiplier as browser settings. A correct
ABI offset does not prove correct units. Actual Vulkan surface/limb passes; DX12
finite primary22hits but downstream zero limb remains open, not full parity.
Live native thickness now has10..200% UI/default100%; store a multiplier and map
enable/density/thickness together after scene defaults. Same-device fresh graph
does not fix DX12 zero Output; see docs/dx12-output-isolation-2026-10-25.md.

Native actor graph slot: docs/native-character-composition-2026-10-25.md. Preserve
Atmosphere -> prepare scene/log-focus -> immutable copies -> raster fx/Hit0/Hit2
-> final Output/DOF -> post. Dedicated Depth32 and demand-owned snapshots;
full BVH upload AFTER scene upload, dynamic storage capacity, exact negative
node-count ABI. Previous camera must be relative to current f64 render origin.

Shared mip source/native Lab upload: docs/shared-material-mipmaps-2026-10-25.md.
Browser factory and native export must remain byte-identical. Generate full chains
only for actual Lab images, explicit single-mip views; reject wrong format/shape/
usage before encoding. Native texture loader is now single-path; do not restore
the former duplicate mip0-only route. Color/UV/scene parity remains separate.

Native CPU texture startup: docs/native-texture-load-2026-10-25.md. Same decoded
pixels55.14->6.23s via optimized image/JPEG dependencies in dev only; not release
FPS or a cache. Probe logs decode/resize/RGBA, fingerprints all bytes outside
timing. Preserve role/flip/cap/filter and never cache fallback placeholders.

Native progressive host: docs/native-progressive-frame-2026-10-25.md supersedes
older "ordinary frontend monolithic" status below. Shared metadata-driven four
transport owners/atomics, core-first publication, serialized compiler jobs and
owner+revision target admission. Explicit mip0 storage views; read/read aliases
allowed, writable aliases rejected. HDR16F/shared presentation; full native
parity and fast world startup remain open. Lab actual Vulkan/DXC frame passed.

Native scene profiles: docs/native-scene-profiles-2026-10-25.md. Shared-generated
capability tuples/source index, compact16B dry Direct, unchanged816B water. Guard
capture AND encode, enforce water-free buffer ownership, bind Direct target cache
to its creating pass identity. Actual Vulkan/DXC differential trace+Direct pass;
ordinary frontend still monolithic, not native fast-start/presentation parity.

Native tiled Direct: docs/native-pro-direct-2026-10-25.md. Shared catalog/source
index and RHI target metadata; immutable captured view, bounded tile scratch,
dynamic-offset parameters. Check each error scope before ready. Naga24 HLSL
cannot store array-containing structs whole; keep scalar/per-leaf stores.
Vulkan/DX12-DXC numerical acceptance passed; default FXC fails, ordinary native
game remains monolithic, compilation/performance parity still unaccepted.

Native shared trace: docs/native-pro-trace-2026-10-25.md. Browser RHI exports
detached resource metadata; Rust primary targets consume exact formats. Capture
rectangle+uniform together, never independently; geometry upload ordering still
belongs to frame owner. Shared compute keeps framebuffer Y flip, legacy fragment
alone keeps old projection. Real Vulkan/DX12 dispatch checked, not game parity.

Native scene ABI: docs/native-scene-abi-2026-10-25.md. Derive Rust offsets and
sizes from actual shared WGSL, then cross-check with Naga at build time. Frame
496B/Sphere64B (not former400/48); named packer/allocation/min-binding contracts.
Real Vulkan/DX12 typed reads/undersized controls pass. No native staged frames
or rendered-game parity implied; invalid motion correspondence is explicit.

Glossy query/expansion split: docs/glossy-expansion-split-2026-10-25.md.
Six phases/Z1,1,5,6,12,1; center-dependent offsets then stored-Hit water expansion.
Same5344B scratch and disjoint per-sample writes; no primary traceScene in expand.
Native catalog now21 modules, still not native frame execution. Actual numerical
GPU equivalence/ownership and Vulkan pipelines checked; no universal1s/FPS claim.

Scene-light capability/native export: docs/scene-light-native-stages-2026-10-25.md.
lineLighting=false only for genuinely lamp-free immutable topology, before-upload
admission guard; remaining bodies/ABI unchanged. Native catalog now exports and
Naga-validates19 canonical staged modules; Vulkan probe creates actual pipelines.
Native game still monolithic. Glossy expand112s means fast-compile gate FAILS.
Watch authored inputs, never generated WGSL, to retain Cargo Fresh builds.

Specular compact scratch: docs/specular-compact-2026-10-25.md. False-only water
capability selects384B; manifest stride drives allocation, tile ABI unchanged.
Do not use it for water scenes or infer absence of water from glass/ring presence.

Character vertex streams: docs/character-vertex-streams-2026-10-25.md. Four RHI
vertex bindings feed unchanged shared WGSL. Direct typed views preserve byte
offset/element count; static UV opt-in saves uploads, not mutable data by identity.
Old interleaved pass is a hash-pinned test oracle only, never a second backend.

Character status recovery: docs/character-shadow-status-2026-10-25.md. Private
four-byte COPY_SRC observation, first/250ms bounded asynchronous mapping after
submit; never block rendering or weaken per-frame GPU admission. Pending failures
must latch even when diagnostic CPU mode was selected before readback completed.

Character failure recovery: docs/character-shadow-recovery-2026-10-25.md.
Discard unsubmitted failed refit encoders and cancel timestamp slots, never
leave beginFrame wedged. Host retries with full CPU geometry on next RAF without
committing motion history. Optional setup failure is not cancellation recovery.

Character backend selection: docs/character-shadow-settings-2026-10-25.md.
Browser resolves preferences/diagnostic overrides against game actor presence;
RHI receives a typed characterGpuRefit boolean, not a browser URL decision.
Do not initialize actor pipelines in actorless scenes or hot-swap encoded owners.

GPU refit host preflight: docs/character-refit-preflight-fusion-2026-10-25.md.
Use complete validateCharacterShadowGpuRefitDispatch on owned packed snapshots
before writes; do not pair the generic finite validator with a second full scan.
Retain ownership/address/shape/affine/budget checks and original admission fence.

Water-free Direct compact scratch: docs/direct-compact-scratch-2026-10-25.md.
Only explicit primaryWater=false;16B record, same five stages, Gbuffer snapshot
reloaded instead of816B continuation traffic. Allocate manifest.bytesPerPixel,
retain tile bounds/readiness and reject later water topology. Water/default
sources remain byte-identical; no native compact path or all-platform FPS claim.

Direct split contract: docs/direct-solar-visibility-2026-10-25.md. Five stages,
visibility before solar color/compose/readiness; depth1 with up to4 leaves, not
four Z lanes. Visibility uses byte140 padding; keep physical sampling/816B
scratch unchanged. Ordinary runtime/errors checked, full-frame18.87ms; not
100FPS, native parity or cold-compiler acceptance.

Local/solar staged lighting: docs/split-lighting-stages-2026-10-25.md. Split
before dependency pruning, five shared stages, same per-lane leaf.color scratch;
readiness must include solar before graph admission. No new buffers. Native
remains monolithic; browser compile/image proof is not native parity or FPS.

Leaf-stage depth contract/candidate: docs/leaf-lighting-dispatch-2026-10-25.md.
Glass/specular lighting depths12/4 from shared manifest, same tile scratch/ABI.
Only disjoint leaf.color writes; no whole-record concurrent stores. Actual GPU
ownership is verified, but heavy lighting compilation remains unaccepted.

Pro leaf compiler admission/primaryWater: docs/pro-compile-admission-and-water-2026-10-25.md.
Queue only leaves, guard delayed callbacks and late publication, drain started
work, retain explicit retry. Local Pro queue is not a device-global scheduler.
Water capability is independent of ring glass; reject incompatible later frames.

Rigid world composition/lifetime: docs/rocket-menu-release-port-2026-10-25.md.
Shared metric-hit snapshot and per-eye finish; preserve preliminary actor SSR.
Drain tracked uploads after abort, including mip compiler awaits, before device
destruction. Tests execute close-during-mip compilation, not just source checks.

World rocket plume: docs/rocket-live-world-2026-10-25.md. Shared small WGSL metric
depth variant, explicit unfilterable-float binding, preserved HDR depth alpha,
stereo slots and queue-ordered reuse. Transparent optics remain approximate.
Rocket plume: docs/rocket-flight-lab-2026-10-25.md. Premultiplied linear emission/
coverage, loaded opaque depth/no writes, bounded512particle/16view pool reused
only after caller GPU fence. Empty does no work. Actual browser source image;
serial-fenced QA host must not become production100FPS path.

Browser bitmap load ownership: docs/browser-bitmap-load-lifecycle.md. One
deadline/AbortController spans fetch/body/decode/resize; close late results and
successful siblings on rejection. Timeout fails explicitly, not silent texture
fallback. This is not a shader/GPU fence, mip deadline or proven old-hang fix.

Absent-world specialization: docs/absent-world-specialization.md. Feed the
same world flag to header/intersections; retain exact existing no-body returns.
Strict function boundaries and unchanged world-enabled hash are release guards.
Smaller dependency closure is not by itself faster compilation or FPS.

Boot progress task scheduling: docs/boot-task-yield.md. Progress yields must
not require presented frames; scheduler/MessageChannel/timer routes retain
port cleanup. This is not a GPU/frame fence or a cold-shader/FPS improvement.

Native medium bindings: docs/native-medium-bindings.md. Shared WGSL16/17
require real host entries even for disabled domains; two zero128B headers are
not active terrain/water parity. Probe imports production factories and passes
zero/independent-poison/restore GPU readbacks on Vulkan/DX12. Naga alone missed
the old missing host layout; full native rendering remains a separate gate.

Indirect demand and inverse HDR copy folding: docs/indirect-demand.md.
Mirror packed-f32 shader eligibility; independent optional failure/retry/dispose
jobs. Cancel only adjacent inactive glossy/indirect copies, preserve per-view
RGBA and active shader math. Actual fixed Ray Lab pixels match; active Path,
native/M4 and foreground performance gates are separate.

Optional glossy demand: docs/glossy-demand.md. Base/optional readiness and jobs
are separate; inactive glossy is an exact per-view RGBA copy, not stale scratch.
F32 eligibility and both ownership fences matter. Failures latch until explicit
retry; evict only failed compiler attempts, retaining valid stages. No FPS claim.

Transport binding state: docs/transport-bind-state.md. Cache bind state ONLY
within one pass/encode; lower layouts must share object identity, group2 key
includes object AND dynamic offset. Split diagnostics always rebind. Fewer API
commands are not measured FPS; preserve dispatch ordering and owned scratch.

World shader capability: docs/world-shader-capability.md. Immutable no-world
mode specializes only the radius accessor; fail before frame work on nonzero
body topology. All plain/staged families share the flag, native defaults true.
Source specialization alone is not measured compiler dead-code removal or FPS.

GPU refit ownership/current adaptation: docs/character-refit-current-port.md.
Refit encodes before ray consumers; admission retains previous display/history
on failure. Drain all sibling pipeline initialization before rejecting; retire
refit/admission before borrowed scene resources. Default remains CPU.

Graphics lifetime: `docs/graphics-session-lifecycle.md`. Ordinary scene picks
currently navigate and destroy the device; persistent session ownership is NOT
implemented. Do not remove device.destroy alone or claim serialized WebGPU
pipeline binaries. Preserve initial-menu zero-GPU and scene cancellation gates.

Scene-demand primary transmission: `docs/scene-primary-transmission.md`.
Browser capability filters only the four primary glass stages for no-world,
no-water scenes. Preserve secondary optics and lamp-glow atmosphere. Actual
A/B/A2 fixed-image equality passed; stable FPS and fast compilation remain open.

Whole-module pruning candidate: docs/stage-module-function-scope-2026-10-10.md.
Shared tiled finalization preserves exact retained bodies/globals/ABI; nested
template calls need balanced scanning, including inner calls. Full912/Naga15
and initial fixed-region GPU RGB equality passed, with unchanged10.94ms cost.
Not an FPS/cold-start win by itself. Clean5f04 host normal/underwater/active
glass gates passed; paired preload optimization evidence is separate in
docs/glass-preload-guard-2026-10-10.md. Public promotion tracked in delivery doc.

Use inside the Air repository, identified by `rhi/webgpu.js`,
`native/Cargo.toml`, and `shaders/webgpu/ray-pass-manifest.js`.
Paths below are repository-relative. Reinspect current code; the audit is dated.
Use `skills/feature-map.md` and `docs/scene-light-native-stages-2026-10-25.md`
before claiming frontend mode parity. Staged export/compilation is not execution.
Read `docs/engine-layer-contract.md` when changing engine/game/host boundaries.
Preserve four product layers: standalone renderer with video settings,
gameplay engine with Jolt, world with geographic/celestial domain data, and
authored game with scenes/mechanics/assets. World emits terrain/environment
descriptions through ports, not GPU commands or live solver pointers.
Platform/RHI adapters must not become separate games. Shared algorithms/data
contracts, not matching directory names, establish portability.

## Entry Points

- `rhi.js`: browser backend selection, currently WebGPU only.
- `rhi/webgpu.js`, `rhi/webgpu-frame-targets.js`: command submission and targets.
- `rhi/webgpu-uniforms.js`, `shaders/webgpu/ray-header.js`: browser/WGSL ABI.
- `shaders/webgpu/ray-pass-manifest.js`: shared shader composition and pass order.
- `native/src/gfx/renderer.rs`, `native/src/gfx/pipelines.rs`: native execution.
- `native/src/gfx/uniforms.rs`, `native/src/constants.rs`: native ABI mirror.
- `native/tools/assemble-shaders.mjs`, `native/build.rs`: generated shaders.
- `engine/game/frame-packet.js`: game-to-render boundary.

## Workflow

Empty-query compiler pass: `../../docs/direct-query-phases-2026-11-10.md`.
`optimizeClearQueryPhases` removes provably empty LOCAL body occurrences without
changing any WGSL module or ABI; mode/demand arrays preserve surviving occurrence
identity. Guard the LOCAL branch, not matching Sun text. Actual full/local GPU
proof is exact, but original cost still fails3modes: pass stays explicit/unwired,
runtime factory remains A+B. Fewer passes alone are not a production speedup.

For browser startup/cache diagnosis, reuse the existing device-session snapshot
and bounded counters documented in `../../docs/pipeline-cache-diagnostics-2026-11-07.md`.
Pending cached entries differ from all outstanding builds; retirement does not
cancel driver work. Counters are per-device and do not establish compile times,
per-bank attribution or disk persistence. Check device identity before comparing.

1. Identify the active frontend and renderer mode. Shader generation does not
   imply native execution of that pass. Check both the manifest and its caller.
2. Before changing a resource, list producers, consumers, lifetime, format,
   units, coordinate space, and maximum range. Propagate ABI changes through
   JavaScript, WGSL, Rust, bind-group layouts, and target allocation together.
3. Keep gameplay and DOM settings outside GPU resource ownership. Prefer typed
   frame data and an explicit capability query over backend-name branching.
4. Record pipeline inputs/outputs and optional-pass dependencies. Reuse the
   shared manifest instead of adding another independent pass list.
5. Validate shader assembly, affected pipelines, and both frontends where
   affected. Report unavailable platforms rather than assuming parity.

## Fragile Contracts

Solar upper-grid numeric packet/query:
../../docs/solar-upper-grid-query-2026-11-13.md.160Buniform/8Bcell, one readonly
storage binding; detached snapshots/outwardpacking/intervalfootprints. Synthetic
D3D12execution is not terrain/source freshness/native or frame-cost acceptance.
Caller still owns coordinateOrigin, empty-cell coverage and generation lifetime.

OFF headlamp source capability specialization:
../../docs/headlamp-shadow-specialization-2026-11-13.md. Exactselectedbranch,
F32thresholds, atomicmatchingbank required before integration. Four source/Naga
tests pass; automatic-layout compile probe failed360s beforecanonicalready,
analyticNOTreached. No speedcomparison, no unchangedrerun or defaultactivation.
ActualRHI followup completed0/326.562s, Direct94.400s/Specular96.444s; startup
STILL unresolved. Selectedsource derivation+15historicalrawreferences replayed.
Inactiveheadlamp HDR agreement is not active-method/switch/coldcache acceptance.

- Raw meter distances cannot be stored in half floats at orbital scale.
  Choose a documented depth encoding or suitable float32 resource and update
  every reconstruction consumer. Float32 world coordinates alone also do not
  preserve centimeter detail at planet radius.
- Multiple `queue.writeBuffer` calls to one uniform allocation before a single
  command-buffer submission do not snapshot uniforms per draw. Use separate
  allocations, aligned dynamic offsets, or an indexed per-draw data buffer.
- Define projection Y, UV origin, handedness, depth range, and camera-relative
  origin explicitly. Do not solve native orientation with blind shader-text
  replacements.
- Account for bytes per pixel and peak resource lifetimes before adding targets.
  Allocate optional resources only when needed; verify resize/disposal behavior.
- CPU physics roles remain parallel to exported boxes, not new GPU ABI fields.
- Add common effects to shared WGSL composition and common scenes to the export,
  with frontend resource/input/UI adapters rather than duplicate implementations.
  Native Pro execution does not establish Standard-mode parity.

## Native Direction

Local iOS first launch: `../../docs/ios-device-first-launch-2026-11-11.md`.
Thin staticlib host shares App/wgpu/Jolt/assets. SDK27 requires one UIWindowScene;
attach the winit window before GPU init, keep winit UIApplicationMain ownership.
Air/A19Pro Lab image and A16 menu witnessed; other scenes/lifecycle/FPS remain
open. Do not infer full native/browser parity or simulator/store acceptance.

Preserve WGSL/wgpu portability where practical. Vulkan and Metal are graphics
backends; MetalFX is an optional native reconstruction integration. A Metal
backend does not provide MetalFX automatically. Inspect the repository's pinned
wgpu version and official API documentation before designing interop.

Require a shared color/depth/motion/jitter/exposure/history-reset contract
before adding a temporal upscaler. Keep a working portable path when native
features are unavailable. Do not advertise hardware ray tracing or WebGL until
an implemented, tested path exists.


Physical Android Adreno810 Lab compatibility (2026-11-11): see
[mobile receipts](../../docs/mobile-menu-frame-generation-2026-11-11.md).
Vulkan ERROR_UNKNOWN pipeline-link failure lost the device; subsequent buffer
writes were secondary failures. Per-device callbacks now stop work and permit
one bounded menu recovery. Compact Lab Local/Solar whole-leaf stores and Compose
aggregate materialization/inlining linked on the phone with canonical384B graph;
no quality/model reduction. Canonical-vs-rewrite authored Metal128x96 full-BVH
frame was bit-exact. Do not generalize this fixture to all views/devices or call
Android performance fixed: observed HUD about2FPS. Query split/workgroup/no-opt
experiments were rejected and removed. Native driver SIGSEGV is not intercepted.


Physical Android input/GPU attribution (2026-11-14):
[implementation and limits](../../docs/android-mobile-input-and-frame-cost-2026-11-14.md).
Android redraw owns simulation clock; bounded30 real-Jolt steps prevent dt>.25
input freeze, not GPU stalls. Canonical quality retained. Isolated dry Lab
record256 probe remains OFF; actual Metal image equality and Adreno reverse
control409->367ms do not mean playable FPS. Character-BVH omission is diagnostic
only; posed-tree CPU aggregate worsened11.6%, runtime topology unchanged.


OFF native Specular density (2026-11-14):
../../docs/android-mobile-input-and-frame-cost-2026-11-14.md. Actual Adreno Lab
compact256 counts447830/827160active (54.14%),20empty/30full/5partial tiles,
activeSky0/nonfinite0. All55tiles before scratchreuse, tightpartialwidth;2KiB
nonblocking readback, diagnosticframe excluded fromcost. Shader earlyreturns
already omit inactive shading: counts are not FPS savings or indirect promotion.
No compaction implemented. Earlier noSun scratchclassification withdrawn due
wrong128pitch on65wide tile; fulltexture failure remains valid, branchunknown.


Exact GPU tile-demand probe REJECTED (2026-11-14):
../../docs/android-mobile-input-and-frame-cost-2026-11-14.md. DensePrepare/Compose,
GPUany+perTile12Breset, indirectExpand/Local/Solar. CPU4Node+3Rust and actualMetal
zero-active-zero/full259x131 final+intermediate parity passed. ActualAdreno
Spec195.269->192.180ms, CPUencode4.295->12.410ms, presentation358.597ms unchanged.
OuterGPUtime includescounter/barriers. Runtime removed; CPUaudit/evidence retained.
No speedup/default/commonbuilder claim; do not repeat similar dispatch sweeps.


DESIGN ONLY immutable leaf / mutable color bank:
../../docs/specular-split-color-design-2026-11-14.md. One existingbinding, typed
Header80/LeafInput160/Color16 banks, fixedN16384=4MiB; CPUlayoutverified only.
Not implemented/compiled/GPU-qualified; no speedclaim. Requires explicitbanked
manifest/allocation/cache identity (not fakeAoSstride256); tinyviews grow to4MiB.


SOURCE ONLY split-color-v1 milestone:
../../docs/specular-split-color-source-2026-11-14.md. Sharedfactory explicit
specularStorage flag createsHeader80/Input160/Color16 fixed4MiB samebinding;
noAoSbytesPerPixel.7positive-controlledCPUtests/10completeNagamodules PASS,
canonical13/13 inclNaga. No nativehost/exporter/browseractivation/phoneGPU/FPS
acceptance. LiveimmutableDryownerproof and fixedallocation are FUTURE gates.


OFF split-color native/Metal milestone:
../../docs/specular-split-color-native-metal-2026-11-14.md. ExplicitFixed4MiB
allocation/Nagaactualspan+banktypes, source/owner/revisionidentity and dryview
preflight beforewrites; nofake256stride/noLeaf176 workaround. CPUadmission/planner/
profile suites and export3PASS,
actualMetal fullfinal/intermediate/focus exact with positivesky/fullactor/shadow/
motion, poisonedbanks+destinations, partial/stereo/resize/OFFON. Androidbuild/
Adreno/performance NOT run; awaitreview. Defaults remaincanonical.


Adreno split-color qualification REJECTED:
../../docs/specular-split-color-adreno-2026-11-14.md. ActualsharedLocalLighting
sha b6252a5197dbab8bc7c4d5e693596d0cea3e2dc3f8e64906c857b97470ca4a11
failedERROR_UNKNOWN/deviceLost on testedAdreno810/0800.46; Prepare/Expandlinked,
Solar/Composenotreached. NoBframes/FPS/imageclaim. No176adapter/retry/rewrite;
acceptedArestored. Metadata/limitsfallback doesNOTrecoverlostdevice. No further
similarstore sweeps. Source/Metalqualification remainsseparate, defaultOFF.
