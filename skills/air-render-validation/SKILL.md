---
name: air-render-validation
description: "Verify Air graphics changes with shader/pipeline checks, existing-browser visual regression tests, console/GPU errors, and reproducible CPU/GPU performance measurements. Use before declaring a rendering bug fixed."
---

# Air Render Validation

Forest equal-coverage far WebGPU (QA manual): ../../docs/forest-tile-lod.md
§Equal-coverage live WebGPU witness. Rawindex8c59c361c Chrome loopback ROOT
(menuForest first same tab; NOT staged/ground/build), far2512m preset,
fixed2026-11-14T13:00Z, render1097x570 display2x, forestTiles16 both; full adds
forestTilePlan=full OFFinprod. Same16tileIDs/17408trees; indices-65.58%
(1315584 vs3822336high) ranges16to32 NOT rangecompression/FPS. GPU paired
adaptive n23 med41.88p95132.49 vs full n6 med43.68p9597.81; rigid0.79/4.31
vs1.28/1.31; grouped specular17.43/66.24 vs18.81/51.76. ~1s both. Observed
adaptive+gpuStagePerf=specular n24 frame43.29/124.88 Prepare6.98/28.10
Expand1.31/7.33 Lighting1.15/5.26 Solar1.02/5.79 Compose6.52/17.06 rigid1.05/2.55
profiling-only splits NOT grouped pass proof. Jolt local WASM nogeopack. NOT
exposure/fog/imageparity/FPS/native/prod. Next hypothesis recordbandwidth/
reconstruction not newcandidate. NOT reflectionMixFactor moves (7.08vs6.95 inconclusive).

Actual fullRHI exactcache: ../../docs/exact-terrain-cache-full-rhi-2026-11-16.md.
All163840completed,3tails1989->473->2->0;6LDRimages+changedSunpair bitexact.
GPU19.464192->8.454144ms vsEXTENDED32768ref, NOToldprod1024gain. Cold105.42ms
excludesprepare; reviewsubmit/refobserver fixes AFTERrun. No unchangedrepeat;
ordinary/moving/sourcepublication/native/startup andinclusivecost remainOPEN.

Actualcachepipelinecreation: ../../docs/exact-terrain-cache-pipelines-2026-11-16.md.
RTX3060Ti3pipelines PASS/0validationerrors, warm2.192s/seed2.832s/advance1.440s
APIwall.0dispatches; notcoldcachecompiler/FPS/startup/image proof. No repeat.

Actualdepthpair completed: ../../docs/conforming-terrain-depth-2026-11-16.md.
132003/163840seedcovered; uncovered237hits identical,1809nearerobjects correct.
104canonicalnegative->hit,maxalongraydelta54.8677m; no physicalmiss/roottruth.
7analyzer tests+actualCPUreplay. No unchangeddepth/perf rerun. Next bounded
source-residual/root diagnosis, not tolerance waiver or fullmesh census.
Raw42filedeptharchive+7independentreplay/corruptiontests now preserved;
`tools/pack-conforming-depth-evidence.mjs`, noGPU/sourcequeries inreplay.

Depthdiagnostic preparation: tools/helpers/conforming-primary-depth-capture.mjs
is QA-only synchronous mapped-byte clone;5CPUtests, not GPU qualification.
After rejected readbacksettles, abort thenclose restoresoriginalanalyzer;
never restore duringpendingmappedread or maskoriginalGPUfailure.
See ../../docs/conforming-terrain-full-rhi-2026-11-16.md. Seedcoverage requires
hit+material+albedo/emission and exactframe admission, not positive depth alone.

Completed conforming fullRHI: ../../docs/conforming-terrain-full-rhi-2026-11-16.md.
ABBAAB16measured/cohort,8warm, GPUmedian8.84736->8.126464ms; driftvisible.
LDR4521pixels/max90 differs nearhorizon; not HDR/depth/firstroot/coverage proof.
No hitmask saved; host counters cannot infer fallback. No unchanged GPUrepeat.
Raw41file archive + offline verifier6tests nowretain warm145sample ledger,
source/viewpins, PNG/RGBA/repeatability, cleanup and corruptsummary negatives.
CPUsubmit1.0084->1.3745ms; fenced10.1164->9.7100ms is not browserFPS.

Conforming terrain GPUdepth: ../../docs/conforming-relief-gpu-2026-11-16.md.
OneactualD3D12pairedRHI4225pixels/.120496mmdepth/2mmgate,shift1mcontrol,
3canaries/57maxnodes. Raw17filearchive plusindependentbrute/corruptnegative tests.
Restoredgeometry0sourcequeries; cameraaxes differfromidentityuploadaxes.
No unchangedGPUrepeat; no currentview/canonicalroot/fullframe/FPS acceptance.

Completed browser burst: ../../docs/fenced-browser-burst-result-2026-11-16.md.
240submitted/last120aggregates, fullGPU39.3216ms; Specular16.515/atmos8.323/
primary6.160. CPU23.9/BVHsubset7.05ms. No rawtimestampquantile replay, clocks,
pairedgain/HDR/ordinaryFPS. No unchangedburst repeat forbettertail.

Fenced browser QA burst: ../../docs/fenced-browser-gpu-burst-2026-11-16.md.
240cap/oneGPUfence, successdedupmicrotask/nonSubmittedtimer/completionRAF.
ExternalRAFguard preventsfork; abortchecks.6scheduler tests not actualburst.
Microtask/GPUretirement not presentation/input-yield/ordinaryFPS guarantee.

Actual CPU API export: ../../docs/browser-preparation-api-2026-11-16.md.
Derivedrendereronly receipt17moduleinfoscomplete/1pipelinepending;97s pipeline
wait vs<100ms validation,0evictions. Preservependingnull; not isolatedcompiler
CPU/GPU/FPS evidence. Downloadwait timeout didnotmean downloadfailed; no retry.

Browser startup scope regression: ../../docs/rigid-retirement-browser-scope-2026-11-16.md.
RHI owner creation must share idle-guard lexical block. ActualChrome boot now
passes to preview. Earlycompile CPUphysics/camera-relief dominate; notsteadyFPS.

Normalprefix consumer cost REJECTED:
../../docs/normal-prefix-consumer-protocol-2026-11-16.md. ActualRTX7passes vs1,
80rawticks replayed, median+12.5%/P95+12.727%. Both19pending despite19admissions;
not19physicalmisses. Five fallback controls exact. No unchangedrepeat/activation.

Normalprefix actualGPU component: ../../docs/primary-normal-prefix-gpu-2026-11-16.md.
Raw760channels/5boundruns/states/negativecamera replay; scalarcapture reused,
copied80B adapterheader is NOTindependentboundproof. Originalscalar functions
unchanged.110KBarchive derived field/hierarchy mustmatchactualupload hashes.
9buffers fenced; no continuous/GPUfield/FPS certificate or samecohortrepeat.

Canonical normal-prefix CPU: ../../docs/primary-normal-prefix-feasibility-2026-11-16.md.
19positive > extractedconservativeGPUreach, NOTactualoverrelaxedprogress/FPS.
Count analyzer152control+19prefix fields/19proposalcoords; proposalfalsecerts.
No newGPU/network/runtime. Next existingfieldGPU on NEWdomains, not oldcorpus.

Parent-domain replay: ../../docs/primary-parent-domain-diagnostics-2026-11-16.md.
ExistingGPUcamera bytes + CPUmodel only,19rays/152queries classifications exact.
AllfixedX intervalsstraddlezero/normalrange, notscalarphysicalcrossing proof.
NewGPUexecution=false. DefaultUNKNOWN/shape/budget unchanged, no guardrelaxation.

Canonical phasefusion compare deadline:
../../docs/direct-shadow-phase-fusion-canonical-cost-2026-11-16.md. Authenticated
SIGKILL300s atbaselineDirectLighting, NOframes/report/candidatepipelines. Test
PASS validates failedreceipt only; cannot inherit legacygate as ordinaryparity.
Coarse compile label does not identify module/validation/pipeline API wait.

Hard-depth phasefusion: ../../docs/direct-shadow-phase-fusion-hard-depth-2026-11-16.md.
640F16exact, rawtimestamps and20480dispatches independently replayed, samefixed
gates all8PASS vslegacy. Noordinary/native/actor/v4/gameFPS acceptance. Delta
CAS requires authenticated priorfailedarchive; preserve rejection, do not repin.
Higher-mode improvements are not caused by hard-only depth change. No repeat.

Pointphasefusioncost: ../../docs/direct-shadow-phase-fusion-point-cost-2026-11-16.md.
640raw warm/steady F16images exact + timestamps independently replayed. Fixed
5%median/P95 inclusive+steady/warmmax rejects0/.5. Quantization65.536us and
baselinefirstwarm176ms do not waivegate or establishcoldcompileimprovement.
Legacylane baseline, v3, noactor/post/native/gameFPS; no activation/repeat.

Orderedphasefusion actual state gate:
../../docs/direct-shadow-phase-fusion-2026-11-16.md. RTX E1/E9 21cases each,
full240B scratch exact/validRGB exact/errors0; independent rawreplay/source
rebuild. Synthetic globalRelief=false/localsubset, E9 final samples emitter8,
invalidstates injectedatreducer. No fullscene/image/FPS/startup/native claim.
Next detailedfield then realRHIcost, not unchanged synthetic rerun.

