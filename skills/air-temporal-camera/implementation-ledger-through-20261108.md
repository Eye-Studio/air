---
name: air-temporal-camera
description: "Change optical camera effects, bokeh/DOF, motion blur, temporal accumulation, frame generation, HDR ordering, or MetalFX input contracts in Eye-Studio/air."
---

# Air Temporal Camera

Geometry demand: `../../docs/dof-geometry-demand-2026-11-08.md`.
Independent spherical-focus AABB support/dualbasis/skewlens norm, no32/384clamp;
listedobjects only, not broad history masks. Tilegrid guard/fade preservescore1.
Actual char+31sphere sparse lighting matches selected fullreference samples;
controlled transport-component gain~16/47%, NOT FPS. Fullimage stillFAILS:
floorreflection blur differs acrossphysical/post regions. CombinedHDR+oneprimary
depth cannot represent diffuse and reflected optical depths independently.
No default/native admission; preserve path/component info next, not mask hacks.

Rejected HDR reuse: `../../docs/dof-radiance-reuse-rejection-2026-11-08.md`.
Actual sampledprimary + main/truepeeledHDR reprojection + canonicaltilefallback
still costs more and has largeHDRerrors despite similar tonemappedimages.
Do NOT ship depth/normal-only fullradiance cache. Live candidate removed;
authenticated archivedfactory/three rawsamplepairs +forcedfallback remain.
Next separate selective physical ray demand from broad reactive history support;
keep real shaded radiance in occlusion regions, coherent postprocess elsewhere.

Correlated visibility: `../../docs/dof-correlated-visibility-2026-11-08.md`.
Actual64 primary lens rays -> shared count reducer; 8960 fractional pixels,
22 retained closer-occluder probes invalidate naive character-over-BG. Shared
near RGBA loses source depth; even correct coverage is insufficient without
correlated visible radiance. Reference64sample cost exceeds frame budget; no
default/native/color acceptance. Full flags retained, geometry only grid probes.

Hidden background: `../../docs/dof-hidden-character-background-2026-11-08.md`.
Scoped primary exclusion preserves canonical full-character secondary lighting;
GPU 8x8 character demand matches dense background byte-exact in four snapshots.
Whole posed root + normalized-lens-axis operator norm + margin strictly before
focus; invalid inputs fail closed. Reflected boots/shadows intentionally remain.
Not final composition: naive character-over-floor can violate depth ordering.
Screenshot sphere copies, ordinary/native activation and full FPS remain OPEN.

Consecutive Lab optics: `../../docs/dof-consecutive-lab-motion-2026-11-08.md`.
Actual64 posed/camera frames -> split/reactive/productionpost; first-onlyreset,
alpha.25, independentcontrol history. Ray Hit2.xy is NOT motion: newdryprofile
ray-output-motion adapter borrows actual correspondence in proStoreFocus only.
106791 protected changed-pixel witnesses,0escaped at absHDRdelta>.01; notgeneral
quality acceptance.384readbacks exact across immediate/deferredCPUanalysis.
GPUmedian71.66/12.48ms is measurementcadence finding, NOT enginegain/FPSproof.
DeferredCPUreadbacks443MiB bounded; no mappedviews kept. Newadapter not activated
in ordinary/native paths; full goal/visibility/method/10ms gates remainOPEN.

Actual Lab reconstruction: `../../docs/dof-actual-lab-reconstruction-2026-11-08.md`.
Central fullmesh transport -> literal sparse3tap vs existing split owner;
frame16/32/48 actual HDR/depth/material, unchanged .3m aperture. Smooth connected
blur observed; material-selected focus witness RGB exact with defocusedbackground.
GPU reconstruction-only~1.44-2.16ms512x320, not gameFPS/fullDOF. Split selectors
stillONEoperator; hiddenbackgrounds/ordinarymotion/native/default remainOPEN.
Authenticate raw/stored sibling archives with realpath confinement; never label
single snapshots a temporal gate or quantized0ns as free work.

Transport scheduling: `../../docs/dof-transport-scheduling-2026-11-08.md`.
Localhost dryLab explicitly requests128x128; RHI validates/copies/keys capacity.
Low-level64 defaults unchanged, no implicit fallback. Controlled fullLab64/128/64
GPU16.974/11.796/16.384ms (29.27%gain,3.54%drift), CPUrecord33.31%gain;
60captures and allWGSL exact. Records6.23->24.90MB, totalbudget still enforced.
RejectedSunpolicy removed; authentic offline sources retained. Screenshot copies
and moving physical grain remain FAIL; no default/public/FPS/native admission.

Support scan fusion: `../../docs/dof-support-scan-fusion-2026-11-08.md`.
One current/prior vertex pass;3F32 scratch replaces fullcurrent array. Packet
clone/fullheader/index/hash checks remain; no immutable-public-array shortcut.
Historical differential180meshes + actualLab CPU A/B/A8.273/5.336/7.992ms,
drift3.46%,34.39% CPU COMPONENT gain, notFPS. Fresh point/movingLab GPU pixels
exact; moving noise and GPU budget remain FAIL. No default/public admission.

