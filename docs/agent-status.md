# Current Agent Handoff

## Active Goal And Scope
The goal remains ACTIVE and incomplete. Preserve all original gates in
docs/platform-parity-goal.md. Main priority is real planetary/Rocket performance,
not success of a frozen component. No FPS fix or full platform parity is claimed.
Historical handoff: docs/agent-status-history-2026-11-15-before-adaptive-query.md.

## Latest Verified Milestone
Densecanonical GPU normal/depth gate: docs/view-lod-dense-gpu-2026-11-15.md.
Child19352terminal0/17.425s/noerrors.163840rays,113471rasterpixels allcanonical
hits;17219otherhits needfallback,1exhausted at324,64OUTSIDEtile. Normals p95.420/
max1.477deg pass; depthmax4.229m remainsnotaccepted. Worstpixel raster/brute.262mm.
Prior187positive depthsbitexact;25raw/Naga/controltestsPASS. RHI rasterhook is
AFTERtrace: simplyaddingtile won'tsave primarywork. Next explicit rasterfirst/
preseed+fallback/viewsourceidentity/fullsceneimage+cost; atmospherecost separate.

## Sampled Raster Gate
Actualview raster placement PASS: docs/view-lod-raster-gpu-2026-11-15.md.
Child19320terminal0/1.760s/noerrors,512x320/130hits57misses match187samples,
max.244mm<2mm.1mcontrol retained130hits/adds2edgepixels/minchange1.962m.
113471fullcoveredpixels falsecolournormals inspected, NOTdensecanonicalimage.
21focused raw/Naga/projection testsPASS.2.550m canonicalgrazingdepth remainsOPEN.
Next canonicalprojectedimage+view/sourceenforcement/fullframe, notactivation.

## Canonical Ray Gate
Actualview canonicalGPU rays: docs/view-lod-roots-gpu-2026-11-15.md. Child27476
terminal0/21.656s/noerrors;187rays/130meshHits allcanonicalpositive,57meshMisses/
34canonicalmiss ambiguous. Fieldratio.603/CPUGPU.074mm/controlfails. Depthmax
2.550m atgrazingcos.0808 remainsOPEN, notroot/image acceptance.17tests/raw/Naga.
Next actualviewraster/projectedimage, identityenforcement/fullframe, notactivation.

## Projected LOD CPU Gate
Projected LOD CPUcandidate passes DIFFERENTlocalcriterion; see
docs/adaptive-terrain-view-lod-2026-11-15.md. Sameactualview/domain13678tri/
198623calls including41034holdouts,10610tri retain5cm, farmaxlimit.3877m.
Maxrawholdout.2297m/maxnormalized.9168; NOTuniform5cm.26focusedtestsPASS,
conformingwhole-tile topology. New sampled-local-target-met status blocks old
GPUpublication. No GPU/FPS/worker/physics admission; reviewclosed/nofindings.
Immutableviewkey added after review gap; hostenforcement/sourceidentity stillopen.
Next actualroot/projectedimage/GPU/fullframe gates, not activation.

## Preparation Budget Attribution
Preparation cost attributed: docs/adaptive-terrain-stencil-cost-2026-11-15.md.
Actualtarget20598tri already passes13training probes,237129calls before61794
holdouts =>250000cap fails. Cheapfirst variant saves3437calls only/stillfails;
removedfromengine, archived/replayed.18focusedtestsPASS. Next viewdependentLOD/
spatialpartitions/sharededges+inclusivebudget, not capraise/probeordersweep.

## Full RHI Trial
Full-RHI adaptive trial NOT admitted: docs/adaptive-terrain-rhi-2026-11-15.md.
Child7724terminal0/299239ms,28frames median8.978ms but patch was3km offview;
imageinspection caught actorcentre/viewtarget mismatch. Current helper uses
actualtarget+centralraygate BEFORE GPUcompile. Exactretainedview CPUreplay now
budget-exhausted under unchanged32768tri/250000calls. No FPS claim/capraise.
21focused replay/adapter/layer/manual testsPASS; rawarchive kept. Next bounded
visible-region tiling/LOD, not offviewpatch or unchangedfullGPUrun. Reviewclosed.