Cellprefixcomparison: ../../docs/primary-cell-prefix-2026-11-16.md. Same19rays,
CPUpositive28.43868m < extractedGPUconservative29.59417mminimum. Rejectprepass;
not actualoverrelax/fullroot/liveframecost. Helper/rate/source/rawbytes/Naga
replayed, workerreview confirmed scopes. No repeatedpitchsweep or FPS claim.

Primaryfeasibility: ../../docs/primary-segment-feasibility-2026-11-16.md.
GPUonlycaptures19exactcamera/shellrays; existingCPUmodel152queries0clear19unknown.
No fieldGPUwork/newtimingclaim. Parentnormal-sign domain blocksallattempts.
Naga/rawcamera/source/CPUreplay+negativecontrols; no blindconsumerintegration.

Sharedcanonicalpolicy: ../../docs/canonical-point-policy-refactor-2026-11-16.md.
NoGPUrerun:27tests rebuild exact archivedstandalone/monolith/split/default/
portable/tight/finiteparent/partitionWGSL. HistoricalJSsnapshot is historical;
currentbuilder must reproduceactualshader. Existingcanonicalfield/split gate
alreadyrun; next actualconsumer cost/epoch/image, not duplicate primitives.

Canonicalpointbounds: ../../docs/canonical-point-bounds-2026-11-16.md.
Actualrawatan2 same originalscalarfunction/10930recordsexact;2184bounded2unknown,
10920samplesenclosed. RTXchild2524exit0/errors0, Naga+negativeoracles pass.
Not continuous/fullfield/FPS. No repeatedcorpus or duplicate radialprimitive.

ArithmeticGPUcorpus: ../../docs/f32-interval-core-gpu-2026-11-16.md,680cases
671valid9invalid,child30400exit0/errors0. Rawinputs/outputs/executedWGSL archived;
negativeoracles narrowedbounds/invalidpromotion/truncation reject, Naga checked.
Not universalcompiler, wholefield, visibility, pipelinecompiletime or FPS.

Rootstagnation hypothesis DISPROVED: ../../docs/seeded-root-stagnation-2026-11-16.md.
Actual512x320/fullrange/v4,child4432exit0/34.541s/errors0;zero tNext==t,
same1989exhaustions/12.239Mcalls/4MRTexact. Bit30QAflag only, defaultWGSLexact.
No minstep/capraise/clearmisses or unchangedrerun. Notframecost/FPS evidence.

Matched actualRHI v3/v4 qualification:
../../docs/primary-sky-view-matched-rhi-2026-11-16.md. V4 actualcamera-resident
12.89MBpacket,18exactfinalimages/96samples per role/state, costgatesPASS. No
unchanged frozen reruns: next browser/motion/stereo/banks and100s Direct/Specular
compile waits. Shared archive verifier retains v3 checks; no default/FPS claim.

Same lazyRocket launch now completed v4 publication:
../../docs/rocket-lazy-transmission-2026-11-16.md. SourceREADY/viewSchema4,
core/baseREADY,no pendingAPI/noGlassMain. Pair Direct local141.282s/Specular
local143.304s STILL severe. No repeatedstartup/normalclockFPS/positiveglass
acceptance. QA open, settings open; no preparation job remains pending.

Partial live lazyRocket: ../../docs/rocket-lazy-transmission-2026-11-16.md.
Core/baseREADY,noGlassMain,stageId directLighting72.184s. Pairbank stillpending;
sameQAjob remainslive. Do not restart onturnboundary or claim fullFPS/positive
glass acceptance. Low420/405MHz clock observation is not a speedup certificate.

Live Rocket startup receipt: ../../docs/rocket-live-startup-2026-11-16.md.
Compute API receipts now carry Pro leaf stageId, separate from shared entryPoint;
diagnosticStageId is NOT a pipeline-cache key or shader permutation. Old receipts
without stageId cannot be relabelled from size alone.41 focused tests, no live
stage-labelled receipt yet. Module validation remains shared across consumers.
Previewcorecompiling/DEMresident, directMain87397chars pending. GPU65.634ms
andRAF1004.3ms are separate observations, NOTsteadyFPS or a cause certificate.
Use downloaded diagnostics when UI event observation times out; never repeat
the click before checking actual Downloads. No duplicate outer-shell candidate.

Rootwork counts: ../../docs/seeded-root-work-2026-11-15.md. Actualfullrange
1989terminalexhaustions vs priorbounded4000m1unknown; don't conflatemisses.
RawMRTexact/12.239MtraceSamples. Privatecounter affectscost so NOTtimingproof;
exhaustionflag marksfinalreturn only, 1025samplesalone can bepositive laststep.

Fallbackrow cohort: ../../docs/seeded-fallback-bands-2026-11-15.md. Upper3.604ms,
horizon3.342/lower0, rawMRTexact+3Nagamodules. Extra passboundaries/guards mean
costs NOTadditive. Upper has1084farpositivehits; negativesNOTskycertificate.
Next separate negative/positivecohorts, not truncation/unchangedbandrerun.

Primaryterrain attribution: ../../docs/seeded-pass-attribution-2026-11-15.md.
24alternatingpairs actualu64timestamps: covered.0655ms/fallback4.522, ~98.6%
ofseedcompute. Whitecontrols/objectsOFF, extra passboundaries; excludesraster/
atmo/lighting. NOTfullFPS. Next uncoveredcohort, not unchangedprobe. FullRHI
archive missesactual object/patchbytes; do not invent replay from metadata.

Full-RHI seeded QA contract: ../../docs/seeded-terrain-full-rhi-2026-11-15.md.
Finalfourthrun29884terminal0/288.15s/errors0, sixABBAAB realimagecohorts.
Variantimagesstable/1309changed; timingsdrift/inconsistentdirection =>NOwin.
No default/deploy acceptance; next labelprimarydispatches/distantfallbackwork,
not unchangedfullrerun. Atmobudget0 diagnostic, notbrowserdelivered1e-4.
Observer must match compatible layout DESCRIPTORS, not GPUobjectidentity:
pipelinecache duplicatesBGLs. StrictseedF32 admission refuses headlessVM arrays;
copy them explicitly acrossrealm boundary, do not weaken owner or count a
false-return canonicalframe as seeded. Initialtwo ownedattempts terminalfailed;
neither qualifies candidate image/FPS. Keep returnedrealcohorts separate.
Thirdattempt found gameframe/seedDTO namecollision; explicit adapter+realowner
mock nowrequires rastercallback. Never spread renderer.frame into seed options.

Guardedfrustum CPU+GPU: ../../docs/terrain-frustum-preparation-2026-11-15.md.
Child27204terminal0/23.90s/errors0, realprimary113473changed/50367allMRTexact;
130refs.549mm,normalp95.615/max1.339deg. Depth1.074m remainsOPEN. Sourceview
replay/strictguard/rotatedtests; no litimage/steadyGPU/FPS acceptance. Archive
inherits oldcanonical/field withcheckedSHA refs, not missingunknown inputs.

Realterrain seededowner: ../../docs/raster-seed-terrain-2026-11-15.md.
Actual512x320 113471changed/50369allMRTunchanged;130refs raster.244mm,
normalp95.420/max1.477deg, scalardepth4.229m remainsOPEN. Initialdummyobject
counts producedNaNs despite depthcheck; correctedfixturecounts0 and allfloat
validation. No fullscene/imagery/FPS acceptance; don't repeat unchangedprobe.

Seed resourceowner actualGPU: ../../docs/raster-seed-owner-2026-11-15.md.
Child24328terminal0/38.57s/errors0, real primaryentries (notmaskkernels),4x2
emptyseed all4MRTcanonicalexact/syntheticseed8pixels depth10. Owner source/raw
archive pinned; framegraphhook orderingmockonly. No realtile/livegame/FPSclaim.
Pipeline preparation/processduration is NOT steadystateGPUtime. Next complete
viewqualifiedterrain+scene integration and image/cost, not unchangedmicroprobe.

Seeded covered-primary GPU behavior:
../../docs/raster-seeded-primary-2026-11-15.md. Actualcanonicalobjectcode on
synthetic spheres/box: foreground/behind/ties,10invalid seeds unresolved;18
source/raw/control/Naga/manual tests. Child13940terminal0/739.6ms notcompiletime
or FPS. CharacterOFF/dummyassets; no RHI/fallback/texture/sourceview admission.
Reviewtieissue fixed and locallyGPUtested, not secondreview. No defaultchange.

Dense actualview canonical normal/depth gate:
../../docs/view-lod-dense-gpu-2026-11-15.md. Terminal-onlyreturn marker makes
1exhausted outside tile explicit, neverclear.113471rasterpixels allcanonicalhits,
normals p95.420/max1.477deg, depthmax4.229m staysOPEN. Prior187depthsbitexact.
25tests/rawNaga/fullvisualtexels. Falsecolour NOT final lit/projectedfeature/FPS
proof; callbackaftertrace doesnot saveprimarycost. No unchanged repeat.

Actualview LOD raster gate PASS: ../../docs/view-lod-raster-gpu-2026-11-15.md.
187coverage samples/130hits depth.244mmvs2mm. Shiftcontrol legitimately adds
2edgepixels; unshifted gate unchanged.21tests/raw/fullnormaltexels/Naga.
Falsecolour is not final lit/canonical image; prior2.550m grazingrootdifference
stillOPEN. No ordinaryscene/FPS/physics/deploy claim; next canonicalimagegate.

