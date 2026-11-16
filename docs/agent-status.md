# Current Agent Handoff

## Goal And Priority
Goal ACTIVE/incomplete; preserve ALL gates in docs/platform-parity-goal.md.
Priority ordinary Earth/Rocket FPS, multi-minute NVIDIA startup and shared
browser/native source. No end-to-end fix claimed. Older detailed handoff is
retained at f5bb054f5:docs/agent-status.md (older at1dc6e6fc3); load only for a gap.

## Latest Evidence
- ACTUAL conforming GPU depth PASS (do NOT rerun): docs/conforming-relief-gpu-2026-11-16.md.
  child26936 exit0/953.86ms PROCESS, D3D12driver32.0.16.2114.4225coverage,
  depthmax.000120496m<2mm,queryoracle.0000611175m,max57nodes,3canaries,
  shifted1m control min.99998474m. PairedRHI/ray-plane near former pair4/8seam.
  No fullframe/FPS/currentview/canonicalfield acceptance.17file rawarchive tracked:
  docs/evidence/conforming-relief-raster-20261116.zip SHAadef4fc0687b6bdd045723c6f340d6fe9e2076be5bdffd197d77f935fc3daca3.
- Savedactual restore PASS: docs/evidence/restored-conforming-terrain-20261116.json.
  source/solve/preparation/census0; fieldhash2bcaece02da9e830d217302f28b4004d1d3edb8e475f955702ae6902032de7b2,
  fullstream445db2d496671accef69a532b551aa388bb9f7ca4041b78abc346579ecda14df.
- ONErepair+census PASS: docs/conforming-terrain-centroid-repair-2026-11-16.md.
  face1492/2solvequeries/+1vertex/+2faces=>4666,all13+3stencilspass.
  64317prep+74624failed+2solve+74656new=213599<=250000. Originaledges/verts unchanged.
  NO MORE solve/census/preparation. Complete savedreceipt includes newpoint/hash;
  next zeroqueryrestore then actual GPU/RHI. No continuous/root/physics/FPS claim.
- Changedmesh census: docs/conforming-terrain-field-validation-2026-11-16.md.
  ONErun74624newqueries/138941generationtotal.1trainingfail(face1492,tile7/tri137,
  sample5,.945250289m>.8threshold/final1m),0holdoutfails. No waivedmargin.
  Next bounded interior centroid sourceprojection preservesboundaryedges;
  debit failedcensus before further validation. No unchangedcensus retry.
- Capture-only conformity completed: docs/conforming-terrain-boundary-2026-11-16.md.
  Actual4664tris/2397verts,286cross-tile pairededges,0newsourcequeries/preparation.
  ALLoldsourcevalidations invalidated. No GPU/root/physics/FPS/runtime admission.
  Next recompute viewlimits + original13training/3holdout source samples.
- ACTUAL seam+persistence run: docs/pooled-terrain-seams-2026-11-16.md.
  docs/evidence/pooled-terrain-seams-20261116 has binary247872B+manifest+report.
  DECODE futuregeometry, no unchanged reprepare.24neighbors/9corners,12mismatches,
  maxgap.744467009m pair4/8; corners≤3.62e-12m.0additionalfieldqueries, no admission.
  Next conforming boundary refinement with affected error receipts invalidated.
- Pooled preparation ONErunSUCCESS16/16: docs/pooled-terrain-preparation-2026-11-16.md.
  64317calls/4546tris/13638holdouts/50rounds, same250000calls/32768reservations.
  Tile9=27499calls/1861tris/7rounds. Initial metadata-only run is superseded by
  saved actual meshes above; do not reprepare. No runtime/FPS admission.
- Actual bounded Chrome burst COMPLETED once: docs/fenced-browser-burst-result-2026-11-16.md.
  240submitted, LAST120aggregate receipt only; fullGPU39.3216ms/P9539.452672.
  Specular16.515ms (>40%), atmosphere8.323, primary6.160, Direct4.194, Glass2.621.
  CPU23.9ms, character9.8/BVH7.05 overlapping subsets. Render788x559/mono/full
  precision Earth, actor and requested reflections ready. Not raw-frame replay,
  paired speedup, clocks, ordinaryFPS or native acceptance. Do not repeat it.

## Current Implementation
- Progressive/emitter core publication: docs/progressive-emitter-publication-2026-11-16.md.
  Opt-in only; immutable preview and atomic real-frame core+complete OFFfallback.
  Pending ON withholds light/lens, stereo/generated snapshot stable, abort drains.