Moving Lab cost/quality failure: `../../docs/dof-moving-lab-cost-2026-11-08.md`.
Actual authored31spheres/8boxes/2lamps + full FBX root/pose/camera64frames.
No GPUerrors; captured geometry exact. Moving image has severe grain; recovery
still noisy. Encoder-onlyGPU median17.760ms512x320, CPU pose/plan~11ms + BVHrefit
~6ms: NOT100FPS admission. Profile624passes; all30image/buffer controls exact.
Next safe CPU scan fusion + measured GPU tracing/lighting work; retain fast
production reconstruction requirements, no fake history or smaller aperture.

Finite receiver domains: `../../docs/dof-finite-receiver-domains-2026-11-08.md`.
Support snapshots carry finite face AABBs, coplanar unions and dual-basis box
clearance. Planner bounds unresolved shadows to those domains; legacy absent
bounds remains FULL. Padded emitter/domain hull exclusion never claims a hit.
Actual Lab CPU witness320 covered/no crossing FULL, but dirty2480/2560tiles at
.3m aperture is NOT cost admission. Requalified point-lit GPU74+64 frames retain
pixel outputs; real two-line moving Lab/image/FPS/native/default still OPEN.

Shadow invalidation height hull: `../../docs/dof-shadow-height-hull-2026-11-08.md`.
Before crossing-plane FULL, reject only caster intervals strictly outside the
outward-padded hull of receiver height0 and finite emitter heights. Boundaries/
unknowns fail closed. The prior height-only Lab inventory left end-plane and
other overlaps unresolved; the finite-domain successor above addresses them.
74-frame GPU replay105readbacks/74sample hashes exact; game64frames exact
images. Not whole-Lab motion, ordinary image/FPS/native or public admission.

Game route: `../../docs/dof-game-route-2026-11-08.md`.
Transport epochs must include actual packed object membership, not just the
authored scene or object counts. Capture selected sphere/box/line identities
after culling/capacity gates and debug geometry presence. Never hash rebased
positions as membership: ordinary origin translation must preserve history.
Real app-packing VM regression covers equal-count replacement and rebase.
Localhostopt-in opticalDof=1, dryLabmono only. App prepares beforecharupdate,
snapshots afterforeground/slot gates, forcesfullBVH even shadowsOff, no subset/
late raster. Physicalsupport fromfullF32posedvertices/actualscene; exactposechange,
rebasedpreviouscamera, F32optics/authoredtransportepochs, fresh64samplecycles.
ExplicitFULL overflow/Sun/incomplete support; not efficient motion acceptance.
Actual512x320static64framecontroller->viewGPU passes, imagefilled/noisy,26Naga.
RealbrowserLab/motion/FPS/three modes/world/native/default acceptance stillOPEN.

RHI/presenter optical route: `../../docs/dof-rhi-scene-bridge-2026-11-08.md`.
OpticalFrame packet stages after actual scene/refit publication. Exact f32 view/
feature admission; original HDR feeds meter, focusmotion feeds MB, no oldDOF/
pathdenoise/secondhistory. Epoch/sequence/reactive CPUcopies; private submitted
ticket validation scope covers graph, not earlier inputuploads. App pose/demand
producer and real ordinary image/FPS still OPEN; no public activation.

Output bridge: `../../docs/dof-presentation-bridge-2026-11-08.md`.
Canonical resolved optics, ray-primary material decode, separate optical motion,
zero post CoC/history eligibility. Mono only, no late raster/duplicate postDOF.
Graph ticket present uses exact pending encoder/scene and rejects own-history
targets; one-shot before submit. Actual512pixel GPU output parity/exposure2 and
motion controls pass. Shared registry/bank factory exists; ordinary app pose/
fullBVH/output routing, combined realGPU image/FPS and native remain OPEN.

Line-lit optical qualification: `../../docs/dof-line-transport-2026-11-08.md`.
Explicit boolean lineLighting now admitted in dry graph, unchanged five-stage
roles and records. Actual three-role GPU parity and wrong-ray/non-emitting
receiver controls pass; point-default105readbacks/74hashes exact. No ordinary
activation/image/FPS/native acceptance. Ordinary HDR gather still duplicates
silhouettes/shadows. Buffer guards require ArrayBuffer without referencing an
optional SharedArrayBuffer global; actual shared storage still rejects.

Production character pose input: `../../docs/dof-character-pose-bridge-2026-11-08.md`.
Explicit character prepare/snapshot, independently presented root/origin (NOT
raster eye matrices), private commit after successful scene submission, discard
on failure. The same copied current pose feeds CPU/GPU BVH. Full-asset CPU parity
is not GPU optics or ordinary bokeh activation; packet fencing, bank and output
integration remain open.