Actualview canonicalGPU ray check: ../../docs/view-lod-roots-gpu-2026-11-15.md.
Currentcanonicaltrace source (oldfieldonly archive was pruned),187rays and1m
biasedfieldcontrol.130localhits allpositivecanonical; rawfieldgate passes but
depthmax2.550m isNOTaccepted/hidden.17tests rebuildraw/currentWGSL/Naga and
postrun grazinganalysis. No firstroot/normal/projectedimage/FPS or planetclear.

Projected LOD newcriterion, not waiver: ../../docs/adaptive-terrain-view-lod-2026-11-15.md.
CPU13678tri/198623calls/41034holdouts with localallowances, maxraw.2297m;
uniform5cm failure unchanged.26tests verify topology/defaultarchives/statusblock
and actualdoubled-FOV projection inequality for known displacements. Scalarfield
proxy/continuousscreenerror unproven; no GPU/FPSclaim. Immutableviewkey carried,
but host/sourceidentity enforcement remainsgate. Independentreviewclosed.

Preparation budget failure is now attributed, not a GPU hang:
../../docs/adaptive-terrain-stencil-cost-2026-11-15.md.237129trainingcalls+
61794requiredholdouts exceed250000. Cheapprobeorder saves3437only, rejected
and removed;18tests replay exact archivedmodule and raw originalview. Do not
raise cap/reduceholdouts/call incompletevalidation a5cm pass. No GPUrun.

Adaptive fullRHI trial excludesFPSacceptance:
../../docs/adaptive-terrain-rhi-2026-11-15.md. Actual28frames8.978ms BUT patch
3kmoffview; imagecheck caught wrongcentre. Corrected actualtarget CPUreplay
budgetfails beforeGPUcompile, capsunchanged.21tests authenticate frames/timings
and preserve rejection. Never accept drawcalls as visibleterrain coverage.

Adaptive paired ray-plane gate PASS (not ordinary activation):
../../docs/adaptive-relief-ray-plane-2026-11-15.md. Child19560terminal0,
4225pixels depthmax.115mm vs2mm,1mcontroldetected;27focusedtests and rawreplay.
Existing shared method, no gatewaiver. Singleviewport not roots/coverage/FPSproof.

Adaptive retained-raster setup diagnosis (same result doc below): unsnapped
software interpolation agrees with brute rays13um; diagnostic1/256pixel setup
reduces actualGPU RMS28x/max.485mm. No new GPU run.18focused tests preserve
the original failed2mm gate. Attribution support, not portableproof/FPSfix.
Existing primary-ray-plane-depth is OFF; inspect prior evidence before retry.

Adaptive raster numerical gate FAILED:
../../docs/adaptive-relief-raster-gpu-2026-11-15.md.4225actual paired-owner
pixels covered, raster2.985mm exceeds2mm; query82um,1m control detected.
17raw-replay/negative/field/query/manual testsPASS preserves rejection, not
runtime acceptance. Child5880 terminal1/no deadline; don't retry unchanged or
relax gate. Next retained setup/interpolation versus placement diagnosis.

Adaptive uploadedmesh versus actualGPUfield:
../../docs/adaptive-relief-field-gpu-2026-11-15.md. Child22224 terminal0/2.510s,
152766probes and biascontrol, rawreplay+Naga.51focused testsPASS. Currentinput
positions rounded once toF32, CPU reference uses samepositions. This does not
validate raster/firstroots/continuouserror/nativeGPU or FPS; keep flagsfalse.

Actual adaptive localmesh query qualification:
../../docs/adaptive-relief-query-gpu-2026-11-15.md.47focused tests include exact
prepared-array rebuild, brute-force raw query replay, normals/UV/status/tails,
negative controls and actualmoduleNaga. Child13356 terminal0/1.724s/noerrors.
This is NOT actualscalarfield/raster/fullworld/nativeGPU/FPS acceptance; no
timing-query cost run. Never turn localmiss or exhausted into planetclear.

Memo complete-frame trial is now REJECTED:
../../docs/point-statistics-memo-rhi-result-2026-11-15.md. All12states/raw HDR/
display/first frames exact, but cost fails; Sun0horizon214.565 ->234.160ms.
Archive replay includes corrupted-HDR/old-budget/missing-counter controls.
No unchanged rerun, default activation or performance/deployment claim.
The following describes its predeclared protocol, not a pending experiment:
../../docs/point-statistics-memo-rhi-protocol-2026-11-15.md. Strict seven-flag
admission excludes old atmosphere budget/parent candidates. Same-RHI observer
swaps atmosphereMain only, inclusive ABBAAB plus stored HDR/display and first
frame controls.23policy/observer tests PASS; no whole-frame result from this.
Independent validator review found legacy reader required parent-elision/budget.
Reader now has strict --point-stats-memo mode, same raw image/HDR/source checks,
all inherited timing/drift gates plus5%material-state gain/fence regression.
Inherited10%Sun0/horizon gate retained. GPU execution complete; cost rejected.

Before scheduling any candidate GPU run, locate its later *result* and rejection
report, not only its protocol/HDR milestone. In particular RGB aerial cost is
already REJECTED (aerial-rgb-cost-result-2026-11-13.md); quarter coverage likewise
(aerial-mixed-quarter-result-2026-11-13.md). Earlier HDR open-gate text is stale.
No unchanged reruns, even when current Rocket cost admission succeeds.

Fixed-clock Rocket FULL schema4 atmosphere ON/OFF/ON control:
../../docs/rocket-fixed-clock-atmosphere-2026-11-14.md. Actual GPU medians
34.93/19.20/35.39ms,120samples each; terrain remains active. Both atmosphere
and Direct costs change. Atmosphere restored; no FPS fix/default quality cut.
Do not mistake intermediate schema3 readiness or this one control for broad
performance acceptance. Raw exports and two evidence tests retained.

Browser progressive status now namespaces terrain queue separately from reflection
preparation/failures via existing getReflectionCompilationStatus, throttled200ms.
Six focused UI tests cover queued terrain plus active/failed reflections and
compact visibility/abort. No GPU scheduling change; loaded QA tab predates this
UI patch. Do not equate queued terrain trace with the active compiler operation.

Local fixed world-clock QA: env/browser/diagnostic-clock.js accepts unique
framePerf=1&worldTime=canonical-UTC-with-milliseconds only on loopback. App freezes
date advancement only (not physics/animation); precisionQA clock ownership wins.
Scene export records sanitized worldClock mode/UTC/rate.16CPU policy/host/export
checks PASS; no GPU runtime or deterministic whole-game claim. Current loaded
tab was reloaded: actual exports retain fixed UTC/rate0 while operation28
progresses pending->fulfilled63831.4ms. Core ready, reflections still compiling.
See docs/pipeline-api-phases-2026-11-14.md; not final startup/FPS acceptance.

Opt-in pipeline API phases: ../../docs/pipeline-api-phases-2026-11-14.md.
Unique loopback framePerf=1&compilePhasePerf=1 enables bounded128records in
device-session cache snapshot/scene export. Separates module construction,
diagnostics receipt and pipeline creation; host/API intervals NOT GPU/driver
attribution.47CPU/mock checks. Actual intermediate browser export now exists:
pipeline-api-phases doc records Direct13.914s pipeline vs186ms diagnostics,
Atmosphere6.793s vs12.9ms, another Direct pending; core not ready, preview only.
Not pure driver/compiler time or startup/FPS acceptance. Clock failures
cannot reject render work; fulfilled info call can still contain shader errors.

November14 ordinary UI recheck: ../../docs/rocket-ui-recheck-2026-11-14.md.
Browser connector absent but @oai/sky native UI works. Existing Chrome132696 is
LIVE Rocket on old dirtyd70local4173, GPU58ms/atmo23ms/CPU1.45ms. No parallel GPU
jobs.7profile tests pass; negative Sun/up cosine is NOT canonical blocking proof.
Do not add a zenith mask or claim current-source/visual acceptance from this data.

Canonical relief MISS must distinguish shell exit from iteration exhaustion.
QA private-integer instrumentation preserves arithmetic and default source;
docs/solar-root-witness-2026-11-13.md records150exits/25hits/zeroexhaustion,
350bitexactpriorrecords. Sampled completion is not continuouscoverage/FPS proof.
Cross-archive frame audit found0.10..0.11m F64/GPUbodycenter mismatch; rebuild
bounds in exact rounded GPU local coordinates, not merely rounded renderOrigin.
tests/solar-upper-gpu-frame.test.mjs retains this negative provenance witness.
ExactframeGPU followup6064 preserves100clear/150completedexits/25hits. Next
prove whole biased-ray segment stays in prepared geographic domain through
canonical shell tExit; receiver containment alone misses out-of-domain mountains.

