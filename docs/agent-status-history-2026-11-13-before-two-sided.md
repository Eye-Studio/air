# Current Agent Handoff

## Goal And Safety

Full goal ACTIVE/incomplete: docs/platform-parity-goal.md. Query/build/assembly
checks do not substitute for actual scene/native/mobile/XR/image/startup/FPS.
Reported Rocket3FPS OPEN. Root branch codex/packed-light-shadow-release;
preserve unrelated files, stage exact paths. Do NOT rebuild root dist/restart
HTTPS4173 (old dirtyd70e9c). No security/Defender/TDR/certificate changes,
debug ports or CDP. Serialize GPU/compiler/Cargo/generated-source snapshot work.
All owned GPU commands and workers currently terminal; reobserve before work.

## Current Terrain Direction

Upload failure fence handling fixed too: tests/rigid-upload-retirement.test.mjs
12late/static/planet x mip/upload x fence outcomes pass; failed fence retains
texture in RHI set and preserves BOTH errors, successful fence destroys once.
19combined lifecycle tests pass. Coverage specialist Popper now implementing
tools/terrain-primary-coverage-gpu.mjs; no GPU started for that tool yet.

RHI disposal fence fix: rhi-fence-retirement-2026-11-13.md. Failed queue fence
now propagates before buffers/targets/lease retire; explicit retry succeeds.
Seven host lifecycle tests pass with both primary owners. Real device loss and
separate upload-error swallowed-fence path remain open; no image/GPU rerun.

Explicit planet primary material: planet-primary-material-2026-11-13.md.
Flag129/albedo*.68 +canonical.82/0/0 fix body classification/color. Static128
default shader and all actual static rawbins unchanged;52focused/Naga tests.
Mixed owners routed via WeakMap share first-draw-only depth clear. Actual planet
GPU control and fullRocket owner13072terminal0/154642ms,28frames8.126msmedian.
Inspected large color boundary gone; coverage/performance/default acceptance
still OPEN. Archive rocket-planet-material-20261113 and smalltyped materialarchive.
Independent review: existing ignored failed GPU fence during disposal stillOPEN.

QA single visible-terrain owner: primary-terrain-authority-2026-11-13.md.
Actual owner24892terminal0/154526ms; primary omits local DDA, raster draws same
mesh; global/secondary terrain retained. Inspected mottling gone, patch-color
boundary remains,static128bodyflag mismatch/coverage/generation gates OPEN.
28frames8.192ms is not paired gain. Current stricter body/single-v1 guards replay
actual GPU module exactly. No ordinary activation, no live GPU process.

Actual Rocket primary-terrain run: rocket-terrain-primary-2026-11-13.md.
Owner25696terminal0/225226ms,66049verts/131072triangles,selectedBMNGatlas,
fullRHI28samples8.258msmedian. Image inspected: surface interference with retained
scalar terrain; visual/performance acceptance FALSE. No terrain-off witness,
no current browser3FPS claim/deploy. Archive10.85MB retains exact executed source.
Runner now guards mixed profiles/source compatibility and always cleans frame
on diagnostic-save failure; safeguards not rerun on GPU. No live GPU process.

Regression triage primary-terrain-regression-triage-2026-11-13.md: five RHI
retirement tests needed new primary locals in isolated VM fixture; all6nowpass,
including pending-preparation/fence-before-primary-disposal control. Cascade
historical reconstruction fails SAME on baseline4051fb8d6 and HEAD (pre-existing).
Optical archive mismatches still open; no weakened hashes/current GPU claim.

Independent review fixes: QA now uses actual scene groundTextureURL, not a
different NASA atlas. planet-imagery-uv computes frame.origin-body.center before
rotating/adding local vertices; geodetic conversion uses zero-center body.
Tests preserve .01m local component at1e16body translation;7focused tests pass.
Browser modules bundle succeeds in-memory2516726B (pre-fix size), no dist build.
Serial full suite was deliberately stopped after multiple historical source-pin
failures; session86374terminal1,PID8108verified/stopped,no surviving children.
Journal .air-agents/terrain-primary-full-tests-20261113.log; NOT full-suite pass.