Sparse physical provenance: `../../docs/dof-sparse-provenance-2026-11-08.md`.
Explicit sparse owner/graph; tile8R32Uint binding14, fallback display3+mask4.
Never fetch absent samples or increment their physical counts. Carry only
accepted physical history; fallback never enters means. Separate allones guide
demand; omit empty shading tiles. Extra4B per8x8mask admitted, no newfullview.
Actual74frame dense/all105readbacks+74hashes exact; empty60guides exact/count0;
16poison/hold/restart controls pass. NOT automatic mask, ordinary hookup,
world/water/native image or FPS acceptance. See missing bridge before enabling.

Exact primary scheduling: `../../docs/dof-primary-hoist-2026-11-08.md`.
Optional graph uses one full-view primary then tiled shading, owner-local opaque
encoder/resource ticket, immutable packets/exclusive targets. No new allocation
or WGSL. Actual960 A/B/A GPU22.479/17.826/21.758ms (19.4%,3.26%drift),14 exact
outputs; current74frame moving requalification105outputs+74hashes exact.
NOT ordinary bokeh/FPS/native/deploy. Ordinary3/1/16HDR taps still make copies;
do not count reconstructed sharp fallback as fresh physical aperture samples.

Wide support successor: `../../docs/dof-wide-support-2026-11-08.md`.
Newgraph negotiates16383radius via maxDilationRadius, exact powers+residual
3tapORsteps, canonicalseed and final-onlycoarsetileOR. No384clamp or aperture
reduction. Actual960x544staticALLcount11 vs1;9wideGPUcontrols and moving74frame
parity pass. Legacy384defaultunchanged. Ordinarybokeh/FPS/native stillOPEN.

Representative cost/quality failure: `../../docs/dof-view-budget-2026-11-08.md`.
At960x544,.3m aperture physicalsupport exceeds384 => unconditional FULL even
static, count1/no accumulation. Fix support capacity/conditional fallback,
never clamp physicalradius or reduceaperture to pass. Bounded binding reuse
cuts CPU encode46%incontrolledgraph, NOT GPU/FPS or finalbokeh acceptance.

Borrowed guide successor: `../../docs/dof-borrowed-guides-2026-11-08.md`.
Temporal guideHistory:'borrowed' uses explicit previousGuide/previousNormal;
compatible references MUST match last submitted current pair. Owns48B/px vs96;
live graph180B/px vs228. No guide precision/math downgrade. Actual105readbacks
and74samplehashes exact; owned default19GPUartifacts requalified. Shared kernel
Naga valid, no native dispatch. Historical4JS source migrations explicitly pin
newGPUreceipt, never blanket skip. Ordinarybokeh/image/FPS/deploy stillOPEN.

Fresh integrated graph: `../../docs/dof-live-graph-2026-11-08.md`.
One sampled HDRframe then central overwrite, normal/support, submitted temporal.
Exact nine-position-word identity avoids false static mesh microvelocity, NOT
camera motion. Actual74fresh frames pass; coldframe64count63,maxmean4.042e-6.
228B/px+records and96x64timestamp4.915ms are NOT ordinary performance admission.
No ordinary hook/default/deploy. Screenshot duplicates remain OPEN. Off closes
this fixed-size graph; resize/re-enable replaces after fence. See limits.

Optical reactivity: `../../docs/dof-optical-reactive-support-2026-11-08.md`.
Use physical aperture support, NOT clamped guide CoC. Previous depth/normal/
key mismatches must seed dilation before accumulation. Camera pose can change
reflections even with zero screen velocity. Include character key1 as a
non-planar RECEIVER, not only moving casters/spheres. Reuse old horizontal
dilation; OR pre-expanded8x8 transport tiles at final vertical store only.
FULL returns seed texture. Real mesh/lens/light witnesses and synthetic-history
tests pass; actual live change inventory/moving image/FPS/Sun remain unverified.

Submitted history: `../../docs/dof-temporal-owner-2026-11-08.md`. One owner per
eye/view; afterSubmit asserts submission and validation, fences protect slots.
Sample generations remain monotonic after discard/resize/Off. Epochs cut on
scene/optics/transport/origin/view changes, not camera motion. Consume borrowed
output in the SAME command buffer; NEVER submit a discarded encoder. Actual
three-frame batches pass; 96 B/pixel plus slots and missing complete reactive
support still prohibit ordinary activation.

Actual central guides: `../../docs/dof-central-guides-2026-11-08.md`. FullBVH
previousposedvertex, zeroPRETRACE lens, canonical signedCoC, CLASSkeys only.
7actualcases/320CPUrows/11tests/4Naga; actualcentralguide->retained64HDRmean
max4.036e-5, count64 minusoneF32step (bound2^-17). Pack Hit0.xyz/alphaZERO to
F16normal; Hit0.w distance otherwise overflows. Real1e8distancecontrol passes.
No submittedowner/fullfootprintreactivity/live movingimage/FPS/default/deploy.