Conservative shadow interval experiment remains tools-only:6CPUtests but only
4/128regional admissions and328msCPUbuild, not a performance solution. A green
strict classification check is not evidence of useful admission/cost. Retain
both0admission and4admission reports; covered-sun-shadow-query-2026-11-13.md.
Full-body trial: docs/aerial-full-body-cost-policy-2026-11-13.md.4groundstates
safe/gains, but6inactive safety failures => overallREJECTED.12HDR/displaypairs
pass.2880frames dispatch authenticated; policy counts include preflight.8tests
replay archive; no ordinary FPS/default/native acceptance. No unchanged rerun.
Optional AIR_ROCKET_COMPLETION_PHASES records host waits separately; oldfencedMs
includes event-loop yield. Neither queue latency nor residual is GPU execution.
Actual phase capture completed: docs/aerial-completion-phases-2026-11-13.md.
Long measured tails sit in queuewait, not explicit yield; cause still unknown.
7tests/421KBarchive; diagnostic marker refused by cost evaluator. No unchanged
rerun or deleting tail gates; next distinguish scheduling from callback delivery.
Tinyqueue control: docs/queue-responsiveness-control-2026-11-13.md.512clear
submits maxwait2.775ms, no longtail; GPUtimestampdeltas all0 (not calibration).
Only a different workload control, not engine innocence. Actual-frame heartbeat
ALREADY completed in the same linked document:2880records, delayed host timers
inside long queue waits, no GC/native/scheduler cause identified. Do not repeat
unchanged phase/heartbeat/tiny/full trials. Next needs new scheduling evidence.
Paired525056byte upload control also lacks150mstails (768submits,6zero readbacks,
maxwait2.666ms). docs/character-upload-queue-control-2026-11-13.md. Does not model
engine shaders/CPUfill/heap conditions, so no actual-frame causal claim. Stop tiny
control sweeps; ordinary GPU rendering/startup and host attribution remain open.

Mapped atmosphere numeric fixture: docs/covered-sun-shadow-query-2026-11-13.md.
Constant physical inputs yielded12ULPredT/fallback divergence despite same
extinction source. Shared runtime80B inputs pass original exact gates onRTX3060Ti;
retain both archives, never widen tolerances or treat source identity as bit
identity under changed compiler graphs. Neither fixture certifies scene/FPS.

Ray-plane primary depth candidate: docs/primary-ray-plane-depth-2026-11-13.md.
Archive exact module/raw buffers and replay depth maxima, coverage and all
outside-viewport sentinels. Zero and offset RTX3060Ti runs pass unchanged2mm
gate below0.125mm; four views are not horizon/near/composed-v4 certification.
Additional75/85degree16m cameras pass below0.162mm with2795/1885hits; reject
empty tilted controls rather than treating no hits as successful depth evidence.

Primary terrain regression triage: docs/primary-terrain-regression-triage-2026-11-13.md.
When isolated disposal VM lacks new owner locals, update null-default fixture and
retain original failure tests; add pending-prepare/fence-before-retire control.
Do not treat historical hash failures as runtime bugs or bless them by updating
pins blindly. Cascade reconstruction independently fails on baseline4051fb8d6;
other optical source mismatches remain unclassified/open. Full suite not green.

Full-RHI primary integration witness: tools/primary-surface-rhi-gpu.mjs and
tests/primary-surface-rhi-evidence.test.mjs. Core ready does NOT mean final
atmosphere graph ready: await ensureReflectionPasses with all optional features
skipped and assert atmosphereReady before A/B captures. Otherwise preview resolve
vs atmosphere caused18533pixel mismatch with identical uniforms; fixed seed did
not fix it. Ready sequence-seed run has exact display/HDR repeat and headlamp
material response. Archive docs/evidence/primary-surface-full-rhi-20261113/gpu.zip.
No ordinary scene, terrain performance, shadows/reflections or native acceptance.

Bounded geographic query cost: ../../docs/geographic-query-cost-2026-11-13.md.
Actual16x4225ray interval median0.852msnearest/0.655msany for coherent hits;
65536nsquantum, warmed overwrite benchmark,72raw timestamp pairs archived.
No actual atmosphere/full-world/native/FPS extrapolation; no unchanged rerun.

Actual lighter Rocket range capture:
../../docs/rocket-atmosphere-range-profile-2026-11-13.md.102steadyrecords,
atmo71.798ms/Direct39.673ms instrumented means; sampler drops and only1/12
finite atmosphere counter rows. nan means unknown. No causal memory/register
conclusion or ordinary FPS/image qualification. Requested100ms is NOT observed
duration: exported interval1531.88ms. Do not rerun completed capture unchanged.

Rocket Nsight startup attempts and corrected phase caps:
../../docs/rocket-atmosphere-profiler-startup-2026-11-13.md. Direct launch reached
ready+8warm but hit old480s total cap, no trace export. Do not call this a GPU
profile or ordinary FPS fix. New prep480/capture90/total570/45s-loop needs actual
execution; require exported steady phase markers, not JS/native submit inference.

Current Rocket pass-marker preparation:
../../docs/atmosphere-cost-attribution-2026-11-13.md. QA-only strict
AIR_ROCKET_PROFILE_PASSES=1 adds neutral workload ranges before downstream
observers. Default preserves device identity. CPU tests are NOT actual marker
capture/driver/whole-frame acceptance. Older live-tab wording below is historical:
the authorized local Rocket tab was subsequently returned to GROUND menu;
do not infer a GPU workload is still live from these retained profile notes.

Actual browser GPU attribution now retained in
../../docs/rocket-ordinary-profile-2026-11-13.md (oldlocald70e9c). Both actual
exports retained: V3current/paircompiling CPU1.2ms/GPU24.18ms; pairready/schema4
CPU1.1ms/GPU52.33ms, atmosphere24.31ms. Not controlledA/B/currentpublic acceptance.
tools/summarize-ordinary-rocket-profile.mjs checks capability, source/packet
readiness, actual CPU dimensions and120sample windows; no phasehomogeneity/FPS
inference. Chrome remains LIVE/profiling, pairready, settingsclosed: reuse
window132696; no parallel GPU probe. Publicnavigation consent pending.

Actual reuse diagnostic: ../../docs/aerial-volume-reuse-result-2026-11-13.md.
Instrument real resolve reasons, copy inputs after producer and reasons after
resolve; validate hashes/ROI/strides/write alpha before counting. Five RTX frames
and independent CPU replay: all demanded nodes valid; only mask-disagreement
fallback. Counts are NOT GPU cost or uninstrumented image acceptance. Preserve
canonical fallback and prior rejected cost gate; no production admission.
CPU spatial replay tools/analyze-aerial-volume-spatial.mjs groups validated same
bytes into image tiles; source8x8workgroups are not hardware subgroup mapping.
Fallback occupies128/192/14 of1287eligible horizon workgroups, not all; no cost
attribution or compaction-speedup assumption. See same result's spatial section.

Demand volume REJECTED: ../../docs/aerial-volume-demand-result-2026-11-13.md.
Owner13040terminal0/477.356s;12newHDR/displayPASS, comparable states but mixedgain/
tailFAIL. Viewhorizon~11ms now neutral, not>=5%gain. GroundSun0~34ms is NOTwhole
goal/FPS acceptance. Next real lookup reason/demand-node receipts outside cost,
plus inactive-state fence attribution; no blindarchitecture/parameter retries.

Volume cost REJECTED: ../../docs/aerial-volume-cost-result-2026-11-13.md.
Owner7296terminal0/478.409s,12newHDR/displayPASS, comparable states; viewhorizon
GPU+55%, other pairedfence tails/mixedgainFAIL. Sun0ground336->42ms is NOTallstate
acceptance. Producer viewhorizon7.14ms vsoriginalatmos1.64; do notsum medians or
infer actual reuse fraction. Next exact endpoint-demand footprint proof, not
shape/threshold tuning; no unchanged retry/default admission.

Camera-volume HDR gate PASS: ../../docs/aerial-volume-rhi-result-2026-11-13.md.
Owner23712terminal0/343.758s,12rawHDRpairs/12realpasspairs/12encodes, exactsource/
frame/assets/packet authentication. No per-pixel reuse-rate or FPS inference.
Comparison frames are NOT cost evidence; paired cost separately predeclared in
../../docs/aerial-volume-cost-protocol-2026-11-13.md. No ordinary activation.

Horizontal2x1 REJECTED: ../../docs/aerial-horizontal-result-2026-11-13.md.
1592bcb17 coherentlayout/dispatch,13tests+16RGBNagaPASS,12newHDR/displayPASS;
Sun0horizon204->159ms but originaltail/mixedgain gatesFAIL. No shape/coverage
retry/promotion. Older whole-binding texture transport alsofailed; read that
record before proposing storage-format sweeps. Frustum-volume architecture is
now has an OFF implementation and narrow HDR gate above, not performance accepted.

Actualeligibility: ../../docs/aerial-eligibility-result-2026-11-13.md.
Pre-resolve5rawsnapshots/hashverified; horizon8060valid/12087depthfail, allfail1%
relativebound, noneonly2mcap. CPU2x1potential81300pixelsvs2x2's32240, NOTGPUgain.
No sky-onlycost claim/no unchangedplane/coverage retry. Next footprint change
must update allocation/dispatch and earn freshHDR/finalimage/wholeframecost.

OFF plane-support: ../../docs/aerial-plane-support-2026-11-13.md.
Source08f61c88c/newgeometric eligibility,9emulatortests/16actualRGBNagaPASS.
ChangedWGSL requires NEWHDR+finalimage+cost gates; no default/promotion.
Primarysky isDirect-owned, never label aerialresolve timing as sky-onlycost.

Mixedquarter REJECTED: ../../docs/aerial-mixed-quarter-result-2026-11-13.md.
SameWGSL/onlyCPUcoverage0.5->0.25,12displayPASS/horizonactive, Sun0horizon204->185ms.
Producer40ms/resolve103ms includes mixed fallback, NOT proven sky-onlycost.
Othermixed gains<5%/tailsFAIL; no unchangedretry, thresholdfishing or promotion.