Browser terrainPrimary QA wired via env/browser/terrain-primary-qa.mjs and
app boot/presenter frame. Requires existing precisionQA+framePerf admission,
terrainPrimary=1,Earth/Rocket and one actual resident patch. NASA ERP asset,
real geographic UVs, same mesh; withdraws on patch identity change/scene close.
Default URLs do no work. Not browser/GPU executed, rootdist/server untouched;
scalar primary/secondary terrain deliberately remains, so no speed claim.

Planet imagery UV adapter engine/terrain/planet-imagery-uv.mjs maps resident
mesh vertices through existing localToWorld/worldToGeodetic, unwraps longitude
around anchor, requires repeatU and rejects discontinuous polar charts rather
than stretching whole photograph. Terrain primary layer forwards repeatTexture.
3focused CPU tests pass. Chrome132696 observed local4173 scene MENU only; no
FPS evidence or page mutation. Browser API unavailable, native UI observation.

Presenter now accepts packet.render.primaryDraw with createForView before each
mono/stereo/compare draw; excludes optical route, generated frames skip it.
App commit/discard follows successful submission/failure like rigidDraw.
Shared engine/render/terrain-primary-layer.mjs uploads SAME resident patch mesh,
explicit imageryUV/colorURL and material; static-world-layer handles F64 rebase.
No scene activates it yet; no scalar skipping.19 presenter/optical/terrain CPU
tests pass, including1e12coordinate local translation. No new GPU execution.

Production primary mesh API now available: RHI.uploadPrimaryMesh(mesh,{colorURL})
snapshots mesh arrays before await and shares atlas/job/fenced-disposal lifecycle.
drawView(view,{primarySurfaces:[{mesh,frame104,material}]}) uses owned pass before
lighting; excludes external callback/optical-frame route. beginFrame resets arena.
Browser registration reuses EngineRigidPro.createPrimary/encodePrimary.
Actual owned-route fullRHI terminal0/6620ms,10frames,material/light witnesses,
exact display/HDR disabled repeat,errors/cleanup[]. Archive owned-rhi20261113;
replay checks current source. No scene uses API yet; scalar terrain NOT skipped.

Full lab RHI primary callback now passes: tools/primary-surface-rhi-gpu.mjs,
actual direct light/output/post/blit, headlamp ON/OFF, shadows/reflections OFF.
Initial repeat failure18533pixels was comparing resolve preview vs newly ready
atmosphere graph; fixed tick alone did NOT help. Await existing final graph
readiness before capture, no production shader change or tolerance relaxation.
Final sequence-seed run terminal0/6328ms: ten frames,sixprimary batches,
exact HDR AND display baseline repeat; lit sum9982339 vs dark2228961,errors[].
Archive docs/evidence/primary-surface-full-rhi-20261113/gpu.zip, replay test pins
tool and per-frame stable pass labels. Not Earth/Rocket/FPS/browser activation.
No live GPU process. Original failed runs remain under .air-agents/.