## GPU Publication Gate
GPU generation publication now opt-in: docs/terrain-surface-publication-2026-11-15.md.
Oneactive/latestpending, frameboundaryswap, stale retirement, explicitfenceretry.
Actual child6860terminal0/2546ms,4225pixels/.115mm; depth/query identical to prior
qualified archive, normals<1e-6notbitexact.29focusedtestsPASS. Reviewer found
emptyframecancel wedge; fixed/regressiontested; reviewerclosed. No liveGPUjob.
No scene integration/worker-browser-GPU/physics/fullframeFPS/deploy acceptance.

## CPU Worker Gate
docs/packed-relief-preparation-owner-2026-11-15.md: oneactive/latestpending,
snapshots/transfers/staleresults/deadline/disposal. ActualNode andIABworker pass;
IAB844ms/52heartbeats/17msmaxgap. No scene/GPU/physics/FPS acceptance.
23focusedtests/reviewcomplete; no liveworker.

## Paired Depth Gate
docs/adaptive-relief-ray-plane-2026-11-15.md: paired owner explicit opt-in uses
existing shared ray-plane method. Child19560 terminal0/2511ms;4225pixels,
depthmax.115mm below unchanged2mm gate,1mcontrol detected,27focused testsPASS.
Exact raw/shader archive retained. Defaultsfalse/no ordinary activation/FPSclaim.
Next generation-owned preparation/publication +full-frame cost/coverage gates.

## Prior Interpolated Raster Gate
docs/adaptive-relief-raster-gpu-2026-11-15.md retains failed2.985mm/2mm gate,
subpixel diagnosis and controls; ray-plane follow-up above passes, notactivation.

## Scalar Field Gate
docs/adaptive-relief-field-gpu-2026-11-15.md:152766probes/.04474mmax,
CPUGPU.292mm/signcontrols/51tests. Not continuous/root/FPS qualification.

## Geometry Query Gate
docs/adaptive-relief-query-gpu-2026-11-15.md:64hits3miss1invalid,
one-node66explicitexhausted,4.61um/brute,47tests/raw/Naga. No planetclear/FPSproof.

## Geometry Preparation
Shared source: packed-relief-surface.mjs +packed-relief-tile-sampler.mjs.
Local red/green refinement: packed-relief-tile-adaptive.mjs; docs/packed-relief-
adaptive-2026-11-15.md. Realv4 final16974tri8625vertices246359calls under SAME
32768/250000caps;50922holdouts max.044868m/0above5cm. All runtime/cert flags OFF.
Four-probe and unreserved13probe candidates failed holdout; do not revive.
Uniform8..128 result failed5cm at.1366m/219252calls; no capraise/targetwaiver.
No application/physics replacement or asynchronous generation owner exists yet.

Next: qualify scalar/triangle coverage and actual raster placement on adaptive
geometry, then generation-owned async publication and inclusive frame cost.
Do not interpret a local BVH miss as a clear-planet visibility certificate.

## Performance Baseline
Research source sync e41bfa45e restored already-shipped atmosphere admission
50f712/de514, missing from this divergent branch. Canonical348ms did NOT include
that admission and is not current-production-with-budget performance.
docs/qualified-atmosphere-source-sync-2026-11-15.md:12same-frameHDR pairs exact,
Sun0ground2.8836ms/.1966msatmo; horizon95.2238/56.0988 STILL unresolved.
No paired speedup/browserFPS/native-window claim. CargoPASS33.83s,143JS parsePASS.

Memo full-RHI REJECTED: docs/point-statistics-memo-rhi-result-2026-11-15.md.
Canonical-ground Nsight capture FAILED at90sexport cap; all owned PIDs cleaned.
docs/rocket-canonical-ground-profile-2026-11-15.md. No unchanged retries/capraise.
Earlier interval/cache/LUT/parent candidates have later rejection docs; check them.

## Environment And Coordination
Root dist and HTTPS4173 untouched; never run root npm packaging blindly.
Source4196 was started with existing trusted PFX; revalidate socket if needed.
Only existing QA4196 tab was allowed to menu; other user tabs remain untouched.
No new browser navigation or Windows app launch occurred in this milestone.
Last verified production main82f9d7d6c; this research milestone is NOT deployed.

Cursor weekly limit hit (job3f70f431,17.546s/exit1/zerochanges), no automatic retry
or upgrade. Previous restore job failed before executor due source changes during
snapshot. Freeze source until snapshot preparation completes. Configured MCP may
still point to old dev/gl; use current-worktree guarded CLI only when available.
Codex reviewers closed after bounded checks; no live worker or GPU job to poll.