RGB aerial cost protocol: ../../docs/aerial-rgb-cost-protocol-2026-11-12.md.
Fixed12states/ABBAAB/8warm+32measured, pooled AND pairedGPU/fence gates, drift,
actualselection/passroles, cumulative allocation counters, raw1LSB display gate;
complete source/frame/assets bound to HDR archive. Harness/tests only so far,
Executed2026-11-13 and REJECTED: ../../docs/aerial-rgb-cost-result-2026-11-13.md.
12displayPASS; Sun0ground354.75->104.27ms, horizon217ms remains fallback.
Drift/tailsFAIL; no unchanged retry/release. Initial never-requested bank may
publish nullselection ONLY before firstactivation; actual pass roles still gated.
Ordinary observation limits: ../../docs/rocket-ordinary-transition-2026-11-12.md.

Rejected finite-angle pass attribution: docs/finite-angle-pass-attribution-2026-11-12.md.
Actual measured atmosphere3.145728->5.111808ms ground,53.08416->58.392576ms
Sun0horizon; all3AB/BApairdeltaspositive. Primary/direct/spec median deltas0
are not per-frameidentity. Optional exposurepass sparse=>nulldelta, notzero.
4testsPASS. No summedmedians/hardwarecause/warmgate attribution orGPUrerun.

Finite-angle consumer REJECTED: docs/finite-angles-rhi-result-2026-11-12.md.
RTX29344exit0/418.21s;1atmospherepipeline;144display/144rawHDR exact.
12comparablestates,5costFAIL;ground+31.25%,Sun0horizon+6.25%. CAS254f0f7b.../
17.81MB,explicitreader--finite-angles. KeepOFF/no unchangedretry/deploy.
ScalarAPI187.98ms was not fullconsumercompile/framecost; candidateAPI19.451s.
Startup beforeA/B already299s atRigidstage. Not ordinarybrowserFPS/3FPScause.

Emitter RHI result: ../../docs/local-emitter-rhi-result-2026-11-12.md.
12cohortlast HDR/RGBA exact, rawUBOexcepttick/phase4; BothONwarmmaxcostFAIL.
Firstsubmit94.622s stillslow (SpecSolar42.170s/DirectPrepare16.878s). OFF/noretry.
Prepared reflection leaves are not published untilREALframe: initialsetup failed
the old preframe readiness assertion, nowretained. No hiddenpass/gate relaxation.

Startup priority protocol: docs/startup-priority-protocol-2026-11-12.md.
Result: docs/startup-priority-result-2026-11-12.md.64realAPIintervals ordered,
12displayimages exact. >100sDirect/Specularwaits remain; no fast-start/FPSclaim.
compilation-priority-summary validates pairedIDs/order/overlap; coreatmosphere
is NOToptionalreflection. Stage-startgaps/one sequentialpair are NOTcoldcompile gain.

Paired enclosure follow-up: docs/interval-enclose-paired-2026-11-12.md.
Same-device6AB/BA pairs,12exactcaptures;5faster/one+3.57%. OFF/notFPS.
Prior8..17ms sequential difference NOTfully attributable to simplification.
No unchanged rerun; intervalcore still outside ordinary renderer graph.

OFF interval simplification: docs/interval-enclose-cost-2026-11-12.md.
Syntactic callsite counts are NOT compiler IR. Actual5x2461results unchanged,
1.57..2.16ms/31.876s preparation in sequential run, NOTpaired gain/FPS.
Proof dependency bodies pinned comment-safely; no canonical activation.

Cover-first/exact refinement QA: docs/relief-cover-refine-2026-11-12.md.
Five actual2461-row batches verify819refined/1642untouched and poison control.
Raw20timestamps include10passes+snapshot gap:8.26..17.43ms, not pairedFPS.
Eightpipeline preparation~40.3s remains unacceptable. OFF; no unchanged retry.

Optional passive clock/frame correlation: docs/frame-clock-correlation-2026-11-12.md.
AIR_ROCKET_PAIR_CLOCKS records bounded one-ownedchild/cohort with host intervals;
default drawloop unchanged. Marked diagnostics explicitly rejected for performance
qualification.21tests+realidlehostcontrol pass, NOT renderedFPS/causal evidence.
Targeted render diagnostic now retained:267018B/d1df7f87,24closedobservers,
270/960frames sampled,1860..1905MHz.11offlinechecks pass; NOT spikecausality
or qualification. Raw/coverage contract is in the same document.

Local HTTPS recovery: docs/localhost-https-recovery-2026-11-12.md. ExistingChrome
showed localhost refusal whileLAN worked; temporaryTLS-transparentloopbackrelay
restored trusted200/exactbytes withoutserverrestart/tabchanges. Not FPS evidence.
Do not duplicate normal launcher's AIR_LOCALHOST_ALIAS listeners with the relay.

Bounded cooperative also speed-rejected/OFF: canonical31.523ms versus65.733ms,
byte-exact HDR and174572queries. Raw evidence/offline test:
docs/atmosphere-bounded-cooperative-result-2026-11-12.md. No unchanged rerun.

Adverse actual atmosphere costs: docs/atmosphere-stage-timing-2026-11-12.md.
640tilecandidate438ms vs32.6canonical;32tiles60.3ms vs31.7. Both HDRexact but
BOTH speed-rejected/OFF. Raw4timestamps+selectedrecord/HDRhash checks tracked.
Singleorderobservations, not browserFPS/P95. Do not repeat unchanged schedules.

QA wholeatmosphere timing helper: docs/atmosphere-stage-timing-2026-11-12.md.
Timestamp actualcanonical pass+wholecandidate tileencode; not unrelatedframe
medians. Same encoderwrapper identity; outertiming scope must surround comparison
scope. Boundaries cannot pop inner scopes on failure.7mocktests only until rawGPU
capture completes. Intervalexcludesarmuploads/CPU; noFPS/P95claim from onepair.

Post tile split OFF: docs/post-tile-stages-gpu-2026-11-12.md. RTX24outputs
byte-exact over6rectangles incl255pxstereoedge;59freed/noerrors. Raw evidence and
offline output test tracked. Mixed compile times NOT net startup/FPS acceptance.

Work provenance: ../../docs/relief-work-provenance-2026-11-12.md. Capture old
positive work AND identity mismatch, not just finalUNKNOWN counters. Stale mode
omits field dispatches: actual FIELD evaluations0 despite captured old report273
reservation-accounting bug. Keep raw capture immutable; do not claim first-root
proof from negative scalar control or per-word GPU coverage from epoch mismatch.

Parallel queue evidence: ../../docs/relief-parallel-queue-2026-11-12.md. Compare
per-ray query/leaf counts, not atomic queue order. Capacity survival is nondeterministic
and must remain UNKNOWN on dropped work. Preserve failedCAS capture separately.
Typed metadata source/ABI verified on D3D12 only; late3timings not robustP95 or
fullframeFPS. Knownintersection/stalework and consumer/image gates remain OPEN.

Splitfield: ../../docs/relief-split-2026-11-12.md.15620terminal0/18.933s,
5batches×2461exactbounds/states/11released,archivebc48fb1f/114938B,19tests.
Actual10timestampwords/batch: checkinter-stage ANDcross-batchordering; ns/1e6
isGPUms,totalincludespassgaps/excludescopies.4steady11.469..12.845msNOTFPS/P95/
sustainedclockproof. Missingcameranegative mustclearALLchannels/state,notonlypolicy.

Wholefield: ../../docs/relief-field-gpu-2026-11-12.md.26672terminal0/64.817s,
821opaque/1094poly/546UNKNOWN,9575fieldsenclosed/all12305recordsexact/6released.
Archive46b87268;COMPILEFAIL50.064s. Changedbounds-only6796terminal0/61.231s,
2461boundsexact/6released/48.333sAPIwall/archive34d6c930. NotGPUframe/coldstartup
orcache-independentAB; variantadaptermetadataunretained(futuredriverfixed).
18tests; finalmutedtermwitnessesOFFLINE,notGPUcounterfactual. No runtimepromotion.

GPUparent: ../../docs/parent-grid-gpu-2026-11-12.md.18692terminal0/8.249s,
1883coordinate+heightbounds/9415samplesenclosed,579UNKNOWN. All12310scalar
coordinate recordsexact; NOindependenthistoricalheightrecordforfullcohort.
10released/noerrors/APIprepare5.996sNOTFPS. Archive3375f25d/584959B,15tests.
Finecrossings/weightsCPUcontrolsonly; noallbranch/ray/fullRHI/runtimeacceptance.

GPUradial: ../../docs/radial-gpu-bounds-2026-11-12.md.26952terminal0/4.152s,
2461bounds/1zero-normalUNKNOWN/12305enclosed incl5negative;12released/noerrors.
APIprepare2.886sNOTFPS,archiveeca7c185/243326B;15focusedtests. Scalarfinite
recordsexacttoindependentoldcapture,invalidNaNidentitynotclaimed. Preparedmask
modulehas4CPU/sourcechecksONLY,notGPUqualification orcomposedfieldacceptance.

GPU sampler: ../../docs/point-grid-gpu-2026-11-12.md.29272terminal0/8.351s,
3279GPUbounds/1unknown/16395enclosed;16400scalarrecords exact/5released/noerrors.
APIprepare6.183sNOTFPS; archive749e9850/713084B. Transition5/crossing5/outside6006
retained. NonegativeheightGPUboundcohort orhierarchyfallbackrate measuredhere;
no wholefield/ray/RHI/runtimeacceptance. Intermediate-domainreject is essential.