Frame-target dispatch now exposes encodePrimarySurfaces after Trace pass.end,
before afterPrimaryTrace observers and lighting. Borrows encoder and three
material targets with per-eye viewport; callback failure aborts consumers and
outputOnly never invokes it. Host tests cover both eyes, ordering and failure.
RHI now forwards explicit primarySurfaceEncoder (null default) with viewSlot,
view/frame and detached uniform snapshot. Thenable results abort before observers
or lighting; rejection consumed. Caller must prepare pipelines/resources before
encoding and own their fenced lifetime; do not retain encoder/borrowed targets.
24host tests pass. No application registration/scene activation yet; scalar work
is NOT skipped.
RHI hook now supplies existing metric-depth snapshot and borrowed hardware depth.
`rhi/primary-surface-batch.mjs` connects prepared rigid-primary meshes/materials,
clears first actual draw per eye and shares snapshot for later draws. Independent
review confirmed ordered reuse, warned whole-attachment clears and no deferred
borrowing.31host/owner/Naga tests pass. Still no scene or FPS acceptance.
Actual batch GPU now executes on far base globe/photo via optional batch route
in tools/planet-overview-raster-gpu.mjs. Terminal0/2125ms; all6 raw/PNG outputs
byte-identical to qualified direct raster,46217visible/400blocked,errors[].
Archive docs/evidence/planet-primary-batch-20261113/gpu.zip and replay test pin
executed adapter/tool. This does not execute whole RHI/lighting or near v4 terrain.

Static-primary consumer now clears stale hit3 UV for flags128 in shared
ray-pro-gbuffer.js; material/depth/bit64 policy unchanged.31 focused tests pass,
pro-pass assembly passes (not GPU compilation). Follow-up independent review
confirmed UV hazard; exact128 admission now matches CPU contract. Full loader
material/depth/poisoned-UV test and actual native Naga compilation pass (9 focused
tests, zero skipped). Actual shared consumer GPU execution now passes on D3D12:
tools/static-primary-consumer-gpu.mjs, evidence/static-primary-consumer-20261113.
Poisoned UV999/-999 becomes0/0 only for static128; ordinary control preserves
its UV, all material/depth outputs exact, errors[]. Terminal0/681ms process,
not a frame benchmark. No game routing/FPS claim.

OFF far overview: planet-overview-query-2026-11-13.md. Codex specialist built
engine/world/planet-overview-mesh.mjs using existing mapping/sampler; coordinator
reviewed/integrated. Whole coarse globe16128triangles/8385vertices, exact seams/
poles, radial approximate normals and ERP UVs, not photographic asset loading.
Actual67GPU rays64hit/2miss/1invalid; max75nodes/15triangles. CPU difference
0.03756METRES, not micrometres. CPUtests+GPU command terminal0/916ms combined;
archive935892B,5focused tests pass. No ordinary activation or LOD hierarchy.
Overview numeric unit1000m makes .001predicate cutoff1METRE. NEVER mix with
metre-local paired owner. No continuous error, near/far ownership, field/native/
physics/FPS acceptance. Next actual routing must preserve both local detail and
distant fallback; do not substitute isolated tests for integration.
CPU screen-error admission added: geometry-screen-lod-2026-11-13.md. Six tests,
actual perspective scales/viewport and off-axis depth term; unknown/sampled
errors keep reference. CPU BASE-only bound now exists:
planet-overview-lod-2026-11-13.md. Full8066radial links/16128faces certified,
owned whole base heights+triangle envelope18422.52m bound; illustrative orbit
refuses/Moon admits.237ms CPUpreparation,403ms process. Sourceidentity guarded,
composed/unowned rejected. Initial snapshot only, no GPU-v4/lighting/native/
physics/runtime/FPS acceptance. All new CPU commands terminal.
Actual material raster: planet-overview-raster-2026-11-13.md. Explicit scaled
primary converts kilometre coordinates to METRE hitdepth; default WGSL/rawbins
unchanged. Actual Moon-view0.363pxCPU-admission, photoatlas46217pixels,1Mm
blocker removes400pixels. Final command terminal0/2264ms; preview inspected,
fresh defaultGPU regression terminal0/748ms, Naga both variants. Not lighting/
atmosphere/full game/FPS/nativeGPU or deployment. All commands terminal.