Temporal accumulator: `../../docs/dof-temporal-accumulator-2026-11-08.md`.
One physicalHDRsample +CENTRALguide,4independently depth/normal/key/CoC-gated
bilinear taps, countcap64, no RGBneighborhoodclamp. OppositeCoCsigns compare
directly (F32productunderflows). Actual64retained HDRmeans/15controls pass,
13tests/2Naga; guides synthetic, not livecamera/image/FPS. Owner/wholeoptical
supportreactivity/memory88Bhistory perpx remainOPEN; no ordinaryactivation.

Optical motion/focus: `../../docs/dof-optical-motion-2026-11-08.md`. Separate
8B motion +4B reactive planes, previous indexed pose, actual9D3D12cases/256CPU
rows/21tests/6Naga. Preserve CoC/depth; NEVER read rayHit2 material as motion.
Project both surface points, not opticalpixel-prevUV; depth>0.01 before project.
Previous geometry group3/b2 (group0/b18 isrelief). One F16step+.002px tolerance.
Opt-in only; temporalocclusion/CoC support/reconstruction/ordinary/FPS remainOPEN.

Complete dry HDR: `../../docs/dof-complete-transport-2026-11-08.md`. Actual full
actor+Direct/Spec/Gloss and boundedmeans agree; capturedfilledblurstillnoisy.
PERFREJECTED:41.484/42.271/37.224ms,drift10.82%,nogain. No batch/countretries.
Next budgetedreconstruction; rayHit2.xy ismaterial, NOT rastermotion/focusinput.

Full character optical primary: `../../docs/dof-character-primary-2026-11-08.md`.
Shared fullBVH nearest/UV/canonicalmaterial; actualFBX2poses/CPUbrute andstored
lens1039pixels agree, wrongpinhole555pixels. No lateoverlay/subset infixture,
not ordinaryintegration/noise/FPS. Next complete transport+boundedreconstruction.

Optical Glass: `../../docs/dof-staged-glass-2026-11-08.md`. Five1104B stages,
Z1/1/3/3/1; physical medium at storedlens, nominalworldanchors unchanged.
Actual canonical torus3487hits/bothmedia/3legs/CPUcamera max.000244; not whole
bokeh/Earthprecision/FPS. Glossy regeneratedWGSL remains byte-exact after audit.

Dry optical Glossy: `../../docs/dof-staged-glossy-2026-11-08.md`. Common audited
camera adapter preserves multi-lane Z1/1/5/6/1;1120B dry graph matches original
5344B byte-exact on actual D3D12,2417 six-ray pixels/CPU-ray controls. No ordinary
bokeh/noise/FPS/deploy acceptance. Check isGlossy AND applyReflection for records.

Staged reflections: `../../docs/dof-staged-specular-2026-11-08.md`. Authoritative
storedlens nowflows through5Specular stages, actualCPUcamera/control evidence;
NOT finalnoise/default/FPS. No rollhistorybug established: existingpost rejects
screenmotion. Ordinaryaperturedefault .06m differsfromvirtualexposure-mmHUD;
don'thidealgorithmerror byarbitrarily reducingaperture.

Authoritative lens: `../../docs/dof-lens-state-2026-11-08.md`. Quantize F16
BEFOREtrace thenpublishHit3.zw; Direct5/rawIndirect use storedray. GPU .000977
max parity, wrongcamera controls fail; GIactuallycontributes.18tests/24Naga.
No noisequality/default/FPS acceptance; next wholegraph+character ownership.

Per-pixel optics: `../../docs/dof-pixel-estimator-2026-11-07.md`. Shared uint16B
sequence/private invocation lens matches actual visibility+Direct5 and CPU
origins/directions.4/16grain replaces clones; visual/cost/default still OPEN.
12focused tests,41GPUartifacts/11sources,18optionalNaga exports. Next common
ray-state: Hit3.zw isspareBUTF16; quantize BEFOREtrace or usebudgetedF32.
Latecharacter/rigidraster isstillpinhole; cannot omit it from final acceptance.

Fresh optical frame: `../../docs/dof-fresh-frame-2026-11-07.md`.
Actual shared sphere/floor visibility+Direct per lens, independent CPU rays
and F64 HDR average. Same16 parity max .000977; 16/64 vs finite256 means
.0384/.0171; split .0816. Both visual candidates unaccepted. Archived image,
geometry and preview receipts (8 tests), NOT game FPS or full transport.
Do not raise whole-scene sample counts or promote split based on impulse tests.

Frame-local integration owner: `../../docs/dof-aperture-owner-2026-11-07.md`.
Bounded tile pool, immutable uniform slots/one upload, ordered samples and
fenced reuse. Late unused compilation cannot block teardown or publish after
close. Equal-area disc sampler is deterministic. 17 CPU tests and six local
D3D12 retained-input controls pass; NOT fresh optical image, game FPS or
ordinary activation. Legacy screenshot duplicates remain an open visual bug.