GPUcoordinates: ../../docs/point-gpu-bounds-2026-11-12.md.29564terminal0/5.681s,
2185GPUboundcontexts/1behindUNKNOWN/10925enclosed,10930scalarrecordsexact;
3released/noerrors,APIprepare4.084sNOTFPS. Archivee6d27cde/215420B. CoreCPU
reasoning/sourcechecks NOTGPUproof; actualboundscomputedseparatelyonsamedevice.
Samples doNOTcertifycontinuousinterior/compilerfamily/wholefield/ray/runtime.

GPU extrema: ../../docs/height-envelope-query-2026-11-12.md.20580terminal0/.802s,
1036queries/4released/noerrors,109msprepare(notFPS),archive6414e89/53342B.
559complete/477globalfallback includes14invalid;41budget4096exhaustions retained.
Verifyfallback againstindependentCPUsourceextrema,notonlypacketglobalmetadata;
matchingnarrowedmetadata negativecontrol rejects. No roundedfield/ray/RHIproof.

Finite point angles: ../../docs/point-zero-angle-2026-11-12.md.
27604terminal0/1.490s,12305fields exactvsindependenthistoricaloriginal andnew
candidate,43anglecontrols/10released/noerrors. Archivec65fe913/694798B retains
failed13488checker too.28focusedtests include originaldefaultreplays/corruption.
273clearCPUcovers are changedgraph, NOT continuousGPUtraversal/FPS/visualproof.

Visibilityloop fullRHI: ../../docs/local-visibility-loop-rhi-2026-11-12.md.
17580terminal0/29.912s,48display/48finiteHDR exact,94800tri/twoposes/all4methods,
168released/noerrors. StrictcostFAIL0pose1,2pose0/1,2.5pose0. Medianspass but
steady/inclusiveP95/warmmaxfail; OFF/no unchangedretry/relaxation/deploy.
Archived088f615(13794678B) includes setup5068missingexperimentalIIFE, notGPUhang.
Actual selectedsource has no methodbank; genericmode explicitly marksnotapplicable.
HDRreadback output group1:5 aftersubmit; not allintermediates/temporalphases.
Inclusive conservativeP95index114/120 retained; nearest-rank113 doesn'trescue
failures. Savedpasspeaks are not local-substage causalproof or browserFPS.

Visibilityloop actualtwofamilies: ../../docs/local-visibility-loop-2026-11-12.md.
23964/10740 terminal0,18exactseedcases/family inclF32methodboundaries;
Directpipeline95.398->37.689s,Specular102.868->36.857s. CASa28eaa0c/84752fb4.
Reader verifiesfamily/source/seed/Gbuffer/scene/uniforms/noncolorwords/positive
shadowwitnesses/26or28recordedcleanupcount; matching no-op rejects.15testsPASS.
Shader sourcegrown757B; single serial/order/cache-sensitive APIwalls, NOTcold
startup or FPS. Characterfixture disabled/fallback, terraininactive; CPU32mask
mockcontrols are not actualBVH/GPUproof. NEXT realfullRHI allmethods/poses and
strict inclusivecost/imagegates. CandidateOFF/no default/deploy.

Point-pair fullRHI: ../../docs/point-pair-full-rhi-2026-11-11.md.28308 terminal0,
820.757s,9shared-layout pipelines;144RGBA+144HDR exact,12steady median/P95
gains inclSun0horizon89.457->41.353ms. OverallFAIL:Sun10ground canonical
spread6.63%,Sun0sky spreads13.03/7.59%,Sun0ground warmmax+11.36% atcohort1
frame4 (Specular/output, notfirstuse). No causal noise/compilation claim; OFF,
no unchangedretry/relaxedgates/deploy. Archive46843cac includes all547artifacts;
reader validates CAS/state/cost and rejects nonzero.15focusedtests. ActualHDR
is postrigidoverlay, notisolatedatmosphere;firstreplayimage only, no allphase
or percohortUBOreadback proof. Next offline cohort/pass attribution.

Same-RHI control: ../../docs/local-shadow-one-rhi-2026-11-11.md.10956 oneactual
RHI/resource set,48RGBAexact/117released; method3pose1P95+9.375%,hard0pose0
+13.51% stillFAIL. OFF/no unchanged retry. Resource difference alone is not
the cause; no more benchmark-text changes seekingpass. Archive6f720038. QA
helper snapshot omitted inrun (compiledWGSL/mapping captured); future capture
fixed without relabeling old evidence. Character BVH any-hit already exists.

Pipeline-level local attribution: ../../docs/local-shadow-nsight-2026-11-11.md.
22700/10356 captured648records/24children per stage/role. Actual object->shaderSHA
mapping proves unchanged prepare/expand/solar/compose objects, local differs.
SAME expand pipeline has scoreboard6.515/7.243, so distinct RHI buffers/cache/
context remain confounds. Do not blame changed source or waive failed gates.
Next same-RHI SAMEphysicalresource A/B, all original states/samples/5%gates;
no unchanged hardware capture. Archiveb7424e96, localtracee8b509e9. UI target
unavailable after bounded supported recovery; no guessed handles/browser action.

Local fullRHI hardware: ../../docs/local-shadow-nsight-2026-11-11.md. Actual
8268/2404 capture108events/regimes,6Specularranges/role/method2pose1. L1/TEX
scoreboard5.73749/6.06985 sampledwarps/cycle, NOT%/time/occupancy. Similar
instrumented1.418ms means do NOT waive uninstrumentedP95 failures. Register/
source-PC causality still missing; next inspect retained pipelines, no unchanged
capture. Archivec0868bb0/local45.27MBtrace8b4d3cca. Nsight terminates target:
no finalRHI cleanup/frameacceptance. Shared6GiBjob extraction preserves exactC#;
clocks/counters/security unchanged. Do not reopen browser tabs for profiling.

Dead local-source cleanup02eb36aaa: ../../docs/local-shadow-live-code-2026-11-11.md.
20Naga/24focused testsPASS;680dead source bytes removed, not a claimed GPUgain.
Actual25536 all48RGBAexact/183released but method2pose1P95+7.14% and2.5pose0
+8.62% FAIL. OFF/no unchanged retry; failure moved states, no causal fix proved.
Archive3c9db319 retains raw RHI+20Naga modules/logs. Next execution attribution,
not another text-only change or relaxed/pooled cost thresholds.

All-method local specialization14056:48RGBAexact/183released, all mediansPASS
but hard0pose0P95+13.51% and method2pose1+7.14% FAIL. Keep candidate OFF, no
unchanged retry. Hard SpecularP95 grows while unchanged Trace/Direct/Output do
not; investigate that variant, not blanket "noise" waiver. Archive94610a64 and
explicit failed-cost test. ../../docs/local-shadow-full-rhi-2026-11-11.md.

Initial combined method3 fullRHI: ../../docs/local-shadow-full-rhi-2026-11-11.md.
Owner29324 dry Lab,12RGBA byte-exact,94800tri/two poses; positive actor/shadow
witnesses, ABBAAB84measured/role/pose medianANDP95<=1.05 PASS,147released. Not
wholeFPS/startup/wet/Earth/Rocket/native or GPU setting-transition acceptance.
Do not repeat this completed Lab gate unchanged. Archive35f8ef10; corruption
and synthetic cost-regression controls keep image and cost acceptance separate.

Direct method probe: ../../docs/local-shadow-method-2026-11-11.md. Owner29068
fresh same-device canonical96.899s/analytic6.044s; eight complete16B outputs
byte-exact, fixed G-buffer/496B uniforms, positive sphere shadows and untouched
solarVisibility/miss/ring records.26owned resources per execution; count UBO
once, not twice. Baseline saved before candidate compilation. Archive70a897d9
and independent negative-control verifier, not whole-frame/native/wet/FPS proof.

Archived-reference method probe: ../../docs/local-shadow-method-2026-11-11.md.
Owner13276 actual one-pipeline6.013s plus8exact64record outputs; prior canonical
reference owner16016, NOT newly submitted or a matched cost baseline. Authenticate
source/layout/seed/geometry/ALLuniform bytes; reject method/packet changes. Scope
dry analytic only; do not infer wholeFPS/native/wet or rerun completed proof.

Exact-zero camera qualification: `../../docs/sky-camera-zero-protocol-2026-11-11.md`.
Inclusive owner26008 retained all transition frames and phase-matched first HDR
replays; images exact but warm maxima/P95/comparability failed. Candidate OFF.
Do not rerun or waive failures based on sky-only speedup. Stage boundaries show
startup gaps, not isolated compiler attribution; measure pipeline start/end.

iOS pacing/Release diagnostics: `../../docs/ios-frame-pacing-2026-11-11.md`.
UIKit event-loop FPS was not frame FPS. Update once per redraw and never pass
expired deadlines to the iOS timer. Actual Air timestamp arrays allzero mean
GPU timing unavailable. Lower CPU encoding cost is not whole-frame acceptance;
foreground/lock/thermal drift must remain explicit. Quality unchanged.
Controlled Air fixed-view exclusions now witness21FPS normal/31no-reflection/
25no-character/43neither/21normal-return (redraw HUD, not external display FPS).
Actor prep~12ms and14.5MB/frame full upload are concrete CPU work; whole actor
exclusion also removes GPU shadows/raster. Do not label it isolated skinning.
All effects/control restored afterward; diagnosis is not an optimization win.