- Browser boot cycle fixed: docs/progressive-emitter-browser-2026-11-16.md.
  Explicit loopback precision flags only. Never await core-dependent reflection
  warmup before first preview. Actual core transition verified, no speed claim.
- Existing16B sky producer combined: docs/progressive-emitter-sky-view-2026-11-16.md
  and progressive-emitter-sky-browser-2026-11-16.md. Actual producer/Direct run,
  optional reflections subsequently reached ready. No new shader/default flag.
- Actual renderer API export: docs/browser-preparation-api-2026-11-16.md.
 17module infos completed/1pipeline pending at capture, glassPrepare97.2075s API
  versus validation<100ms;0evictions/peakbuild1. Not isolated compiler CPU time.
- QA burst scheduler: docs/fenced-browser-gpu-burst-2026-11-16.md.
  Successful fence -> dedup microtask, non-submitted retrytimer/completionRAF.
  Pending-fence guard prevents externalRAF fork; source now gates readiness.
  Loaded test page predates readiness guards, but actual run awaited full readiness.

## Closed Candidates And Known Limits
- CPU shadow exact-cache moving regression+34%, no app import:
  docs/exact-shadow-refit-cache-rejection-2026-11-16.md. Do not repeat/promote.
- Whole-triangle/actor-cell/Taylor/piecewise/subdomain helpers remain isolated.
  Subdomain saved16 gave0finalpasses; do not retry depth/certificate work.
  docs/actor-subdomain-certificate-2026-11-16.md; detailed predecessors in feature-map.
- Normal-prefix GPU consumer COSTFAIL: docs/normal-prefix-consumer-protocol-2026-11-16.md.
  19admitted but both19pending;7passes median+12.5%/P95+12.727%. No repeat/activation.
- Glass split rejection recovered: docs/glass-solar-scene-validation-2026-10-30.md.
  Totalcompile107.951->110.823s, GPU42.795->43.745ms. Do not duplicate this split.
- Native cache rejection recovered: docs/native-cache-current-audit-2026-10-31.md.
  Load148ms vs driver-warm134ms, no extra NVIDIA benefit; unsafe blobs local-only,
  Vulkan-only. Probe BUILD53.05s only this continuation; NO renewed GPU trial.
- Before a NEW candidate use tools/research-gate-preflight.mjs with specific terms.
  No-hit is not novelty proof; recover missing reports from Git, not a new trial.
- Terrain prior whole-tile failures: docs/terrain-refinement-demand-2026-11-16.md
  and terrain-view-publication-2026-11-16.md. Root fallback dominates old fullRHI.
  New partial CPU tiles do not overturn root/image/FPS acceptance requirements.