Optical HDR integration: `../../docs/dof-aperture-integration-2026-11-07.md`.
Two tiny shared kernels,48Bframe. Frame-local F32mean/privatecount; index0reset,
completecount-only resolve with originalalpha. Croppedmask+activeextent mayuse
capacity pool; generation/sequence ownership NOTproved bycounts/capacity.
Actual9GPUcontrols inclsigned/maxHDR/NaNsamplealpha pass. Three arithmeticsamples
are NOTuniformdisc/filledbokeh/history/FPS acceptance. Owner/distribution/all
sampledeffects/ordinary/native/mobile/XR remain open; no default activation.

Sampled Direct: `../../docs/dof-aperture-direct-2026-11-07.md`. Optional5dry
stages/16Bscratch; same optical packet+mask atgroup3. Entries and audited camera
legs use sampledorigin, NOMINALprecisionanchors stay unchanged. Actual12Lab
GPUcases matchCPU-camera HDR; wrongpinhole control41pixelsFAIL, central exact.
15Naga exports are NOT worldGPU/Sun/atmosphere acceptance. Owner/autodemand/
integration/history/water/late-raster/other sampled effects remain open.

Shared optical visibility: `../../docs/dof-aperture-visibility-producer-2026-11-07.md`.
Canonical scene trace from16B per-view lens packet +8x8R32Uint demand; separate
four Gbuffers, selected pixels only, central sample bitexact after pinhole fastpath.
ActualD3D12 ninecontrols/rear4pixelreveal pass; fiveprofileNaga exports, NOT HDR/
native runtime/FPS. Existing lighting reconstructs PINHOLE rays: must implement
matching sampled-ray transport before consumption; automaticmask/late-raster/
integration/history still open. Never alias ordinary visibility or enable blindly.

Hidden visibility: `../../docs/dof-hidden-visibility-2026-11-07.md`. Analytic
two-world case: identical pinholeHDR/depth, different true aperturecolor.
No single-layer coefficient/sample tuning can recover both. Actual shared
geometry/material visibility is needed; bounded to occlusion, rawmeter intact.
Near-order vs hidden-fill must be isolated separately; one peeledlayer alone
does not prove arbitrary visibility. CPUanalytic controls, NOT a GPU/runtime fix.

Geometric visibility oracle: `../../docs/dof-geometric-occlusion-2026-11-07.md`.
Actual split owner vs independent1024aperture-ray sphere/floor reference;
256convergence mean.000686/max.009987. Continuous blur but boundary residuals
remain, quality NOTaccepted. Retain F32 reference for metrics and verify PNG
from readbacks. Next isolate depth-order/hidden-fill errors, not more point-only
or pipeline-only evidence. Ordinary legacy still sparse; no default promotion.

Native aux bridge: `../../docs/native-dof-auxiliary-and-query-fix-2026-11-07.md`.
Per-profile correction/resolved/metadata compile on Vulkan+FXC+DXC; Naga query
name collision fixed without changing WGSL/math. Compilation is NOT auxiliary
image execution; dedicated native split owner/history still required.

Native post input policy: `../../docs/dof-native-post-policy-2026-11-07.md`.
Demand+ready shared graph predicate selects Sharp/Defocused packing only after
successful encode. Only post DOF_MODE suppressed, CoC retained. Both native
Vulkan/DX12 structuredHDR bypass exact; extra filter was22%denoise, NOT another
fullaperture. Native split/history and ordinary quality still OPEN.

Split-resolution successor: `../../docs/dof-split-resolution-2026-11-07.md`.
Per-source4..8px complementary bands, exact small/quarter large area gathers,
dense separate dispatches and linear reconstruction.1280GPU/16phase controls,
32filleddisc +32continuity pass; A/B/A8.749/4.063/8.815ms drift.746% speed PASS.
NOT game FPS or reactive cost. Querysplit only; ordinary/method/native gates OPEN.

Exact traversal closures: `../../docs/dof-exact-optimization-rejection-2026-11-07.md`.
Unrolled four-lane source is byte-exact but cost/drift reject;12KiB shared tiled
source passes64controls but costs24-28ms. Generators removed from runtime,
pinned WGSL is QA-replay only. No repeated trials. Next bounded CoC-aware
tile/ring/mip policy; see primary AMD reference and mandatory quality gates.

Source-coherent successor: `../../docs/dof-coherent-sources-2026-11-07.md`.
Packed4signed f32 CoCs +original HDR preserve2x2 source positions/radii;64 GPU
mixed/phase/faint controls and full history chain pass. Querycoherent QA only.
COST REJECTED:960x544component9.67-27.20ms (drifting firstbatch), no activation.
Next reduce source cost; do not repeat unchanged cost/impulse sweeps.