Solar repro and rejection: ../../docs/rocket-horizon-sun-cost-2026-11-11.md.
26892canonical330ms/21748candidate377ms; same physical frame/fullfield bytes,
12finalimages compared,4horizon mismatches. Both complete9state reports retain
16measured after4warm; noon controls28after12. Fixed initial EEXIST progress
writer via unique state files; failed19668/28888 source-policy owners remain
failed. Nine focused raw-archive/input testsPASS; no ordinaryFPSfix/promotion.

Near-ground receipt: ../../docs/rocket-near-ground-2026-11-11.md.
Owner5976 actual v4/terrain-relative1.7m camera,18focused tests,28measured/view;
6.226/11.010/14.549ms do NOT qualify browser3FPS. Preserve cold-start trust
failure separately; NODE_USE_SYSTEM_CA=1 uses existing trust, not TLS bypass.
Older residency acceptance rejects new camera marker; no unchanged GPU retry.

FullRHI labgate: ../../docs/lab-character-specular-rhi-2026-11-11.md.
Recordcompleteframe/cohortcost separatelyfromimage/correctness acceptance.
212resourcesdestroyed/48exactimages doesnotwaive all8medianFAIL5%. Reusedtile
scratch afterlasttile isNOT a fullframequerywitness: separateuntimed256x160
single-tile frame proves671positiveflags; neverfeedthatviewintoperformance.
Eightinitialfull-suite failures were incompleteGPUTexture mocks, notwaivedtests.

Characterquery receipt: ../../docs/specular-character-shadow-2026-11-11.md.
23rawbuffer comparisons usefull94800tri/2poses. Independently recompute positive
flags, untouched0x7fc00000 lanes, deadfields and consumedcontrol/animationchanges;
regenerateFBXpackets andverifyplottedpixels. NarrowLocalcorrectness, notfullRHI/
performance/browser. Source snapshots afterrun != independentinrun provenance.

Portable scene binding contract: ../../docs/rocket-specular-portable-flags-2026-11-11.md.
Actualportable-v7 explicitly records device8/adapter16 and frozen exclusions[17],
60independentcanonicalframes/ABBAAB84samples, all10medianANDP95<=1.05,196resources
destroyed/0live. No-regression gate, not speedup/browser3FPS/character acceptance.
Retain failedv6, reject relabeling its ABI and never rerun unchanged to seekpass.

External flags: ../../docs/rocket-specular-external-flags-2026-11-11.md.
Source/Naga/cache tests passed while actual device rejected9storage buffers
against enabled8. Failed external-v6-layout-rejected capture retains GPUerrors
and124/124destroyed resources; no candidate cohort/performance result exists.
Never turn mock capability or adapter-supported16 into enabled-device proof.
Host now rejects insufficient limits before mutation; no unchanged GPU retry.

Latest batchcapture: ../../docs/rocket-specular-shadow-batch-2026-11-11.md.
Retained-v5 layout576B vsold448B is explicitlytagged,60canonicalRGBAexact,
84samples/role/state. Allmedianspass5%, state9P95+9.21% fails. UnchangedPrimary/
Direct have tails too; do NOT waivefullframegate as noise. Case-specificABI
and rawfield/source/lifetime assertions preventoldrecords qualifyingnewgraph.

Retainedpair: ../../docs/rocket-specular-retained-pair-2026-11-11.md.
ActualoneDevice/twoQAowners ABBAAB84samples/state/variant,60RGBAexact, buthard8
9.82%/hard4 8.30% GPUmedian stillFAIL5%. RealABI124words, not128testoveralloc.
Twoofficialexclusivefactories sharecache onlyinQA;195resourcesdestroyed/0live.
No unchangedretry/promotion; nextreduceeligiblequerywork. Device exclusivity
inproduction remainsunchanged. RawCPUbits != GPUreadback/browserFPS.

Earlier sequential history: ../../docs/rocket-specular-shadow-query-2026-11-11.md.
V1/V2/V3 rawsources/packets retain exactframes and failedcostgates; laterretained
pair above supersedes the old pending-pair action. Smallcompilerclosures alone
never qualifyFPS. Nocharacter-present GPU or ordinarybrowser proof yet.

Actual source migration: ../../docs/rocket-source-migration-2026-11-11.md.
OrdinaryRHI prepareGlobalRelief v3->v4 nowqualifies8089interimframes +commit,
not initialpair. Oldsource remainsactive, final3viewRGBAexact vsinitialpair;
283.928spreparation/10.42msmedianGPU does NOT reproduce333msbrowserframe.
Separate verifier rejects static/mismatched readiness/fields/timings. Actorbinary
uses5word authenticatedprefixpatch, verify originalSHA afterreconstruction.
No unchangedretry/deploy; next narrowly qualify pair-capable Rocketbootstrap,
not unmeasured global source-policy activation or wholeFPS declaration.

Authored UI subset: ../../docs/rocket-ui-lighting-profile-2026-11-11.md.
Real HTML/registry parser supplies analytic3/Smart/meterrequest, not full browser
parity. Old ordinary-control verifier rejects this tagged workload; separate
admission checks actual source hashes/readiness/timings. GPU5.767/11.403/2.884ms
still fails to reproduce333ms browserframe. No unchanged retry/deploy. Preserve
missing browser host/streaming/viewport/exposurefeedback limits explicitly.

Explicit local report: ../../docs/scene-diagnostics-export-2026-11-11.md.
Settings/System/Backend download is click-only, no network/profiling startup.
Unsigned CPU view words preserve exact staging bits, NOT GPU completion or
multi-view history. Keep UI controls separate from effective uniforms; null
profiling is unknown, not zero cost. Frozen shadow0/exposure-off Rocket probes
do not represent UI shadow3/auto-exposure defaults. Browser3FPS remains OPEN.

Poison/paired evidence: ../../docs/rocket-query-write-ownership-2026-11-11.md.
Fill actual scratch atcreation with0x7fc00000 only in isolatedQA; retain descriptor
and distinguish output conformance from numeric/no-load proof. Schema2 requires
all6view/light states, actualposes/source readiness, ABBAAB84samples/state/variant,
same-device logs and all-state5% gate. Sky need not change withheadlamp; require
aggregate realwitness, not fabricated pixels. Old schema1 verification unchanged.

Actual dual-point Rocket: ../../docs/rocket-camera-residency-2026-11-11.md.
Separate ordinary-v4 and query-candidate verifiers; full point sample hashes,
64word input, actual bank/core readiness and lossless readbacks qualify workload.
Initial currentpair+unrequested/null is recorded as initial-bank, not migration.
Ground candidate median1.0506329114 FAILS5%: do not round it away. Pipeline
operation142s->39ms does not erase FPS gate or prove isolated cold-cache gain.

Browser workload context: ../../docs/browser-frame-world-context-2026-11-11.md.
framePerf=1 samples actual host dimensions/solver/RHIcohort +5bounded synchronous
world CPU subsets. Read existing owner via EngineFramePerf.snapshotActive(); do
NOT create a new session to inspect one. Host context is not raw GPU-packet proof,
async IO/worker CPU is excluded, and subsets must not be summed with totals.

Tail diagnostics: ../../docs/relief-primary-tail-diagnostics-2026-11-11.md.
Split3phases use6rawu64 timestamps, subtract beforeNumber,12warm excluded from40.
Ordinary perfverifiers explicitlyreject splitdiagnostic. Actualimages/WGSLexact,
advance2.228ms dominatesfinish.066. Synthetic orderedqueues != capturedRHIorder;
31vs2control is not permission to truncate. Browser packet/cohort/dimensions remain
unknown: ../../docs/rocket-browser-attribution-gaps-2026-11-11.md.

Full-RHI tail acceptance: ../../docs/relief-primary-tail-rhi-2026-11-11.md.
Validate completed reference AND repeated candidate RGBA, nonblack distinctviews,
real nonemptyqueue, readiness/errors and original timings/resources. Current
3view fidelityPASS but costslower; independent verifier never claims perf/browser
qualification. One-timeprepare identicalWGSL/images, horizon unchanged. Do not
rerun unchanged or use per-primary timer (excludes tail) as totalframe cost.

Arithmetic boundary control: ../../docs/relief-root-seed-context-2026-11-11.md.
Root-only scalar excludes diagnostic-counter cause; inline split excludes storage
as necessary cause. Monolithic seed restores original successful bits and final
originalfield scalar reference; do not generalize to all terrain/parent firstzero.
Real retry witnesses at45/46 and pending-epoch controls are raw-recomputed.
15testsPASS; primary-tail RHI/fullframe/browser3FPS gates remainOPEN.

Root continuation QA: ../../docs/relief-root-continuation-2026-11-11.md.
Authenticated raw state/residual checks include t==0, require hit witnesses and
reject unwritten outputs. ResidualPASS does not erase failed distance/image gate.
Keep old uncomputed parent-reference count separate from actual equality; future
harness checks both variants.11testsPASS inclNaga; browser3FPS stillOPEN.

Primary counter/reference evidence: ../../docs/rocket-primary-budget-2026-11-11.md.
UV.zw diagnostic counts preserve actual images but change shader cost; normal
RHI/view performance verifiers reject them. Fixed ABBAAB primary candidate gains
15%horizon, fails image parity. Extended scalar QA control finds old truncated
hits but4candidate misses remain: preserve failure, not a new tolerance patch.
QA32768steps is not a production budget or analytic first-zero reference.

Direction attribution: ../../docs/rocket-view-and-imagery-cost-2026-11-11.md.
Retain actual local-up camera bases and fixed projection/position in view sweeps.
Three sequential frozen directions diagnose workload, not user/browser FPS or
terrain-only attribution. Pure CPU photo publications exclude bitmap/GPU work;
aggregate active work and perbatch blocking are different measurements.