## Runtime And Safety Boundaries
QA Chrome browser3/tab1570327630 is now in MENU on sourceHTTPS4196, user-approved.
Other tabs unchanged; do not close Chrome or restart it.
CPU identity gate PASSED currentHTTPS fixture after physical128/zeroed124
adapter correction;8synthetic tests plus7restore/publicmanual checks PASS.
See docs/conforming-terrain-rhi-identity-2026-11-16.md. No GPU run in this gate.
Herschel01a1e357-01ba-7c60-b5a5-8724a6fdc112 COMPLETED fullRHI QA-only wiring;
6wiring tests and node--check passed. FullRHI session74059 TERMINAL exit0,
296434.502ms/no deadline expiry; output .air-agents/conforming-terrain-full-rhi-20261116.
GPUmedian8.84736->8.126464ms, but4521LDRpixels differ/max90 nearhorizon.
See docs/conforming-terrain-full-rhi-2026-11-16.md; no activation/repeat.
Raw41file archive docs/evidence/conforming-full-rhi-20261116.zip preserved;
6offline evidence+6manual tests PASS. No active GPU child.
Coordinator rawprimary observer implemented5CPUtests PASS; notGPUverified.
Abortaftersettledreadback handles failurebeforeanalyzercallback; thenclose.
DepthonlyQA session85608 TERMINAL exit0/292431.880ms,no deadline expiry.
ActualCPUanalyzer passed7synthetic+actualreplay:132003covered/31837uncovered;
uncovered237hits exactlysame;104negative->hit,maxalongraydelta54.8677m.
See docs/conforming-terrain-depth-2026-11-16.md. No activeGPU child/no repeat.
Depthrawarchive42files/15843921bytes preserved;7archive-backedtests PASS.
Priorrootseed review completed: localNewton/residual alone cannot exclude
earlier root; no uniform+.05meshshift. Worker implementing isolated8pixelGPU
orderedroot witness completed: correctedowner11688 PASS5.598s,8tests/Naga.
Firstowner24988 failedIO field.bin collision retained; output-kind names fixed.
4recordedhits exact,4pending1024/0miss; GPUfieldmatchesF64scale.
See docs/conforming-depth-root-witness-2026-11-16.md. No activeGPU child.
Savedpendingtail completed owner21164 PASS3.258s,7tests/Naga; all4 hit after
18..165extra steps, completed4bytes unchanged. Rawstates/guards+receipt tracked.
See docs/conforming-depth-root-tail-2026-11-16.md; no unchangedrepeat.
Review selected distinct OFF exactterrain-root reuse candidate, notrecurring
fullframetail. BoundedCPUowner completed10tests+2actualprojectiontests PASS;
no RHI/GPU integration. Warmconsumer implemented3tests/Naga; selectedsource
hasnoterrainmarchloop, objects/materials fresh; noactualGPUvalidation.
Sharedkey-only factor completed4tests+10CPUowner regressions PASS.
Coldproducer seed/advance+32Bledger validation implemented3tests/Naga;
atomicSubselector support fixed, existingPropasses assemblyPASS (notGPU).
OFFGPUresidentowner completed10mocktests+4sharedkeytests PASS;2slots/32Bledger/
fencedleases/privateuniform, noactualGPUvalidation. LargefullRHIassignment stopped
afterAPItracing, NOhelper/harness edits. Coordinator pipelineadapter3mocktestsPASS.
ActualNVIDIA3pipelinecreation PASS owner10784/8.656s; APIwall1.440..2.832s,
0dispatches. docs/exact-terrain-cache-pipelines-2026-11-16.md; no unchangedrepeat.
Lifecyclehelper complete8mocktests; coordinatorfullharnessQAflag/hook ready,
3new+9legacywiringtestsPASS,node--checkPASS. ActualfullRHI26486 TERMINALPASS,
owner24936/301.348s. All163840ready after3tails; cohort/Sunimagesbitexact.
GPU19.464192->8.454144ms vs32768reference, NOTprod1024gain. NoactiveGPUchild.
docs/exact-terrain-cache-full-rhi-2026-11-16.md recordsreviewlimits/cold105.42ms
excludesprepare. Submitobserver/refentry fixes AFTERrun, no unchangedrepeat.
Worker archivingraw+verifier tests,noGPU. Submission01a1e5dd-1d77-7892-b3f7-165110f71327.
Coordinator actualsourceprojection25/124lanes/100B audited+2testsPASS;
docs/exact-terrain-root-cache-contract-2026-11-16.md. No cacheGPU/FPS proof.
Coordinator bounded8pixel F64field diagnostic completed36queries/0solves:
docs/conforming-depth-field-witnesses-2026-11-16.md; rawreceipt tracked.
Canonical residuals~.0495m,candidate[-.60135,.50594]m; grazing explainsdepth
sensitivity, not roottruth. Ledger213599+36=213635; NO unchangedqueryrepeat.
NEWtools/helpers/conforming-terrain-rhi-seed.mjs/tests + standalone
tools/conforming-terrain-rhi-preflight.mjs. Exactcurrentpacket/frame/view/origin
vs archivedauthority; prep-relativeanchor NOoriginaddition inseeded route.
Currentfixture uses originalprofile+cameraresidency builders/HTTPS acquisition;
meshrestore0queries, but don't claim entirefixture noqueries. CurrentCPU gate
already passed; no repeat acquisition/sourceprep/census/solver needed.
ExplicitAIR_CONFORMING_TERRAIN_RHI restore path, oldseeded cohort/encode reused;
no sourceprep/census/solve. Coordinator owns next fullRHI run after review.
Submission01a1e563-ff1f-7843-b9ec-bca713bce1c8; reject mismatch/no repin.
18restore/CPUfixture/rawreplay/publicmanual tests passed before new fullRHI run.
Then full-RHI covered/fallback integration with originalABBAAB/deadline, not another microgate.
Do not repeat old small-localtile fullRHI experiment; new capture is16tiles/4666tris.
Dawn entry .air-agents/dawn-node-062/node_modules/webgpu/index.js.
Reuse worker if needed. Cursor quota exhausted; no paid retries.
Do not rootbuild/package, overwrite dist, restartHTTPS4173 or alter other trees.
Research branch is not deployed; last recorded selected production82f9d7d6c.
No redundant deploy/Telegram checks. New diagnostics are CPU/QA evidence only.
Never blanket-stage unrelated logs/artifacts. Canonical skills/public manual
must accompany mechanism changes; refresh only relevant personal skills.