Local reactive DOF history: `../../docs/dof-reactive-history-2026-11-07.md`.
Area QA route seeds character/rigid/motion provenance, dilates across full mip
support and rejects current/previous unsafe post history without changing RGB.
Actual three-frame D3D12 halo/safe-history controls pass; default owner replay
is byte-exact. Ordinary game, motion-only GPU and frame budget remain OPEN.

Optical history +continuous aperture: `../../docs/dof-optical-history-and-area-2026-11-07.md`.
Pure transactional f32 per-view guard cuts on autofocus/optics/readiness changes,
commits only after real submit, preserves compare cuts, clears on resize.
`?layeredDof=area` integrates circle/pixel area: adjacent-CoC L1 .8889 ->.000489;
unchanged energy/shape gates pass, controlled960x544full-chain2.294ms (not FPS).
Original disc/default sources unchanged; native WGSL/Naga export only.
Area-only KNOWN bug: prefilter2x2 mixed-CoC aggregation remains. Successor above
fixes controlled cases but FAILS cost. Dynamic halo history has
the controlled successor above, NOT full game acceptance. Subpixel/VR gates open.

Filled-disc QA successor: `../../docs/dof-disc-candidate-2026-11-07.md`.
`?layeredDof=disc` uses exact source radius/color +257lattice-count normalizer;
source9cb0e1aa passes unchanged21energy/12shape gates (no dark core), complete
owner odd-eye/Off checks and960x544full-chain component execution (~1.70ms).
All3selectors currently ONE deterministic operator, not distinct Noise/methods.
Clamp-border/phase/occlusion/moving-game/FPS/native/XR still open; default stays.

Rejected binned SHAPE gate: `../../docs/dof-final-chain-and-shape-2026-11-07.md`.
Exact binned805c7e7b conserves energy but R24 dark aperture core is15-53%; Noise
already averages16frames. All3methods FAIL the new filled-disc gate. Do not
activate/release it as a fix. Full shared correction->owner->optics GPU30controls
pass, but that proves transport/order, not aperture image quality or game FPS.
Next replace sparse aperture reconstruction; retain unchanged energy AND shape
gates before integration/admission. No shader/runtime default changed here.

Water/DOF source ordering: `../../docs/dof-source-radiance-2026-11-07.md`.
Opt-in final chain: raw fxColor ->source correction fxScratch ->DOF fxTemp
->resolved optics (no repeated water attenuation); raw meter input unchanged.
Wet/late exclusion below is superseded. Readiness follows ALL bank publication;
cold cloud banks fall back sharply/reset history. Off stops later compile stages.
Exact source correction passes12 D3D12 controls, not full-game bokeh/FPS.

Opt-in browser routing: `../../docs/dof-browser-routing-2026-11-07.md`.
`?layeredDof=1` imports shared owner; final late surfaces -> separate HDR DOF ->
optics, meter reads raw HDR; no duplicate old DOF. Compare uses effective views.
Water +late raster now uses the source correction successor above.
Same four factories exported/validated by native Naga, not native dispatch.
Build/RHI tests pass; ordinary image/FPS, native runtime and XR remain open.

DOF resource ownership: `../../docs/dof-resource-owner-2026-11-07.md`.
Candidate RHI module executes the exact shared chain with per-eye uniform
snapshots and isolated odd targets; original HDR cannot alias the output.
Actual3mode byte-equality/odd-eye/fractional-alpha checks pass. Off requests
stop later compile stages; completed pipelines survive re-entry, times retained.
Ordinary opt-in routing is described above; default remains unchanged.

Source-coherent successor: `../../docs/dof-binned-gather-2026-11-07.md`.
Exact805c7e7b binned paired operator passes prior21case/126frame energy/moment
budgets unchanged. Per-source radius admission/finite normalization BEFORE
bilinear mixing, centered reconstruction, frame-wide stochastic rotation.
Stored.5 must retain positive producer coverage; discrete ring admission uses
the SAME accepted-pair count as normalization, not trig/sqrt distance equality.
Single480x270 gather timestamp medians <1ms on controlled D3D12 planes, NOT
whole-chain/game FPS. Phase/bin-edge/occlusion, ordinary/native/XR remain open.

Layered DOF quality REJECTED: `../../docs/dof-impulse-quality-2026-11-07.md`.
Do NOT integrate the visually prettier candidate yet: actual21case gather GPU
energy/moment gate fails, mixed small source loses16-36% energy and broadens9x+;
coarse color mips also displace large-radius centroids. Execution/constant fields
were insufficient. Next source-radius-coherent evaluation +centered/antipodal
filter, not retuning LOD/strength; gate with full linear readbacks/phase controls.