Local-query promotion gates: ../../docs/rocket-local-query-candidate-2026-11-11.md.
Keep image fidelity separate from performance. 50stage candidate is bit-exact
but61% slower. Expanded10state GPU now qualifies a682/4352 line-depth correction
for modes2/2.5/2.75/headlamp-off, with exact canonical images. Same-device ABBAAB
40frames/state,12warm,84measured/variant/state: a682 fails lit P95;4352 fails idle
P95 by10.5%. Neither promoted. Pure paired verifier and authenticated source/raw
capture tests retain failure;18tests pass. Deduplicate repeated owner asset loads
by exact content identity, not path. Do not rerun unchanged to seek a better tail.

Full Rocket RHI evidence: ../../docs/rocket-full-rhi-profile-2026-11-11.md.
Actual selected production RHI + rigid/output/post/blit runs through a tools-only
VM host, not a core reconstruction. Retained final capture: 28 measured frames,
6.5536ms median at512x320, image/omission witnesses and no GPU/texture errors.
Not browser FPS or user settings. Verify stderr/texture fallback and readiness,
not just owner exit0: an earlier zero-exit run lost its day texture. Independent
verifier excludes two later image controls from steady-state summaries.
Compile bottlenecks are DirectLighting42.751s, SpecularLighting45.033s and
SpecularSolar24.260s on this run; no unchanged small-target retry.

Idle Rocket attribution: ../../docs/rocket-idle-attribution-2026-11-11.md.
RealWASM/JoltCPU~0.12ms is not browser-frame proof. Newpadcore capture FAILED
reflectionoffwitness; partial128rawticks~5.87ms retained, NOT acceptedFPS/image.
Do not weaken control or rerun unchanged core. Next include actual rigid/late
atmosphere/optics/post and CPUworld/residency. Capture progress before assertions.

Use for graphics evidence collection, not permission to change the user's
graphics preferences, replace their scene, or launch expensive repeated jobs.
Paths and commands below are relative to the repository root.

## Baseline And Invariants

- Record revision/dirty state and main-tree versus isolated candidate provenance.
  Record scene, spawn, camera, time, adapter/backend, viewport/render scale,
  active render graph, solver, shadows, DOF, temporal and frame-generation settings.
- Reuse the intended existing application tab; identify its URL if ambiguous.
  If approved browser tooling is unavailable, state the blocked runtime gates.
- Preserve failed runs, raw inputs/outputs, source hashes and negative controls.
  Authenticate exact historical source reversals; never repin old GPU evidence
  to imply new execution. Reject disabled, all-black or invalid-pipeline matches.
- Poison outputs, require nonvacuous positive and omission witnesses, and inspect
  validation scopes, uncaptured errors and cleanup errors before acceptance.
- Separate source, build, pipeline, numeric, visual and performance evidence.
  Windows checks do not qualify Metal/macOS; controlled fixtures do not qualify
  ordinary gameplay, full-scene fidelity, startup, or whole-game FPS.
- Use [feature-map](../feature-map.md) for implementation/evidence routing and
  [physics](../air-physics/SKILL.md) for real solver gates.

## Validation Levels

Canonical v4 upper-grid comparison:
../../docs/solar-upper-canonical-2026-11-13.md.100clear->canonicalMISS plus25
positive actual-relief controls; disablingfield175MISS. Initial150allMISS was
insufficient alone.175positions/350records do NOT prove continuoussource/ray
coverage or frameperformance. Require positive references, source/frame identity.

Retained-v4 upper-grid numeric query:
../../docs/solar-upper-real-query-2026-11-13.md.150CPUmodel positions matchGPU,
600bad-inputUNKNOWN; exactpacket/rawoutput replay. This is NOT canonicalterrain
ray agreement or sourcecoverage. Next actualuniform/v4root comparison, not a
repeated synthetic/box-only test or renderer activation from this result.

Observed-size solar replay evidence: ../../docs/solar-history-observed-view-2026-11-13.md.
788x559 stationary dry fullRHI59.310->29.688ms is not ordinarybrowserFPS.
F32 pose rebasing has10.46cm residual; authoredgeometry/streaming differ.
Oddwidth HDR readbacks require256-byte row alignment and display row depadding.
Preserve executed source snapshots; postrun coordinate audits are separate.
Offline `tools/helpers/solar-history-cost-attribution.mjs` rejects truncated,
missing or nonfinite pass samples and non-ABBAAB cohorts. Do not sum independent
pass quantiles or equate stationary history gains with moving-camera speed.
Solar cost ablations are tools-only, deliberately incorrect lighting:
../../docs/solar-attribution-ablation-2026-11-13.md. Naga/source tests do not
establish GPU cost. Retain canonical view integration, independent outputs and
balanced same-resource timings; ablation differences are not additive costs.
Completed observed788x559 diagnostic C/V/U atmosphere30.015488/.262144/.065536ms;
C/VHDRidentical in thisview only, Udiffers.3reporttests check all124words except
time/tick,144rawGPUrows and fieldSHAreference. No general visibility-elision proof.
Headercachetrial completed: ../../docs/relief-header-invocation-cache-2026-11-13.md.
Static+4cameraHDRexact but59.703->59.113ms(~.99%) fails5%usefulspeedgate;
remainOFF, don't rerun unchanged. RawHDR/timing/source archive replay retained.

Choose checks affected by the change; these are evidence levels, not permission
to run every command regardless of the task's budget or explicit restrictions.

1. Assembly: `node native/tools/validate-pro-passes.mjs` checks assembly and
   unresolved function names with regex, not WGSL compilation.
2. Build: `npm run build` checks JavaScript/assets/build inputs, not pipelines.
3. Shader validation: for native/shared WGSL,
   `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`
   validates active generated WGSL through Naga, not GPU execution.
4. Backend execution: create and execute affected actual-backend pipelines;
   check diagnostics, scopes, device loss and the loaded asset revision.
5. Visual acceptance: reproduce the original view, compare images/motion, then
   cover relevant lab/orbit/Earth, active graph modes, free/third-person, character,
   light/glass, camera motion, resize and transition cases.
6. Performance: match settings and warmed workloads; separate CPU update/submit,
   actual scene renders, GPU pass times and presentation. Report median/tail,
   duration, raw timestamps and contention/drift, not the HUD's best FPS.
   Disable frame generation/automatic resolution for baseline comparisons, then
   measure enabled behavior separately. Include allocations/uploads.

Coordinate/depth changes also require `npm test` and the production-WGSL GPU
page `/tests/planet-precision.html` when authorized; see
[world precision](../../docs/world-precision.md). Offline dependency failure is
an environment limitation. Assembly/build success is never runtime acceptance.

## Current Secondary-Origin And Point-Frame Caveats

Read [secondary-origin point frame](../../docs/secondary-origin-point-frame-2026-11-10.md)
before changing deferred frame evidence: distinct variants need OWN image
readbacks until map; timestamps were already distinct. Older stats queued finals
alias and are not independent image witnesses. Use bounded GPU-buffer hash/offset
errors, never structural multi-MiB diffs. Binding4=litbase, 5=finalatmoHDR,
9=reflectedHDR; do not freeze binding5 in a semantic fix.

Read [actual point cost](../../docs/actual-point-cost-2026-11-10.md) for real
detailed input: explicit HTTPS point port must return a real field; preserve
v3/fusion and 4m mesh coherence. Frozen512x320 core17.760ms is NOT gameFPS or
paired with older v1 fallback. Exact729field queries do NOT establish full-root,
frame or cost parity. AIR_POINT_LOCAL_STATS requests a matched full-frame
candidate test, not a default.

For larger/tiled measurements read
[ordinary regional cost](../../docs/ordinary-regional-frame-cost-2026-11-10.md)
and [regional cost](../../docs/regional-frame-cost-2026-11-10.md): recycled
scratch is last-tile, not full-view evidence; sum matching per-tile leaves before
frame medians. Per-frame maps/disk writes disturb load. Retain raw samples,
warmup/drift and profiler-overhead evidence; queued frozen cost is not game FPS.

## Historical Evidence Routing

The [implementation ledger through 2026-11-10](implementation-ledger-through-20261110.md)
preserves the ENTIRE former entrypoint verbatim (LF-normalized), including its
frontmatter, out-of-order chronology, old guidance and evidence claims.
Do not load it wholesale by default. Search the relevant topic/date/doc basename
and follow that record's source reference. Its dates, failures, pending states
and limitations are historical, not automatically current instructions or proof.
Recheck current code and later evidence; do not rerun unchanged rejected/accepted
GPU or deployment jobs simply because an older paragraph requests a next step.

## Completion Record

Report reproduced cause/change, revision, tested scenes/modes, console status,
image evidence and matched before/after timings with limitations. Label results
source-, build-, or runtime-verified and leave unmet acceptance gates explicit.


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


No-Sun Solar source probe REJECTED (2026-11-14):
../../docs/android-mobile-input-and-frame-cost-2026-11-14.md. Removing only solar
if-block passed CPU proof but Metal65x45 sky miss differed one pixel/9.536743e-7;
no tolerance relaxation, no Adreno/performance result. Runtime candidate removed.
Solar is required for secondary sky even SunOFF. Actual production regression
requires positive omission pixels (observed5) and exact final/intermediate recovery;
full259x131 actor/partial/OFFON fixture is separate. Compiler cause unproven.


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