Composed local bridge: composed-terrain-query-2026-11-13.md. RealRocket actor/
camera v4 SHA77496b44...,8192triangles/4225vertices;4m sampling !=source accuracy.
GPU67rays64hit/2miss/1invalid, max27nodes/0.0024mmCPU difference. CPU64point
mesh/source residual5.83mm is sampled only. OriginalGPUv4 field192probes:
maxCPU/GPU0.071mm, meshfield5.829mm,64below/64above signs pass. terminal0/830ms;
actual512Bframe/12.886MBbinding archived11.14MB. Patch-origin to scene-origin
translation BEFORE F32cast. CPU/GPU graphs differ; replacementAccepted=false.

Shared owner: rebased-static-surface-2026-11-13.md. Private raster/BVH snapshot
before awaits, atomic readiness, pending encoders, fenced independent rollback/
disposal. Actual4225ray paired outputs match split bytes. Derived domain uses
final F32 vertices. static-surface-integration-boundary-2026-11-13.md: late rigid
drawing is NOT primary replacement; primary and atmosphere both need routing.
CPU finite domain preserves outside segments; scalarReplacementCertified=false.
OFF intervalGPU119cases12unknown/20disjoint/87overlap, exact uploaded F32 planes
only, not F64 geographic coverage; uncertain boundary bands retain fallback.

geographic-raster-query-2026-11-13.md: canonical query missed44/4225seam rays.
QA ray-aligned predicate restores all;101edge controls pass three axes/two
sides/outside/grazing/degenerate, not universal watertight/slab proof. Raster2mm
gate FAILS3.214mm. Diagnostic1/256pixel setup reduces sampled residual0.107mm,
not portable driver proof.1m displacement detected allpixels. No tolerance sweep.
geographic-query-cost-2026-11-13.md:16x4225coherent local rays0.852msnearest/
0.655msany median,65536nsquantum, warmed overwrite benchmark.72rawpairs,
terminal0/708ms; not actual atmosphere/full-world/FPS. No unchanged rerun.

## Closed Cost Work

Do NOT repeat rejected parent/cache/bounds/threshold sweeps. Full-RHI parent
cache12states/288rawfiles exact but ground6.291->13.369ms; sun10ground
25.887->35.979ms. parent-cache-full-rhi-cost-2026-11-13.md,85.8MB textures,
owner23468terminal0/436s, destroyed after fence. Parent-local+actor also rejected
ground6.291->13.566ms: parent-local-full-rhi-cost-2026-11-13.md. Plateau controls
pass12305points but273rays exhaust;32768step reference completes. Field tolerance
is not first-root distance equality. Volume/RGB/horizontal/plane/quarter/finite-
angle/terrain-first/wholetexture/vec4alias/cooperative candidates rejected or OFF;
archived handoff retains detailed links and owner evidence.

Nsight capture completed: rocket-atmosphere-range-profile-2026-11-13.md.
Instrumented atmo71.798/direct39.673ms; dropped counters,1/12finite atmo rows,
no bandwidth/register cause proof. Owners3340/10656terminal0/327.624s; no unchanged
rerun. Old ordinary/fullRHI captures are not current-main acceptance.

## Browser Publication Workers

Existing Chrome window132696 last observed GROUND menu after authorized local
Rocket exit; reobserve before UI, other tabs untouched. No inferred live scenes.
Public main65ef23297/Deploy43368281939SUCCESS/trusted exact HTTPS revision/
dirtyfalse/app.c61a219ab7.js/docs verified. Telemetry/manual ONLY, not FPS fix.
Selected checkout .air-agents/startup-priority-20261112 has deps/assets/build;
untracked .surface-interest-release-bundle.js is not ours. Do not repeat successful
deploy/Telegram/network checks. No root server replacement.
Reuse Popper01a1cb49-b331-7ab3-aa25-df1479f610c3; overview task completed, no
incoming edits. Inspect node tools/air-agents.mjs list before new workers.
Cursor air_docs works for bounded meaningful public-docs batches; other roles
remain circuit-broken after empty190s attempts, no paid automatic retries.
Previous142line handoff: agent-status-history-2026-11-13-before-overview.md.