Layered gather/composite candidate: `../../docs/dof-layered-gather-2026-11-07.md`.
Exact shared four-stage chain executes D3D12 with all3methods; same controlled
image visibly removes displaced copies. Initial four-output prefilter must use
SAMPLED unfilterable-float depth (read-storage depth would exceed baseline4).
Gather16B per-view packet, no fixed center; fractional coverage stays premultiplied.
Composite preserves original alpha and faint HDR without a second alpha factor.
NOT ordinary browser/native integration or final bokeh/FPS acceptance. Mixed-radius
normalization, near depth ordering, footprint broadening and asymmetric XR OPEN.

Layered DOF foundation: `../../docs/dof-layered-prefilter-2026-11-07.md`.
Area-weighted four-plane mip reduction now passes exact-source D3D12 dispatch
on five odd/degenerate/even cases. Integer boundaries retain odd-edge energy;
premultiplied HDR/coverage average, full-pixel CoC takes maxima. Per-eye separate
textures and distinct mip subresources are required; no ordinary routing yet.
Actual three-mode GPU image baseline FAILS strong-blur quality (point copies,
sharp-center bias). Candidate shared48B near/far prefilter passes a standalone
D3D12 dispatch/poison gate; NOT wired to browser/native/HTML/ordinary targets.
Successor above implements filtering/gather/composite; routing remains open.
Layer alpha is coverage, not history eligibility; current centered projection
does not cover asymmetric XR. Do not deploy this foundation as completed bokeh.

DOF shared CoC repair: `../../docs/dof-coc-repair-2026-11-07.md`. Ordinary staged
gather/metadata use perspective inverse-depth radius, actual projection scale
and radial-ray off-axis cosine; sky taps/center both map misses to1e6. Shared
helper is in ray-finish-fast-entry.js. Five scalar/projection tests and actual
nine-case D3D12 scalar gate pass; all-mode real images/edge quality/FPS remain
open. Do not reuse the compatibility3200 heuristic or call this complete bokeh.

Appearance control cuts: docs/render-setting-history-2026-11-05.md. Explicit
render controls use listenRenderSetting, not generic input/physics listeners.
Set forceResetAccumulation BEFORE callback; existing motionCutRequested capture
forces a real render +post reset(word9), without changing alpha or shaders.
Clear lastRayCamState. Preserve scene abort/closed registration and DOMreceiver.
Host/scheduler/binding tests are not GPUimage/FPS or full framegen acceptance.

Recovery successor: docs/admission-history-recovery-2026-11-05.md corrects the
prior broad GPU-pose history claim. Existing GPU preparePost protects real-frame
RGB. Generated shifts must honor reset; accepted generated frames must NOT clear
the rejection latch before accepted real recovery. Private flag16B, canonical
post-word5 ->flag-word2 GPU copy, no readback/wait/new dispatch. Actual50frames/
mono/stereo/full motion references/negative controls pass; not FPS/full framegen.

Same-pixel motion history: docs/post-history-motion-2026-11-04.md. Candidate
rejects >0.01px surface displacement and static receivers of shutter radiance.
Actual bounded NVIDIA GPU oracle preserves single-frame RGB bitwise and removes
24/24 old receiving trails. ABI unchanged; not reprojection/framegen/whole-scene
quality or FPS. DOF/denoise neighbor contamination and reactive radiance remain
open. Frozen pre-fix shader and omitted-dispatch poison control retain contrast.

Frame-generation requirement: docs/frame-generation-requirements.md. Existing
global image shift is not object-aware interpolation. Use unblurred real HDR
history, apply output shutter once, never accumulate synthetic history; report
rendered/presented FPS and latency separately. Mono opt-in first; do not use
generated FPS to hide the base Earth performance regression. Not implemented.

Actual HDR metering: docs/hdr-exposure-meter-2026-10-26.md. Shared tiny WGSL
16x16/four reductions, bounded32B async readback at<=5Hz, no frame await;
browser AutoISO consumes unexposed fxColor geometric mean rather than weather.
Compile only on demand, map only after matching submit, drain on disposal.
Actual5texture GPU + ordinary Earth MeterHDR/image pass for wiring/exposure;
500m photo quality/native consumer/all-scene images/foreground costs OPEN.

Raster cull history: docs/character-raster-demand-2026-10-26.md. Queue per-eye
culled state and invalidate its presented-matrix slot only at accepted frame
commit. First visible frame after re-entry has invalid motion; other eyes retain
their history. Skipped/unsubmitted frames do not advance correspondence.

Native progressive frame: docs/native-progressive-frame-2026-10-25.md. Ordinary
host now uses RGBA16F scene/post/history and shared blit/spatial-upscale sources,
top-left compute Y and target-sRGB override. Reset targets/history on resize or
optional publication. HDR2.0 post execution passes Vulkan/defaultDX12; native
presentation color/upscale oracle and motion/DOF quality remain unaccepted.
The historical RGBA8/native-not-integrated statements below are superseded.

Native post host repair: docs/native-scene-profiles-2026-10-25.md, startup follow-up.
Shared post/tile modules need bindings6/7 and208B uniforms, not former192B.
Naga-derived post_abi controls offsets/size/TILE_SIZE; write view rect, ray Y and
previous FOV. Four low-res velocity textures/ordered max+neighbor, skip when off.
Vulkan/DX12 known-color/resize/undersize execution passes; native RGBA8 history
and object-motion/shutter quality are NOT browser temporal/HDR parity.

AA/filter follow-up: `docs/presentation-aa-and-anisotropy.md`. Cubic alone did
not remove source stair steps. Presentation now has optional spatial directional
AA, eye-local taps and per-view bitmask. Actual5-case GPU oracle passes; not TAAU
or recovery of absent thin geometry. Defaults checked, respect persisted choices.

Spatial upscale candidate: `docs/spatial-upscale.md`. Shared blit factory emits
a separate Catmull-Rom module; browser demand-compiles it at reduced resolution.
HDR extrema clamp, actual horizontal view split, display transfer once; no new
history or framebuffer. Drain compilation on disposal. Actual WebGPU synthetic
HDR/split/impulse checks pass; native integration and matched FPS/quality remain
open. Do not label this temporal superresolution or geometry antialiasing.

Repository entry points: `shaders/webgpu/ray-lens.js`, `ray-finish-tone.js`,
`ray-pro-gbuffer.js`, `post.js`; `rhi/webgpu-frame-targets.js`,
`rhi/webgpu.js`; `env/browser/app.js`; native counterparts in `native/src/gfx/`.
Shader filenames without a directory are under `shaders/webgpu/`.
Feature routing and acceptance boundaries: `skills/feature-map.md`.

## Establish The Signal Contract

Before editing an effect, trace the signal from primary ray to presentation.
Write down color space, exposure, tone/gamma state, depth encoding, render and
display resolution, jitter, velocity convention, and ownership of previous data.
Check the exact projection used by both ray and raster character passes.

Scene, post output and both history textures are now `rgba16float` linear,
with exposure applied before post. Display transfer runs in shared blit after
motion blur/history; native reduced-canvas composition must not transfer again.
History still blends at the same pixel with eligibility masks, not full
reprojection. Check `docs/motion-vector-contract.md` and current code before
assuming runtime acceptance: the HDR migration is not yet a proven visual or
performance milestone.

Motion vectors are current-minus-previous UV in render pixels, including posed
character and sphere motion. Strength 1 means a centered 180-degree shutter:
endpoints at +/- velocity * 0.25. Velocity tiles use log-depth, never raw meters
in half-float. Test silhouette coverage AND integrated excess radiance against
a temporal reference; a visible trail can still multiply energy or fail to
attenuate a moving foreground center.

## Temporal Changes

1. Define history validity for camera cuts, scene/material/light changes, resize,
   render scale, origin rebasing, and mode changes.
2. Include camera and moving/skinned object motion when correspondence matters.
   Preserve previous transforms/pose; camera motion alone is insufficient.
3. Reproject with consistent motion units and jitter handling. Reject occlusions
   and newly exposed surfaces using appropriate depth/normal/identity checks.
4. Accumulate radiance in linear space before display mapping when estimating
   transport. Choose precision and range intentionally, not by effect name.
5. Test stationary convergence and animated disocclusion separately. A stable
   still image can hide ghosting during motion.

## Optics And Reconstruction

- Keep focal length, aperture/f-number, sensor size, focus distance, and world
  units explicit. Compare near/far CoC sign and in-focus sharpness.
- DOF must respect foreground silhouettes and not smear background through them.
- Validate motion blur with camera-only movement and a moving character under
  a stationary camera. Tie blur length to a defined shutter interval.
- The baseline frame-generation branch reuses/shifts an earlier frame; it is
  not motion-compensated object interpolation. Report rendered and presented
  frame rates separately.
- For MetalFX, consult official documentation for the selected API/platform.
  Define color, depth, motion-vector direction/scale, jitter, exposure and reset
  inputs before native interop. Temporal and spatial upscaling have different
  input and pass-order requirements.

Validate optics/temporal effects with reconstruction disabled first, then test
their combination. Capture a short deterministic motion sequence, not only a
single screenshot, and check real GPU frame time where available.

## Coverage And Minification

World speed alone cannot determine blur: distant objects may barely move on
screen. Preserve projected displacement, object identity, previous posed vertices
and stereo/reduced-canvas view rectangles. Vector correctness is separate from
shutter-energy and temporal-reference acceptance.
AA needs subpixel geometry coverage AND texture footprint filtering. Mipmaps
cannot repair orbital ribs breaking into dots. Read
`docs/antialiasing-audit-2026-10-01.md` and `docs/aa-resolve-review-notes.md`.
Previous full-transport AA mega-entrypoints were expensive and unaccepted;
require compile/runtime cost gates before repeating those experiments.
