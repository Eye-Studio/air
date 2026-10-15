---
name: air-light-transport
description: "Implement or debug lighting, real character shadows, analytic area-light visibility, reflections, refraction, intersections, and ray/path transport in Eye-Studio/air WGSL shaders."
---

# Air Light Transport

Indexed glass compose: docs/glass-stored-compose-2026-10-16.md. Generate storage
access helpers from unchanged value oracles, not full3024B continuation values.
Keep ABI, arithmetic/branch/addition order and tile-local indices. Test both
outer and leg helpers; one-leg/zero-glow fixtures miss glint/parent-index bugs.
Actual Vulkan370tiled +370rich cases and omission negatives pass. Native Orbit
GPU72.62->41.70ms, still overbudget; web/M4/DX12 delivery remains unverified.

Native source alignment: docs/native-orbital-promotion-2026-10-16.md. Primary
native reads primary shaders, not the selected browser worktree. Eleven orbital
functions and three rebased-medium policy calls were promoted without copying
water/native WIP. Actual primary-source DX12/Vulkan numeric checks pass; no
native rendered-image/FPS or shipped parity claim. Preserve authored radius
loader dependencies when eventually replacing primary's existing125m literal.

Orbital wall precision: docs/orbital-wall-precision-2026-10-16.md. Test torus
interior sign from ray-parameter FMA gaps and rationalized section sagitta,
not rounded profile length. Horizontal sections use stable circle roots with
rebased/rationalized discriminants; sign residual magnitudes are NOT distances.
Actual198query cases pass DX12/Vulkan; old-length/no-planar/naive-disc negatives
fail. Rendered scene/FPS and nonhorizontal near-cap coverage remain separate.

Orbital footprint verification: docs/orbital-footprint-grid-2026-10-16.md.
Production tangent-plane ray-cone footprint matches independent perturbed-ray
arc differences in112cases on DX12/Vulkan. No-projection negative fails.
This is numeric evidence, not secondary differential propagation or scene/FPS
acceptance. The bounded Cursor review timed out without a report; no retry.

Orbital far ribs: docs/orbital-distant-rib-filter.md, selected991dc66 (not public).
Use energy-preserving periodic beam coverage over grazing-aware arc footprint,
not peak-only Gaussian widening. Camera medium uses rebased cross section, not
92percent radius. Actual GPU helper oracle passes; full-scene optics still open.

Hard oval regression: docs/line-cutoff-regression-2026-10-15.md routes selected
eb7826e. Never cull geometric irradiance before multiplying HDR emission:
small weights can be visible. Ray/raster must retain continuous weak tails.
Prior image equality missed this actual defect; inspect physical boundaries too.

Line source/receiver units: selected branch codex/scene-demand-20261015,
docs/line-light-radiometry.md in .air-agents/releases/ground-ui-20261013.
Emission is radiance, diffuse includes projected2r/pi with a one-lamp bound;
Lab migration preserves far-field brightness and converts raster proxy units.
Finite-line approximation, not exact cylinder solid angle. Actual browser
image/console passed; native visual and thin-fixture AA remain open.

Actual line candidate failed D3D collector creation (E_OUTOFMEMORY), despite
complete Naga checks: `docs/line-gpu-and-pass-capacity-2026-10-14.md`.
Do not admit or claim numerical parity. Canonical character line 'Analytic'
helper is actually FIVE point-ray samples: true continuous visibility is still
an open user requirement. Planned character stage must preserve existing math
without claiming to solve that correctness gate or silently simplifying it.

Line query SOURCE candidate: `docs/stage-private-state-and-line-queries-2026-10-14.md`.
Dynamic four-leaf/light/three-sample jobs, canonical64B root and exact local
line/character/RGB collector; no light cap or continuation ABI change. Not
registered/admitted: dynamic host allocation/device bounds/zero-light/reuse/GPU
oracle/image/FPS remain open. Do not confuse sampling planetary occlusion with
replacing analytic line-emitter shadows by point lamps.

Selected headlamp Pro admission: `docs/headlamp-pro-admission-2026-10-14.md`.
Reset plus four sequential visibility waves preserve current-entry cache and
min/max; shared kernel, independent solar/headlamp limits and full-family off
bypass only after producer reset. Static production bindings remain strict;
source-derived fixture bindings are not production admission. Tests/build pass,
actual new game GPU/performance acceptance pending. Do not claim native parity.

Empty glass tile admission: `docs/glass-tile-activity-gpu-2026-10-14.md`.
Prepare+compose remain; skip entire shared job chains only after fresh markers.
NaN is active; stale requested jobs make producer-only skipping invalid. GPU
activity mechanism passes, actual renderer admission/image/FPS still open.

Surface-media specialization: `docs/surface-media-specialization-2026-10-14.md`.
Keep exact camera0/solar2..13/cloud14..19 branches and current-frame cache order;
reject unknown prefix/inter-branch behavior. Existing surfaceMediaQueries Pro
now requires strict domain certification. Actual GPU active-cloud16-job witness
passes exact original pixel/semantic-record/whole-scratch parity; analytic body
geometry is not DEM/image/FPS proof. Full game queue now live, not idle QA.

Current headlamp entry GPU proof and family host limits:
docs/headlamp-entry-gpu-and-compact-frame-2026-10-14.md. Controlled11checksPASS
does not prove real terrain or FPS. Solar and headlamp slot limits are separate;
headlamp off requires the complete contiguous family after prepare resets.

Direct headlamp closure candidate: docs/direct-headlamp-shared-candidate-2026-10-14.md.
Sequential four-wave min/max/cache semantics and exact tail guards are required.
Solar slot pruning must not prune the headlamp family; whole-family off bypass
requires current direct-prepare resets. Source/Naga proof is not GPU admission.

Current compact direct route: docs/compact-query-host-admission-2026-10-14.md.
Batching/root contracts: docs/body-query-batching-2026-10-14.md. Preserve active
tail, guarded consumers and private-stack reset. Batched Pro admission is now
implemented; compact direct admission is strict default-off and its live game
queue must finish before frame/image acceptance. Historical live7eca claims
below are not current state. Source stack size is not measured driver cost.

Inactive-hit bypass: docs/inactive-body-hit-bypass-2026-10-14.md. Shared48B root
can preserve inactive hit memory ONLY with guarded hit.x consumers; unknown other
fields/aggregate readers reject. NaN request inactive, positive infinity active.
Exact active math/ABI remains; this saves loads/stores, NOT dense invocations.
Grid/linear glass GPU13checks each PASS; all-owner scene/FPS/native gates separate.

Glass common sky adapter: docs/glass-shared-sky-2026-10-14.md. Camera root is
unconditionally enabled after existing admission, unlike secondarySkyBodyJob(0).
Solar independence depends on ONLY cached slot0. Preserve three legs/12leaves,
full13-slot capacity and all14 camera reset values. Source/Naga is not GPU proof.

Shared specular host now derives requested producer from existing specular stages
option, forwards via manifest and rejects missing invocation-cache metadata.
Controlled GPU proof remains scoped; actual new game pipeline/fullwarm/image/
physical blockers/native/default/public OPEN. Same liveb346 queue must drain
before reload. See specular-requested-solar reference for latest host gates.

Specular actual-entry GPU oracle now PASS5frames/11checks NVIDIA, exact caches
and body counts/local work reduced; omitted producer rejects960values/8counts.
Ordinary reflected receivers suppress cloud query, planetary water receivers
admit it: never reuse direct planetary-only optical expectations. Shared QA page
direct regression16PASS. Host integration/full images/physical blockers/FPS still
OPEN; see specular-requested-solar reference, not older pending oracle paragraphs.

Specular requested producer opt-in: docs/specular-requested-solar-2026-10-13.md.
Strict false-by-default builder capability changes only solarBody module. Cache
is invocation-local: initialize all12 to1 and write each result before next slot.
Do NOT advertise this as global reset certification. Exact entry/unaffected
modules/tiled Naga pass; actual-entry controlledGPU now passes. Host integration,
physical blockers/image/FPS/native/public gates still OPEN.

Common requested solar routing now lives in createRayRequestedSolarBodyJobsWGSL:
explicit current-frame reset/sequential-cache ownership, active-boundary agreement,
one-call rewrite and collision rejection. Direct WGSL remains byte-identical
after refactoring. Glass/specular/glossy dry/wet projected modules pass Naga only;
no reflection integration/GPU/performance claim. Direct runtime now observed
46.60ms while reflections pending, target845x580; not full-quality FPS acceptance.

Requested-slot producer now integrated into selected shared solar generator
(ordinary shared switch still OFF). Only prepare modules change; active-boundary
byte agreement prevents reviewed raw-chunk/active-policy drift. Explicit false
retains canonical comparison. Actual-generator NVIDIA16checksPASS/errors[];
physical blockers/fullwarm FPS/native/default/public OPEN. See direct-solar ref.

Direct optical shared query candidate: docs/direct-solar-shared-query-2026-10-13.md.
Slots12/13 may batch only AFTER completed directional visibility; four leaves
give8 lanes with the exact48B body kernel. Reset requests before admission exits.
Sampled visibility slots0..9 remain sequential on unknown-prefix dependencies;
hard/analytic only0,10/11 inactive. StrictdefaultOFF Pro/browser admission and
controlledGPU cache/count parity now exist; no fullscene/native/FPS acceptance.
Sequential visibility candidate uses exact64B kernel/tenwaves; descriptors own
slot0..9 at32B uniform byte28, while shader sources repeat unchanged. Never
batch unknown-dependent sampled slots or use48B pool for64B visibility jobs.
Finite non-sampled f32 shadow modes now omit waves1..9 only with current reset
producer certification. Unknown uses fullschedule. Keep per-view resets for
sampled->analytic->sampled transitions. Controlled NVIDIA pruning proof passed;
old unpruned full direct149ms is not an accepted new-candidate speedup.

Primary surface media candidate: docs/surface-media-query-split-2026-10-13.md.
Use full-f32 maxDist for BOTH atmosphere/cloud job paths; slot1 sky-only query
is inactive, near cloud gate strictly>900. Preserve sequential cloud replay.
17stages reuse common geometry kernel,12adapters have no traversal closure.
Actual GPU17controlled cases match exactly, consumer querycount0; not physical
DEM/cloud noise, record/view upload, host/native admission or scene FPS proof.

Prepared specular host follow-up: docs/specular-prepared-headlamp-2026-10-13.md.
Actual producer GPU4PASS with numerical mutations rejected; selected host now
omits paired off-headlamp stages only with a strict prepared manifest certificate.
Expand depth1 precedes writable consumer depth4; finite packed-f32 intensity
controls per-view omission. Fullscene/native/public performance remains open.

Prepared specular headlamp candidate: docs/specular-prepared-headlamp-2026-10-13.md.
Opt-in reset belongs AFTER expand's whole-record store, only for admitted leaves;
dry1/wet rayCount*2 bounded by original four Z lanes. Default graph unchanged.
Explicit manifest certificate is not host admission: numeric cache/GPU/order
negatives, off/on and per-view scheduling are required before omitting stages.
No active/NaN or geometry approximation and no savings claim from producer alone.

Specular off-headlamp work: docs/specular-disabled-headlamp-2026-10-13.md.
Reset visibility/color AFTER leaf admission, guard uniform f32<=0.001 BEFORE
whole leaf load and helpers. Preserve active/NaN, ABI and line lighting. Guard
before resets leaves reused poison. Numeric cache values AND helper counters
are required; CPU controlled models are not actual shader execution. Candidate
is a shader early exit, not omitted dispatch or a measured frame improvement.
Actual GPU100controlled cases/3400words now PASS, including numeric negatives;
batch fixtures within probe256dispatch limit, don't weaken the probe guard.
Physical fullscene/image/FPS/native admission remains separate.

Absent specular solar body: docs/specular-absent-body-2026-10-13.md. Strict
radius<0.5 exit follows neutral12visibility/2hit reset; next hit stage inherits
reset. Preserve0.5/NaN and active planet/local shadows. Numeric oracle needs job
counters as well as cache values: absent helper outputs alone hide wasted work.
CPU Naga/source validation is not actual GPU/browser/native acceptance.

Disabled direct headlamp: docs/direct-headlamp-off-2026-10-13.md. Prepare resets
all16 neutral caches AFTER descendant stores, then explicit manifest/host f32
contract permits omitting off stage. Active finite-domain unknowns remain intact.
Do not skip a stage just because its consumers currently ignore stale storage;
reactivation and partial/mode transitions need actual-entry numerical evidence.

Absent direct body: docs/direct-absent-body-2026-10-13.md. Solar reset precedes
strict radius<0.5 early exit; sky still writes20 neutral hits. Fixed valid solar
range permits visibility1, but headlamp invalid ranges remain unknown BEFORE
body absence. Preserve error ordering, prior caches and active local shadows.

Visibility foundation: docs/transport-runtime-regression-2026-10-13.md.64B
jobs preserve exact canonical shadow visibility/min-max/unknown-1, not closest
hit substitution. Producer sequential dependencies require proof before batch
parallelization. Foundation GPU tests are controlled, production admission OPEN.

Glossy shared sky: docs/glossy-shared-body-host-2026-10-13.md. Six samples *
four leaves; camera collection must precede thirteen solar jobs per leaf.
Reset all inactive requests before sample/leaf exits; assert slot0-only job
dependency. Actual-entry controlled GPU checks include sample mapping AND
query counts, not just final cache values. Real scenes remain a distinct gate.

Specular shared sky: docs/specular-shared-body-host-2026-10-13.md. Camera
prepare/query/collect precedes solar; four leaves own13solar jobs each.
Guard sole slot0 dependency before parallel requests, reset inactive requests
before exits. Preserve exact original rays/policies and11unchanged modules.
Controlled cache AND query-count GPU oracle is not physical scene acceptance.

Indirect shared jobs: docs/indirect-shared-body-host-2026-10-13.md. Camera4 ->
collect -> solar52 -> collect; permit parallel solar only with slot0 sole cache
dependency. Reset disabled requests before early exits, preserve exact rays,
distances and14slot policies. Kernel shared by aliases; controlled GPU reuse
is not physical full-scene acceptance. Specific capability defaultOFF.

Shared geometry jobs: docs/shared-body-query-kernel-2026-10-13.md. Keep canonical
intersectGravityBody exact, request bias/rebase/normalization caller-owned.
Strict enable>.5, reset disabled hit, preserve ro/rd, bound products first.
Candidate common kernel is NOT admitted; dependency-preserving producers and
consumers must precede measured whole-scene compile/performance claims.

Indirect host admission: docs/indirect-host-integration-2026-10-13.md. Fixed9
shared graph is now opt-in host-integrated; defaultOFF. Canonical factory must
never select fused diagnostic radiance. Original diffuse-sky/seed/ray policies
unchanged. All9export hashes match pipeline evidence, not runtime/FPS proof.

Indirect: docs/indirect-query-stages-2026-10-13.md. Fused secondary radiance
exceeds6GiB; split solar visibility/color and diffuse sky/body jobs. Diffuse
sky is atmosphere.rgb, not getSkyColor. Keep four rays, sequential sum, seeds,
gates/alpha exact; cached helper inverse-policy and GPU checks required.
Candidate9pipelines PASS, no host/runtime admission yet.

Center query: docs/glossy-center-query-2026-10-13.md. Guard original expansion
prefix before deriving one-sample result; keep thresholds/water/Fresnel exact.
Full center pipeline17.848s/.961GB now passes, not practical total startup/FPS.

Glossy local: docs/glossy-local-stages-2026-10-13.md. Shared headlamp/line jobs
and secondary sky caches remove traversal from final lighting(.047s). All16
full modules compile; center44.5s still heavy. Preserve lineBodyJobs:true and
single identical solar/sky optical helper; this is not a new lamp shadow model.

Glossy solar: docs/glossy-solar-stages-2026-10-13.md. Reuse supplied-results
solar math/body jobs, preserve water/ordinary policy and sequential12slots.
Three real pipelines PASS does not fix local/sky lighting. DefaultOFF,
native/physical/browser/frame gates OPEN.

Glossy child staging: docs/glossy-water-child-stages-2026-10-13.md. Initial
water selector and terminal child resolver are separate roots, each~16s/<1GB
diagnostic compile. Preserve queued medium/weight/travel and disabled TIR job.
Complete glossy lighting still exceeded6GiB; split solar/local/sky next, never
claim complete graph acceptance from successful water geometry stages.

Glossy sample/water boundary: docs/glossy-sample-water-stages-2026-10-13.md.
Candidate separates primary reflection traces from water secondary geometry,
preserving adaptive blur/Fresnel/TIR/terminal weights. Query call dedup alone
still exceeded6GiB; actual extra water stage compiles but56.8s/3.2GB remains
too heavy. Numeric function equivalence is not physical full-scene acceptance.

Specular host/storage gates: docs/specular-host-storage-2026-10-13.md.
Candidate actual nine-entry cache/RGB GPU reuse passes with29 negative witnesses;
controlled callbacks, not physical transport. Dry waterTransport specialization
preserves ordinary expansion and rejects unexpected water diagnostically.
Host hardware/browser/native acceptance remains open; do not enable by default.

Specular local: docs/specular-local-radiance-2026-10-13.md. Exact shared
headlamp/line/sky caches, sky camera/solar body stages, z4/+512B/full1856.
Line MUST use existing lineBodyJobs:true to avoid nested-query compile blowup;
not a new analytic lamp-shadow model. Preserve water/ordinary flag differences,
error priority and water attenuation. Source13/helperGPU50 PASS; entryreuse OPEN.

Specular solar: docs/specular-solar-boundary-2026-10-13.md. SPECULAR-specific
host flags; direct/glass flags must not admit new stages. Preserve differing
water/ordinary admission/shadow policy, z4 leaves and12+2 sequential slots.
Opt-in cache/query/color split; local/sky still fused, entryreuse/image OPEN.

Finite media queries: docs/glass-finite-media-queries-2026-10-13.md.
Use actual finite maxDist in all12 sample origins, not sky maxDist=-1.
Camera reset14 ->solar2..13 ->supplied-hit integration ->compose; z3/+192B.
HelperGPU10/source6 and full Vulkan pass; actual-entry reuse/host gates OPEN.

Path atmosphere: docs/glass-path-atmosphere-2026-10-13.md. Cache original
integrateAtmosphere vec4 perparent, preserve skip/apply/gravity/path<50 gates
and exact color*(1-alpha)+scatter. Separate camera/sun roots next; finite
parent.pathDist must clip job sample origins identically to integration.
Source19/controlGPU180words PASS; real media startup still63s/unaccepted.

Directional solar cache: docs/solar-directional-cache-2026-10-13.md. Cache final
local visibility after12 slots; hit/color consumers must have no local shadow
closure, preserve unknown/emission/main-shadow policy. Scalar uses padding248;
5520B unchanged. Helper120GPU and entry1368word reuse PASS; flagOFF, full query
pipelines/native/image/frame acceptance OPEN. Do not confuse preceding live
31c6429466 solar pipeline completions with this new cache.

Glass solar cached queries: docs/glass-solar-query-boundary-2026-10-13.md.
Keep12 visibility slots sequential, then2 hits; reset before admission, preserve
fullShade/main-shadow, water and unknown policies. Reuse shared primary source
derivation. Actual-entry GPU poison/reuse plus4 negatives PASS; selected browser
enabled after full Vulkan checks. Host image/native parity remain OPEN.

Secondary sky: docs/secondary-sky-query-boundary-2026-10-13.md. Reuse primary
slots0..13 and supplied optical/atmosphere math, omit primary clouds only because
secondary allowClouds=0. Reset14, camera hit before sample jobs, exact double
bias/f32 metre domains and water SKY priority. Actual helperGPU10 plus entry
1224word reuse/4 numeric negatives pass; real host/frame transport remains OPEN.

Radiance caches: docs/glass-radiance-boundaries-2026-10-13.md. Headlamp RGB plus
typed error, sky before attenuation; preserve emission/error/addition order and
water SKY priority versus unknown Hit. Controlled22+48 GPU cases pass, not full
production scratch/images. Reflection/media/indirect still have fused queries.

Lighting lanes: docs/lighting-leaf-schedule-2026-10-13.md. Independent gid.z
ownership preserves leaf storage in controlled GPU tests, but full glassLighting
still exceeded120s compile: isolated, NOT an accepted startup fix. Preserve
serial dependent query work and full shading; no production promotion from
ownership tests alone.

Reflection preparation boundary: docs/glass-reflection-prepare-2026-10-13.md.
Resolve the stored reflection ray after transmission preparation and before
expansion. Keep unresolved-miss policy, original ray/weights and exact primitive
hit/path/fullShade ownership; nested compositions retain complete resolution.

Glass expansion scheduling: docs/glass-expand-scheduling-2026-10-13.md.
Independent parents may use gid.z3; keep continuationExpand and its internal
dependent ray sequence unchanged. Never parallelize dependent ray segments
as if independent. Exact store fixtures are not complete optics/perf acceptance.

Sequential glass query candidate: docs/glass-segment-callsite-2026-10-13.md.
One transmission wall/behind scene callsite, preserve skipRing/order and updated
exit ray; inside skipswall. Actual frozen-branch GPU agreement is not final
optics/image/compile acceptance. Reflection still has another query callsite.

Headlamp scheduling: docs/headlamp-leaf-dispatch-2026-10-12.md. Leaves are
independent gid.z4; slots inside each leaf are NOT independent because prior
unknown visibility gates later queries. Reset each leaf before guards; preserve
finite original planetary query domains. Numeric GPU gate != final frame timing.

Dynamic buffered line queries: docs/line-visibility-jobs-2026-10-12.md. Actual
receiver/emitter/radius buffers, separate light-bin caches, cooperative realmesh
union and epochcheckedtypedresult. Sixpose/framepairs/three cacheidentity negatives
pass. Radiusregularization != finite tube integration; renderer shading notwired.

Shared supplied character consumer: docs/line-character-consumer-boundary-2026-10-12.md.
Clone authoritative line irradiance with perreceiver/perlamp explicitvisibility;
plain/body-cache variants preserve all other math/modes. Invalidcache ->unknown
before zero multiplication ONLY insideanalyticshadowbranch. Actual30cases/four
numericnegatives pass; no productionjob/ABI wiring or all-occluder/tube acceptance.

Cooperative line diagnostic: docs/continuous-line-cooperative-cache-2026-10-12.md.
One receiver/workgroup, contiguous disjoint frontier ranges, local intervalunion,
unconditional barrier and leaderunion. Pre-scan ALL lane overflow before full
coverage. Actual floor3-6/curved4-7ms vs serialcurved19-27ms,1MiB+8224Bshared.
Tolerance2e-6 notbitexact, zero-width only, no activegame/fullframe acceptance.

BVH-frontier diagnostic: docs/continuous-line-frontier-cache-2026-10-12.md.
Cache disjoint small original subtrees, preserve preorder/escape and real
triangle intervals. 128 private intervals avoid observed costly subdivision;
overflow still full BVH. Actual1 MiB capacity validated; floor4-7ms but curved
18-27ms per4096points, NOT production-worthy. Do not enable or drop fidelity.

General angular admission diagnostic: docs/continuous-line-angular-cache-2026-10-12.md.
Cache conservative angular-wedge LEAF indices around any emitter; recheck exact
receiver fan before real triangle interval union. Axial/overflow use full BVH.
Full floor/tilted/curved-rotated GPU cases pass 2e-6, not bit exact. 32 MiB/light,
10-28 ms floor and slower curved idle: NOT lightweight or active integration.
Do not enable before finite-tube, all-occluder and complete frame gates.

Affine row coefficients REJECTED: docs/continuous-line-coefficients-2026-10-12.md.
Primitive192cases pass but fullmesh419mismatches/max9.12e-5 and slower57ms.
Real-number equivalence does not preserve f32 shared-edge/threshold behavior.
Keep prior index-cache baseline, do NOT loosen2e-6 gate or enable coefficients.
Unrolled vertices avoid observed Vulkan pipeline crash; no proved root cause.

Shared-plane diagnostic: docs/continuous-line-plane-cache-2026-10-12.md.
Actualmesh rows share conservative candidates; plane/private overflow use full
BVH.64private intervals reduce fallback and some GPUcost, tolerance agreement
NOTbitexact. Still27/35/11ms, fixtureonly, no active integration. General angular
slab admission, actualintersection preprocessing, finite tube/multioccluder
irradiance and fullframe acceptance remain required; never nearest-row lookup.

Rejected clip exits: docs/continuous-line-clip-2026-10-12.md. Actual300current+
300candidate GPUcases and fullpose12288bits agree, but combinedcandidate slower
in allposes; removed from production, archiveddiagnosticfixture only. Do not
assume fewer shader arithmetic operations reduce GPU time. Historical edge/bin
negative docs now canonical; preserve their precision/performance caveats.

Stable emitter weight: docs/continuous-line-weight-2026-10-12.md. Scaled atan2
identity retains span separately; old subtraction falsely clears distant blocked
lamps. Actual13GPUcases with zero absolute floor and fullcoverage regression pass.
Extreme-ratio underflow/f32input loss/visibility1e-20floor remain open; continuous
path still dormant. This repairs math, NOT active sampled shadows or frame cost.

Full-mesh fan benchmark: docs/continuous-line-shadow-fan-2026-10-12.md. Prepared
query planes/full-union early exit preserve baseline12288 posed GPU values, but
33.61-41.88ms/4096 receivers is too expensive: dormant, NOT enabled/accepted.
Preserve guarded normalization; later weight repair supersedes atan-difference
cancellation finding, NOT all numerical limits. Require robust finite-tube
transport and whole-frame acceptance, not
point-sampling or primitive silhouette shortcuts.

Continuous line shadows: docs/continuous-line-shadow-audit-2026-10-12.md.
Active Analytic character path still averages five rays; staged consumers share
it. Union blocked emitter intervals ACROSS occluders, not independent fractions.
Dormant full-mesh and edge experiments are too costly or disagree with reference;
do not enable them blindly. Centerline coverage != finite tube area integration.
This audit changes no shader and does not accept a visual/performance fix.

Glass line stage: docs/glass-line-stage-2026-10-12.md. Shared uncapped emitter
producer, glass flags and prior headlamp gate, RGB cache at208, Atlas7/3600B.
Negative headlamp ordering and negative line sentinel remain in shared consumer;
water composition unchanged.52fullNaga +controlled9caller cases pass. Controlled
actual tiled solar/headlamp/line/light2352-word reuse and504-color positive plus
ten radiance-only negatives now pass; preserve baseline before mutation tests.
Not full physical/grouped-RHI/image/FPS. Sky queries remain; sizes are not timings.

Glass headlamp stage: docs/glass-headlamp-stage-2026-10-12.md. Reuse shared
headlamp factories, sequential four-slot visibility, glass-selected shadow flag
and gates. Atlas6/3408B schedule/ABI agree; defaults unchanged. Return vec4f,
not an array: actual Naga24 HLSL/DXC failed array-valued returns despite Naga
and controlled Vulkan success. Full repaired DXC pipeline passes50.32s, not FPS.
Line/sky queries remain; require actual cache lifecycle and full optics evidence.
Controlled separate-dispatch reuse now passes1848-word solar/headlamp/cache
oracle plus six numeric negatives, retaining original1176-word solar variant.
It does not prove physical query/unknown optics or production grouped-RHI.

Glass solar boundary: docs/glass-solar-boundary-2026-10-12.md. Existing solar
factory derives real leaf producer and cached opaque consumer; preserve flags,
water attenuation/unknown/sentinels. Enabled3216B scratch and five-stage order
must agree in compile and dispatch. Default3024B/four stages unchanged. Ten full
Naga modules + actual controlled caller/boundary GPU complement1176-word
separate-dispatch scratch reuse. Preserve clipped-origin/tail/unused payload
oracles and four numerical mutations. This is not full physical transport,
production grouped-RHI, presented images or compile/FPS acceptance.
Lighting still owns local/sky work.

Dry glass capability: docs/glass-dry-capability-2026-10-12.md. Forward explicit
waterTransport to glass; default wet unchanged, dry expand removes secondary
water only under host admission rejection. Unexpected water marks parent AND
leaf unknown before shade. Other stages unchanged; full dry Naga and controlled
expansion GPU are not lighting compile/image/FPS acceptance.

Glass resolved-MISS reuse: docs/glass-resolved-miss-2026-10-12.md. Skip repeated
body distance only after non-unknown canonical scene MISS/radius>1m; retain
exactly1m fallback. Unknown Hit.t is a sentinel, never an optical segment.
Controlled helper/caller GPU checks are not full optical or compiler/FPS proof.

Nearest-surface prefix: docs/resident-surface-prefix-2026-10-12.md. Only after
all visible surface candidates compete, certify entire admitted weight-one
prefix plus exact local triangle MISS before skipping full body search.
Preserve endpoint/unknown/fallback semantics and separate refracted rays;
water still competes after traceOpaqueSceneEx. Atlas-off remains false.

Headlamp origin: docs/headlamp-finite-origin-2026-10-12.md. Preserve emitter disk
placement with surface direction; derive every finite query from its biased
origin to the emitter, including maxT. Guard empty endpoint interval. Generated
body jobs must use identical geometry; controlled descriptors != physical blocker
or game-image proof. softShadow remains a separate open path.

Exact shell MISS: docs/atlas-shell-miss-2026-10-12.md. Use projected XZ disk
and separate vertical hemisphere bound; after exact local MISS, EVERY certified
global shell domain must be resident core. A first-domain certificate cannot
hide a far hemisphere root. Require branch/3Dreach/second-domain mutations and
retain finite guard/hole/fade checks. Raw global unknown remains unchanged.

Finite lamp origin: docs/finite-lamp-origin-2026-10-12.md. Bias origin first,
then re-aim toward the actual emitter; finite distance must use that same origin.
Test actual off-axis and endpoint blockers, independent character/sample paths,
and both near guards with numeric mutations. Headlamp/softShadow remain open.
Measured stage prefix points toward atmosphere/sky queries; truncated query
sums are not whole-frame costs or proof that lamp shaders dominate.

Finite local-light prefix: docs/atlas-finite-light-prefix-2026-10-12.md.
Only after admission and exact local blocker test, a whole finite interval in
the guarded union core can be certified clear. Raw global status2 is unchanged;
holes/fades/guard strips and planet-length rays must not get this shortcut.

Atlas inner-prefix proof: docs/atlas-inner-prefix-2026-10-12.md. Guarded
midpoint ball must fit wholly within the exposed union boundary's weight-one
region and positive hemisphere. Same frame/epoch admission precedes reuse;
global errors/status/budget unchanged. Real shallow2m reproduces old unknown.

Collector prefix: docs/directional-collector-prefix-2026-10-12.md. Capture-only
early return is safe because scalar collect result is ignored; preceding unknown
must still stop future jobs. Actual65vs120 predicate calls is NOT fewer rays/FPS.
Loaded181459 finally frames but magenta unknown world/GPU270ms: fix real query
contracts/bounds, never replace unknown with clear or hide diagnostic color.

Solar root split: docs/solar-body-split-2026-10-12.md. Visibility and physical
surface hit algorithms are NOT interchangeable; split pass preserves both.
Actual33 job cases preserve prior unknown; hit-only constant prior must reject.
Full1344B controlled3822-word reuse is not real optical geometry/radiance proof.

Single-site line producer: docs/line-body-jobs-2026-10-12.md. Cache3 resets for
every dynamic emitter, all sampled jobs evaluated even after unknown. Actual
distinct-emitter GPU and wrong-emitter mutation are required, not just identical
lamps. DXC50s versus525s is compile improvement only, not FPS acceptance.

Headlamp cache lifecycle/host: docs/local-lighting-host-2026-10-12.md.
Actual226-word entry proof uses controlled jobs/root, separate from real36
guarded jobs. Constant-prior mutation must fail; unknown never becomes clear.
Line producer DXC525s proves compilation, NOT practical startup; next collect
cache3 per emitter with one root site, retaining all three sampled evaluations.

Dynamic line RGB staging: docs/line-lighting-stage-2026-10-12.md. Preserve exact
shadeLineLights loop/count and first-negative exit; no fixed eight-emitter cap.
Skip line producer after prior unknown headlamp, but keep consumer magenta order.
Actual40 color/call-count GPU uses controlled optical callbacks, not full scene.

Local emitter staging: docs/local-emitter-staging-2026-10-12.md. Line cache3
maps q0/q1/q2 independently; closest uses0. Unknown sampled query does not stop
the other two. Actual45-case GPU and four wrong-slot negatives close the initial
equal-q0/q2 fixture hole. Guarded headlamp36 proves jobs only, not full shading.
Optional1280B headlamp root producer passes Naga/DXC; newer1344B atlas host and
controlled lifecycle now exist. Real full transport/epoch/runtime remain OPEN.

Headlamp body boundary: docs/headlamp-body-boundary-2026-10-12.md. Preserve
finite ray domains/origins,4sample/cache mapping, local blocker and unknown
order. Never name cache parameter bodyVisibility in same scope as original
analytic scalar; actual GPU caught that collision despite text tests. Collector
must reset every descriptor/invalid slot; guarded stage integration remains OPEN.

Solar body root stage: docs/solar-body-stage-2026-10-12.md. Sequential jobs must
use actual earlier visibility, including unknown; cloud caller normal*8 and
helper radial bias both remain. Optical query precedes shell exit. Actual root
controlled33-case GPU passes, not real terrain or complete game acceptance.

Directional supplied-query boundary: docs/directional-body-boundary-2026-10-12.md.
Preserve three mode callsites and local blocker order; job collector private
state resets per query and must not reenter. Supply actual prior visibility,
never replace unknown with clear. Controlled21-case GPU is not game integration.

Solar shading partition: docs/solar-lighting-staged-2026-10-12.md. Extract from
authoritative shadeInternal; RGB payload plus explicit error flag preserves
unknown visibility before night attenuation. Keep emission/local-light early
returns and original cloud/solar multiplication. Controlled numeric comparison
does not close real terrain/area shadows, tile lifecycle, game image or FPS.

Exact solar query boundary: docs/solar-query-boundary-2026-10-12.md. Generate
WithBodyHit helpers from authoritative math, leave original wrappers unchanged.
Sun-camera double bias and cloud +4/+6 caller offsets precede helper bias;
do not collapse rays. Diagnostic compilation is not staged game acceptance.

Invocation-private traversal: docs/atlas-private-traversal-2026-10-12.md.
Keep all ray arithmetic/budgets/statuses; reseed scratch per query and forbid
callback reentry. Failed compiler experiments must not remove real occlusion.

Sky camera-ray reuse: docs/sky-body-reuse-2026-10-12.md. Reuse only identical
origin/direction/frame; preserve wrapper early exits and separate solar queries.
Frozen historical fixture sources must not track current source refactors.
Math regression PASS is not browser startup/image/FPS acceptance.

Direct capability specialization: docs/direct-water-specialization-2026-10-12.md.
Never disable water quality globally to fix compilation. Absent-water scene
variant removes prepare water expansion only; default wet byte baseline retained.
Sky still traces body and sun visibility; cold startup remains slow in actual
browser. Phase/source evidence is not warm-frame performance acceptance.

Selected main atlas field routing: docs/planet-atlas-game-2026-10-11.md.
Opt-in shader variant uses union boundary gradients/per-interval rates and
GPU frame readiness; exact-local DDA competes only on the full-weight union
interior. Main normal/primary/shadow must use this same field, never a proxy.
Ordinary mode1 variant remains unchanged; visual/performance acceptance OPEN.

Optional atlas batches: docs/planet-atlas-batch-2026-10-11.md.
Shared camera plus32B ray offsets/domains,64-thread dispatch and independent
typed outputs; grazing stays unknown. Budget origin ADDITION error as well as
packing displacement; cancelling large frames cannot silently clear/move roots.
Per-invocation metadata caching requires immutable source/config and ordered
admission. Not game/finite-area analytic visibility or formal arithmetic proof.

Optional paired multi-patch queries: docs/planet-atlas-query-2026-10-11.md.
Same field for root/normal/visibility; per-node signed-boundary rate enclosure
must span the WHOLE segment, not endpoints. Grazing unknown stays -1 visibility.

Optional leased union field: docs/planet-atlas-admission-2026-10-11.md.
One-time full metadata/payload/seam checks, per-query epoch/source marker gate.
Never use unchecked admitted helper without matching lease; roots/shadows OPEN.

Optional union field: docs/planet-atlas-gpu-field-2026-10-11.md. Shared triangle
and exposed-boundary fade, invalid weight -1 even outside/antipodal. Strict
finite bit guards; global mode1 still rejects atlas. Root/shadow admission OPEN.

Composite primary/normal/shadow routing: docs/planet-composite-root-routing-2026-10-11.md.
Single paired grid metadata, exact inner DDA and common blended exterior root;
no footprint masking/continuation of composite roots. Directional blend derivative
is proportional to |local dx|+|local dz|, not a vertical-ray cost. Whole segment
must stay outside certificate core; invalid modes validate before any clear/
local-blocked return. Scalar inherited coarse errors + local guards are not a
formal GPU error proof; enclosed composite queries unsupported, runtime gates open.

Selected continuous planet field: docs/planet-continuous-field-2026-10-11.md.
Shared terrainCompositeSignedFieldAt returns field/weight, invalid weight -1
must NOT become clear visibility. Exact runtime triangles in inner support,
smooth global exterior; query integration/GPU error enclosure still OPEN.
Segment derivative bounds are valid only outside the entire excluded core,
not across arbitrary endpoints of a nonconvex shell. Existing masks remain active.

Selected local-light terrain status: latest local section of global-relief-gpu.
Hard/sampled/analytic point/headlamp preserve1/0/-1; sampled line modes abort
unknown before averages. Character known0 and headlamp analytic exact0 must win
over body-1. Irradiance vec3(-1) is an internal sentinel, never physical radiance;
propagate it before material/energy weights. Vulkan15records/3numeric negatives
pass, controlled geometry not scene acceptance. Analytic line body still OPEN;
do not confuse scalar center visibility with finite-area analytic integration.

Selected directional global visibility: latest section of global-relief-gpu
reference. gravityBodyShadowVisibility is tri-state1/0/-1 and bounded; any local
blocker before light suffices. Never average unknown. Solar1e20 must be enclosed
to whole supported body reach, not handed to the1e8 kernel or arbitrarily cut.
Mask entire root bracket with projected segment bounds, not sampled points.
Vulkan11query/12directional/5mask witnesses + numerical negatives pass, conditional
guards not formal certificate. Local/sky/atmosphere wrappers remain OPEN P1.

Selected global terrain secondary protocol: latest nonwater section of
docs/global-relief-gpu-2026-10-11.md. Negative isGravityBody is unknown, not sky.
Keep Hit/interval through glass expansion and specular/glossy terminals; skip
re-resolution/atmosphere for typed unknown. Five Vulkan terminal witnesses and
broken-guard numeric negative pass, not prepare/storage/game visual acceptance.
Scalar shadow/sky/atmosphere/cloud wrappers remain OPEN: use explicit bounded
visibility status, never replace uncertainty with presumed blocked or clear.

Selected-only resolved-miss witness: docs/glass-resolved-miss-2026-10-11.md.
Named producer provenance reuses only negative prepared transmissions; real
GPU six-policy positive and broken-provenance negative verified. Primary
runtime not integrated, world image/FPS/native parity still OPEN.

Open-world cloud requirements: docs/planetary-cloud-contract-2026-10-11.md.
Below/inside/above/orbit share density, solar transmittance, sky irradiance and
matching ground shadows. Current simplified cloud shader is not acceptance.

Selected full character surfaces: docs/character-full-surface-2026-10-11.md.
Detailed closest BVH t/barycentric/triangleID, exact shared material equations,
scalar shadows pinned unchanged. GPU all-triangle oracle PASS; gameplay/actual
GPU producer material graph/performance/native runtime still OPEN.

Actual GPU pose -> full BVH/shared ray witness:
docs/character-geometry-refit-2026-10-11.md. All94,800triangles/two point emitters,
not proxies; optional GPU-stage admission verified, not finite-area/game/FPS.

Consumed direct-base candidate: docs/direct-base-consumed-stores-2026-10-10.md.
Selected-only nonwater12f32/waterfull160B/ABI816, Vulkan poison/3negative and
paired shaded/status/medium240000pixels RGBexact. Grouped9.31->9.24ms tiny:
meaningful FPS/M4/production stillopen, do not repeat micro-store experiments.

Live direct stage diagnosis: docs/direct-live-stage-audit-2026-10-10.md.
Selected-only shared UI/idle RHI override preserves all commands/quality;
full992PASS(oneGPUskip), actual grouped/split/return9.44/9.18/9.31ms/errors[].
Prepare1.57/light2.49/compose0.39ms; not frozen-image/M4 gain, grouped default.

Marker-only glass production delta now published independently as ea06dff4:
`docs/performance-release-delivery-2026-10-10.md`. Public full Lake startup and
front exterior/black visor/errors pass, but GPU12.39ms exceeds10ms; specular
5.31ms is next observed bottleneck. Night QA/private speedups are different
views, not public/M4/allscene speedup claims. Primary runtime remains unchanged.

Selected private36771106 inactive glass marker stores:
`docs/glass-marker-stores-2026-10-10.md`. Exact active optics/fullbase/ABI kept;
inactive marker only, consumers guard before reads. Poison/reuse GPU positive
and negative pass. Paired night GPU8.65->7.93-8.03/270000RGB exact; active
orbit6.68->6.16/1565592RGB exact. Not primary runtime/public/M4/native parity.

Selected exact sky visibility/live QA: docs/sky-boolean-visibility-2026-10-10.md.
Same biased ray boolean, full973/v2 GPU32/native inferred pipeline/source review
PASS; fixed night270000 RGB exact/GPU8.65ms UNCHANGED. No speedup/M4/public claim.
Next meaningful bandwidth candidate is inactive glass prepare marker-only
stores now have the selected private implementation and gates routed above.

Selected exact body boolean candidate: docs/gravity-boolean-occlusion-2026-10-10.md.
Unmasked near/far sphere roots can prove solar blockage before nearest terrain;
masked roots require original full terrain/strict ray-floor query. Distance
consumers unchanged. Actual75 GPU records/negative control pass, not scene/FPS.
Fixed Lake A/B GPU10.09ms unchanged,270000 sampled RGB channels exact/errors[];
atmosphere0.39ms does not reproduce costly night views. Keep private, not a
measured speedup. Never use this boolean for finite light bounds.

Glass inactive preload candidate: docs/glass-preload-guard-2026-10-10.md.
Actual fixed Lake split-stage baseline expand1.51ms versus prepare0.79ms.
Selected-only patch keeps complete base stores and the exact <0.5 guard, moving
it before whole-base reads; active entry bodies pinned. Full914/Naga4 pass;
actual paired diagnostic expand1.51->0.13ms/GPU10.94->9.57,781200RGB exact,
errors empty/source review passed. Not M4/default-grouped/public acceptance. Marker-only
stores are a different unimplemented experiment requiring poison/reuse controls.

Direct prepare owned-store candidate: docs/direct-stage-profile-2026-10-10.md.
Release50c37194 (initially branch837d211) writes base always, full water parent,
ordinary rayCount+leaf0; inspect selected release tree versus primary WIP.
Ordinary rayCount is required by eager select operand conversion; unused parent
fields may remain poisoned only behind the existing mode guards. Actual216tile
Vulkan ownership/oracle checks passed. Corrected seeded same-tab diagnostic
GPU11.27->10.88ms/prepare3.01->2.62,102910sampled RGB exact/errors empty;
not normal/default-grouped game, M4 or all-scene acceptance.
Do not confuse an isolated branch candidate with the current public renderer.

Boolean character BVH query: docs/character-anyhit-2026-10-10.md. Any-hit early
return retains full triangles/slab/threshold tests; distance callers stay nearest.
Actual local fixed QA GPU12.12ms/lighting3.08ms, not100Hz/M4 acceptance. Preserve
shared traversal and inspect normal/default scene gates before more experiments.

Direct compose gate: docs/direct-compose-gate-2026-10-10.md. Water-first exact
mode predicate before816B helper, nonwater still primary Beer; active water/
lighting unchanged. Actual selected216GPUcases/18tiles and ordinary-bypass
negative verified. Same-tab compose0.46->0.26-0.33ms, GPU12.85->12.71 (small,
equal p95; not a major FPS fix),54000sampled RGB exact/errors[]. Next measured
lighting3.74ms, investigate exact BVH any-hit without changing distance consumers.

Glossy compose preload candidate: docs/glossy-compose-gate-2026-10-10.md. Exact
original <0.5 guard before whole-record load; active math/output/ABI unchanged.
Actual selected compose144GPUcases and active-bypass negative verified;861host
PASS. Fixture now transplants actual compose, not handwritten duplicate. SAME-tab
A/B GPU16.32->12.85ms/compose3.54->0.13,54000sampled RGB exact/errors[]. Local fixed
QA only; no100Hz/M4/default-grouped/all-scene claim. Next measured direct group.

Glossy owned-store hypothesis: docs/glossy-owned-store-2026-10-10.md. Actual GPU
144case correctness/negative control passed, but SAME-tab glossy4.52ms unchanged.
Experimental source REMOVED: do not repeat it as a speedup. Historical optional
gpuStagePerf=glossy plus both timing flags splits only that group's stage passes;
preserve exact tile order/dependencies and refuse truncated timing aggregates.
Actual stage profile: compose3.60ms dominates, expand0.20ms; errors[],54000sampled
rear-suit/floor RGB exact. Pre-load guard and actual compose transplant completed
in the newer reference above; do not repeat the old handwritten-fixture advice.
Default quality unchanged; M4/native/other-scene acceptance remains open.

Specular color-store candidate: docs/specular-color-store-2026-10-10.md. Only
used leaf colors writable by lighting; guarded parent geometry belongs to expand.
Actual247Vulkan cases/21tiles plus negative control PASS. Seeded SAME-tab A/B
now group4.78->2.75ms/GPU17.76->15.73ms,30340sampled RGB exact/errors[]. Local
1280x720/pixelScale2, not all-scene/M4/native/full-frame bit equivalence.
Earlier raw timings were confounded by random spheres; seeded QA is mandatory.
Cold-compile audit: docs/reflection-cold-compile-audit-2026-10-10.md; dead helper
retention confirmed, pruning speedup is still a hypothesis, not implemented.

Direct color stores: docs/direct-color-store-2026-10-10.md. Lighting
owns only used leaf colors; prepare still overwrites the complete record.
Same shader, weights and mode/count bounds. Actual216Vulkan cases/18tiles and
executed negative control pass; matched lab GPU20.64->17.89-17.96ms, unchanged
image/settings/errors[]. Later audit found random spheres confound percentage;
retest with seeded QA. Local RTX only, not M4/native/all-scene acceptance.

Glass scratch optimization: docs/glass-base-store-2026-10-10.md. Prepare
owns base only; expand fully overwrites consumed parents before lighting and
compose. Keep per-tile stage ordering/guards and test poisoned scratch reuse.
Actual Vulkan370cases/24tiles and negative control verified; local lab GPU
24.31->20.64ms. Not M4, native staged parity or full-scene water acceptance.

Staged quotient accepted: docs/water-division-input-flow-2026-10-10.md. Flat
canonical boundedInput avoids observed composition crash; actual339cases/
474posterior certificatesPASS,349add/mul regression byteidentical. Same domain
and invalid/error contract. Monolithic still crashes: do NOT inline it into
wave/root code or claim otherbackends/image/FPS. Next materialized sqrt/trig.

Raw division residual: docs/water-division-residual-2026-10-10.md. Actual339
exact IEEE controls for integer estimate+first residual (Q.y=0), NOT full quotient.
Single-loop six-term residual; full/staged still driver-crash. Candidate.valid
is representation ONLY; mandatory denominator/error proof stays in Certify.
Next isolate raw Prepare-call vs direct primitive; no guessed compiler cause.

Division checkpoint: docs/water-bounded-division-2026-10-10.md. Integer restoring
estimate339bit-exact actual Vulkan; full paired posterior crashes compiler.
Float unit mantissas also differ1ULP; no float RN assumption. Next isolate
estimate+exact residual, not unchanged full run. Certificate/source/Naga does
not admit full division, roots or gameplay; independent review timed out.

Total pair uncertainty: docs/water-bounded-pair-2026-10-10.md. Actual349 raw-word
Vulkan add/mul/chain cases, supplied input error plus local representation bound.
Explicit validity; tiny bounds round UP, overflow refuses. Inputs need credible
producer bounds. Next division/sqrt (required by wind/sinc), then phase/trig.
Never convert an invalid term to vec2(0) or infer root/image/FPS acceptance.

Integer pair representation: docs/water-integer-pair-2026-10-10.md. Actual286
bit-exact Vulkan add/mul controls, high/low/validity/local error exponent on
both paths. Canonical integer accumulator, not floating TwoSum/FMA tails.
Local bound is NOT total uncertainty; propagate input error and validity before
wave/root integration. Div/sqrt/trig/original launch and scene/FPS remain open.

Integer residual foundation: docs/water-integer-residual-2026-10-10.md. Shared
exact-sign accumulator gives actual273/273 bit-exact scalar add/mul controls
on Vulkan, with explicit normal/zero/refusal domains. NOT pair/div/sqrt/trig/
wave/root acceptance. Next propagate validity through pair arithmetic; never
turn refused tails into zero residual, fabricated roots or sky.

Actual pair denial: docs/water-pair-arithmetic-failure-2026-10-10.md. Vulkan
add/mul/div/sqrt low words vanish, so paired float source is NOT a precision
fix. Staged single-term preflight now compiles, full32roots still14FAIL. Require
actual low-word arithmetic contract before more wave root variants; no native-
only flags as portability, blindbias or loosened authored close-root controls.

Materialized origin residual: docs/water-known-materialized-2026-10-10.md.
Actual GPU seed-prepared paired terms/G(0)32PASS, but full query still crashes
at expand compilation. Default production unchanged. G(0) does not test dynamic
sinc/nearest roots; next isolate one G(t) at nonzero t, not another full solver.

Origin precision experiment: docs/water-known-precision-2026-10-10.md. Paired
coefficients/phases are isolated OFF; actual Vulkan full/residual candidates
crash in nvoglv64.dll before readback despite Naga/HLSL success. Trig-only32PASS
does not certify roots. Split/materialize or reduce the reproducer next; retain
all close-root controls and original-interface provenance. No production fix.

Actual same-frame medium: docs/direct-medium-runtime-2026-10-10.md. Separate
prepare-only replay confirmed AIR0 for the real28um exhausted leaf; all1152
geometry records and original PNG/HDR/rawDirect unchanged bytewise. Field replay
puts this air launch below surface; no certified original-query bound or image
repair yet. Preserve originating-interface witness; no forced medium/skip/bias.

Analytic launch-medium evidence: docs/water-secondary-medium-capture.md.
Old staged water captures wrote inWater0 unconditionally; never infer their
medium from it. An ISOLATED diagnostic augments private leaves/packers through
existing ABI slots; production restored after source-pin failures and no scene
capture within450s. Beer remains waterPath-only. Geometry GPU checks are not
scene optics acceptance. Actual rounded endpoint/CPU field signs can disagree.

Root descendants: docs/root-water-recursive-chain.md. Strict recursiveWater
OFF requires owned gated/clipped prefix route; separate depth1..8 query/packet
scratch, bottom-up recursive joins, private live launch/shade/contribution
provenance and shared root merge. No extra Beer/weights/status5 promotion.
Host/source/Naga only; actual descendant RGB/GPU/browser/game gates remain.

Actual gated root launch: docs/root-water-gated-launch-gpu.md. Thirteen actual
pipelines retain original96B/112B/private576B query evidence, eighteen reused
bound/nearest cases; independently verify both child optics/first-step/exact
side and original witness intervals/planes. Flat axial fixture only. Recursive
child-query/join/radiance, browser ownership and game/FPS still required.

Owned gated root launch: docs/root-water-gated-launch.md. Exact live selection
authorizes one original-query launch with private576B witnesses; GPU compares
all96B selected parents, clears rejects first. Seven-slot extension shares query
library. Guarded methods/canonical encoder poison repaired after review. Host/
source/Naga only; actual signed gated GPU/child radiance/game/FPS remain open.

Actual clipped root selection: docs/water-clipped-root-gate-gpu.md. Shared
originalquery/prefixquery/proof/256pack/288pack/gate run11reuse cases both Vulkan
and SDK-DXC17accept304reject each,110snapshots byteequal for this axialflatfield.
Authored rays/receipts, no authored transport/proof/pack/FULL. Private signed
gated launch/radiance/scene remain open; do not repeat unchanged accepted stages.

Clipped nearest-water selection: docs/water-clipped-root-gate.md. Optional288B
packet embeds exact live prefix without a tenth lighting storage slot. Traced
clippedPrefix requires prefixProof+waterLaunchInput, all OFF; originalray and
opaque-before-clip/nearest/tie guards retained. Live geometry read does not
consume join token. Naga/host only; actual GPU and signed gated launch open.

Owned clipped reducer: docs/water-clipped-prefix-join.md. Strict recursive
clippedPrefix OFF; live single-use proof matches canonical encoder/scene/count
and original parent/suffix ranges. Nine storage slots, exact clip/metres/medium,
parent Beer once. Host/source/Naga only; nearest root gate and actual joined
GPU/scene/FPS open. Never authenticate a copied numeric view.

Actual prefix query gate: docs/water-clipped-prefix-gpu.md. Hidden entry/exit
beforeclip correctly reject with real GPU query output, immutableoriginal rays,
matchedpairedcopy and reusedbounds checks. Flatfield Vulkan/SDK-DXC17/143 each;
numeric view still not owned launch admission. Do not repeat unchanged probes.

Clipped water prefix: docs/water-clipped-prefix-proof.md. Never infer origin
medium from suffix-only transport. Separate [0,tMin] query plus exact homogeneity
check preserves realclip; no Beer in certificate (join owns full distance once).
Root prefixProof opt-in OFF, shared source/private query scratch, numerical GPU
and owned nearest-water/join connection remain open; no status-5 promotion.

Root nearest-water selection: docs/root-water-nearest-gate.md. Canonical root
receipt validation and opaque trace, exact96B copy only for nearest interior
interface. No fabricated child packet/clearance/RGB. Clipped-prefix proof and
owned launch/descendant/reducer connection remain required before scene use.

Root reflected-ray water launch: docs/root-reflection-water-launch.md. Strict
RHI transportLaunch/waterLaunch opts route original96B/112B/private576B witnesses
through existing signed launch into BOTH children. Whole producer transaction
now guards reentry before getters; immutable publications/fenced scratch required.
Host-only gate, NOT nearest opaque/water winner or full RGB. Parent clip tMin!=0
still cannot join; never zero it or invent missing Beer/medium. Production OFF.

Owned root reflection chain: docs/lake-root-reflection-chain.md. Original96B
query+112B transport+48B receipt -> distinct256B root packet, no fake dielectric
launch/clearance/weight. Canonical sky/certified opaque/bed FULL2 only; water/
glass/uncertain4 and configured opaque/bed5 remain incomplete. Query medium owns
legBeer; downstream composer owns cameraBeer/mix. Source/host/Naga/native-check
passed; combined original native GPU6runs/backend Vulkan/DXC now accepted in
that reference. Browser RHI/recursive configured endpoints/scene/FPS remain OPEN.

Root specular query: docs/lake-root-specular-query.md. Exact canonical policy,
original96B rays/private48B records and owned same-encoder geometry query.
Decisions0/1/2 are preparation ONLY; never certify glossy/indirect/Beer/radiance.
Preparation GPU22runs+7numerical source mutations/backend Vulkan/DXC accepted;
rawflags finiteinteger BEFORE decode, invalid computed receipt entirely zero.
Combinedquery/shading/join/scene/FPS OPEN; do not promote pending status5.
Specular color composer source in same reference: FULL reflection leaves plus
actualquery medium, canonicalmix and cameraBeer once; privateSPECULAR_READY5.
Compact scene0/17 required; low-level RHI owns output, NOT matched optical input
provenance. Controlled compose GPU11runs+4numerical mutants/backend Vulkan/DXC
accepted in same reference; authored FULL inputs, NOT full reflection chain or
scene/FPS. CameraBeer once, actual reflected medium, exact stale/binding tails.

Reflection family boundary repair: docs/reflection-family-boundaries.md.
Glossy enabled is flag>0.5 with roughness [0.02,0.5); specular uses its complement.
Do not restore >0.02 skip or flag<0.5 disabled check: either double-composes at
the boundary.2957 canonical GPU controls/backend verify distinct family bits,
not full geometry transport/image/FPS. Generated policy guards must match.

Root DIRECT readiness: docs/lake-root-direct-readiness.md. Pending opaque/bed
may supply validated canonical shadeHit/Beer RGB to intermediate effects using
the precise private tag; optical status stays5. Strict final admission still
rejects ALL5. Never promote DIRECT readiness to completed optics. Actual19
composer controls/backend Vulkan/Dx12 PASS is not full scene or FPS acceptance.

Latest root policy: docs/lake-root-opaque-policy.md. Camera root may certify
absent reflection by EXACT ordinary Pro fade skip, with no indirect. Secondary
bytes unchanged; query distance is not root distance. Recursive glass pending,
never completed material RGB.2117 controlled GPU cases/backend NOT full scene.

Owned recursive opaque endpoints: `docs/terrain-water-recursive-endpoints.md`.
Root extends the secondary certificate only as above; certified
bed status3, pending opaque/bed5. See recursive-output follow-up. Default DIRECT
and secondary shader bytes unchanged; no additional Beer/Fresnel at root water.
Certify no pending configured reflection/indirect before FULL2 kind1/3; keep
original packets immutable and Beer/parent weights separate. Opt-in reducer
checks endpoint distance, not direct RGB equality. Nine lighting storage slots.
Compiler/source checks are NOT real GPU or ordinary lake acceptance.
Actual original-geometry Vulkan endpoint chain now verifies3positive joins and
one FULL water subtree; domain remains unresolved. Independent Fresnel/Beer/eta
and mutation checks PASS on Vulkan AND explicit DXC;15tests/no skips. No
full-root/game/FPS acceptance.

Cached material GPU evidence and integration seam: docs/wet-diffuse-coating.md,
Actual cached GPU evidence and integration review.170cases each Vulkan/DXC
PASS does not activate shadeInternal. Existing color*E convention lacks /pi;
preserve dry calibration explicitly and keep delta mirror out of per-light
diffuse. Hit surfaceId alone is not material/chart/point-error certification.

Wet material specialization: `docs/wet-diffuse-coating.md`. Smooth dielectric
film over Lambert, separate delta mirror and diffuse BRDF, Snell/Fresnel/Beer,
eta^-2 and geometric internal diffuse-return sum. Prepared coefficients reuse
across lights; explicit point query retains ambiguity. CPU oracle and actual
Vulkan/DXC68cases PASS, NOT ordinary scene or generic rough/conductor coating.

Current original water3 GPU proof: `docs/water-wave-recursive-chain.md`.
Real query/shade/gate/descendants/backward reduction bothVulkan/DXC; preserve
domain4 and direct-only5, never promote those to completed RGB. Full canonical
opaque/specular/glass endpoints and ordinary lake optics remain OPEN.

Current GPU evidence/next defect: `docs/water-recursive-gpu-replay.md`.
Seed/merge/partial rejection78children39parents both Vulkan/DXC PASS; genuine
wave repeated intersection and second signed launch Vulkan PASS. Full RGB open.
Exact terrain-diagonal launch repaired: original triangle authenticated before
displaced-half classification; actual Vulkan/DXC and nine corruption controls
PASS. Never waive wrong-original-triangle or stale-source evidence controls.

Backward recursive shader foundation: `docs/terrain-water-recursive-leaves.md`.
32B leaf distinguishes full sky/water subtrees from direct-only opaque/bed.
Shared reducer preserves signedlaunch proofs and exactly-once weights/Beer.
Owned RHI provenance/backward scheduling implemented; source tests and actual
Vulkan/DXC pipeline creation PASS. Recursive dispatch/readback, full endpoints
and game optics remain OPEN. Root contribution is not frame admission.

Water continuation implementation: `docs/terrain-water-continuation-query.md`.
Owned shaded receipts can gate original96B rays/112B transport/256B packets,
signed-launch and query both subsequent branches with private witnesses and
distinct scratch. Controlled gate82cases/backend Vulkan/DXC PASS; host RHI
tests are not full GPU recursion or lake-image proof. Throughput/backwards join,
glass/specular/final admission still OPEN; never promote DIRECT_ONLY5.

Recursive terrain source map: `docs/terrain-water-recursive-transport.md`.
Occupied `glvTrace` scheduler is reusable structure, NOT terrain scene/lighting
or complete cutoff proof. Water/glass continuations need authenticated wide-ray
path ownership and exactly-once Fresnel/Beer/eta^2; partial5 cannot be promoted.

Primary DIRECT composition: `docs/water-primary-direct-compose.md`. Original
camera medium survives opaque selection; canonical opaque/bed Beer uses nearest
distance once. Joined HDR already contains Fresnel/Beer/eta: never reweight it.
Water stays partial5, not completed recursive/specular radiance or playable proof.

Analytic lake occupancy: `docs/analytic-water-bottom-membership.md`. Production
analytic waterContains now checks authoritative terrain coverage and excludes
points at/below the bed; active flow delegates first.16classifierrecords/backend
Vulkan/DXC PASS. Controlled providers isolate classification, not terrain queries
or joined lake optics; standalone no-terrain factories remain unbounded.

Actual endpoint view repair/readback: `docs/water-child-direct-gpu.md`. Secondary
environment/shade helpers use private child-origin/height getters, while orbital
coordinate chart retains original frame-camera datum. Never reinterpret a chart
anchor as a movable optical view. A farther opaque hit outside query range must
not suppress an earlier certified water/bed endpoint. Primary ray footprint and
sky optical glare dependencies are still OPEN, not accepted physical transport.

Child endpoint direct contribution: `docs/water-child-direct-lighting.md`.
Validate original pair/medium before canonical shadeHit; opaque owns wide-root
ties. Out-of-range or nonfinite scene hits cannot be fake sky. Keep water/glass
continuations explicit. Terminal RGB is UNWEIGHTED direct contribution only;
the eventual optical join must account for launch clearance, parent absorption,
Fresnel weights and full specular/recursive transport exactly once.

Original incident sheets: `docs/water-boundary-witness.md`. Use the retained
endpoint-specific planes/interval/receipt, not the first-cell packed owner for
exit admission. Retention is not a signed side/clearance certificate.

Dielectric preparation: `docs/water-secondary-geometry.md`. Use original ray
direction for wide boundary position; normalize only optical angles. Revalidate
pair/medium and handle equal-IOR grazing explicitly. Prepared96B geometry must
not be reinterpreted as96B query rays or a signed clearance certificate.

Plane roots: `docs/water-reused-plane-roots.md`. Strict occupancy and boundary
classification share the SAME unfiltered root; parallel/cancelling slopes,
invalid-before-miss and range filters retain original policy. Current Vulkan/
DXC40case gates pass, NOT signed launch/optical frame/game acceptance.

Current staged query: `docs/water-owned-ray-projection.md`. Owned project pass
prepares local96B rays once; original world rays survive for112B consumption.
Exact Vulkan/DXC10-case gates pass, NOT signed dielectric launches/full radiance.
Compiler startup190/434s is still unacceptable; no lake adoption/image/FPS gate.

Paired primary selection: `docs/water-primary-hit.md`. Shared shader compares
full root limbs with opaque depth and keeps112B pair readonly; bed GBuffer
normal is opposite water-outward boundary normal.0/4 status is frame rejection,
not fake sky/dry geometry. Primary preclear/admission/history gating is wired
and GPU-tested: `docs/water-frame-admission.md`. Signed refraction launches and
final optical admission remain OPEN; do not activate a partially written frame.

Secondary scene origin: `docs/water-wide-secondary-origin.md`. Production96B
stages reuse one validated local ray for guard/traversal without arithmetic
shortcuts. Fresh exact Vulkan10-case gate passes; compile costs still excessive.
mode2 preserves high/mid/low before frame subtraction; RHI authenticated
secondary recording requires distinct scratch in the same primary encoder.
Exact10-case Vulkan acceptance is coordinate evidence, NOT signed launch,
GPU-produced outgoing rays or full optics/FPS. Compile costs are substantial.

Connected terrain water: `docs/terrain-water-connected-boundaries.md`. Optional
192B progress carries first/last paired boundary witnesses through the original
exact union. Misses/nonjoining hits retain them; pending/invalid work publishes
no partial interface. Geometry is not a signed dielectric launch certificate.
For derived three-limb coefficients, use canonical zero/sign consistently:
nonzero opposite limbs can represent exactly zero. Do not epsilon-drop small
nonzero coefficients; the actual FV corner regression guards this distinction.

Terrain water endpoints: `docs/terrain-water-boundary-normals.md`. Paired
surface/bed normals come from original accepted partition planes, not a
re-sampled tiny interval midpoint. Bed is a solid terminal; query/domain clips
are not interfaces. Unique FV side normals require neighbor-air admission;
corners/equal tops/junctions stay unresolved. This is not a launch certificate. Legacy64B hit's
top-plane normal and numeric traversal tests do not certify dielectric launches.

Scaled-corner reuse: docs/occupied-scaled-corners.md. The admitted envelope's
validated d[8] feeds both physical-corner values and derivatives; do not rescale
payloads per corner. Keep mix order, level, common exponent, validity checks and
all physical-corner extrema. Old runtime results predate this change; use fresh
GPU gates and actual compile timings before claiming a performance improvement.

Cross-cell launch: docs/occupied-cross-cell-launch.md. Keep original one-cell
fast path; fallback uses a complete <=8-cell continuous fan, common density
scale, and the SAME strict sheet/derivative/media certificate. Authoritative
box arithmetic lives once in occupied-root-enclosure-source.mjs; default scale
override0 preserves original behavior. Numerical envelope gates do not prove
launch/radiance success. Full-reference timeout is a compiler gate failure,
not numerical failure or success; do not repeat unchanged heavy warmups.
Current14case Vulkan/DXC branch gates now pass both exact-face branches and
all original controls with exact raw-word agreement. Medium verification must
be strict: density==iso is neither a certified air nor water launch. Full RGB,
solver publication, browser current-source and scene/performance remain separate.

Full radiance candidate: docs/occupied-glass-full-radiance-stages.md.
Corrected unified-launch DXC/Vulkan --water-rays gates pass both full staged traces
with diagnostic0 and independent water witnesses. This is bounded CPU-field
transport, not actual solver or playable pour acceptance. Split DXC original
reference now also matches both staged water RGB triples exactly; Vulkan
reference comparison remains open after its sole pipeline timed out240s before
fixtures; do not repeat unchanged setup. Use source/input-bound --reference-from to
avoid compiling accepted stages again, never trust a prior accepted flag alone.
Restart the fan after EVERY original-phase in-loop failure; inner-axis failures
must propagate before partial boxes are used. See cross-cell reference/review.
Five stages retain original glvTrace scheduling/physical helpers, with sticky protocol abort
and actual water-hit witnesses. Matching staged/original diagnostic5 is failure,
not optical acceptance. Exact grid-parallel rays need continuity proof across
all incident faces before choosing a represented cell; never displace the ray
or silently classify an uncertain surface as dry. See
engine/water/occupied-parallel-face-source.mjs; runtime status is in the handoff.
Prior browser branch19record gate passed in the same tab; see
docs/occupied-glass-browser-optical-2026-10-06.md. Separate that accepted prior
source from subsequent candidates and ordinary scene/radiance/FPS acceptance.

Optical stage decomposition: docs/occupied-glass-optical-stages.md. Primary,
dielectric continuation and follow retain actual function bodies and complete
typed hit witness. Path bool serializesu32; query token6 binds packet4 to a
distinct immutable query/publication. Failure poisons packet; pending is not
success. Final Vulkan12cases and independently DX12-DXC12cases including replay
guards pass on CPU-authored field; not actual solver/ordinary scene acceptance.
Compilation still costly. This is branch state, not full radiance/pour/FPS.

Shared native branch probe: docs/occupied-glass-native-optical.md. Validate full
20word direction/medium/Beer/budget/nearest records from the actual continuation,
not just diagnostic zero. CPU-authored closed field is not fresh solver optics.
Monolithic compiler cost remains open; staged delivery must retain witness/medium
semantics, not replace surface geometry with primitives or relax verification.

Occupied scene geometry seam: docs/occupied-glass-geometry.md. Existing glass
factory accepts shared backend source, no coarsefield reinterpretation. Retain
cell-local waterPoint through hit/boundarypoint. Primary normals/scene union are
separate from knownOrigin continuation, which currently MUST failclosed rather
than dry; outgoing witness/glass-floor exclusion/pathbudget remain required.
Follow-up shared branch implementation: docs/occupied-glass-continuation.md.
Retained cell witness/gen -> enclosure -> same-sheet signed launch -> interval
box material exclusion -> carried medium/Beer/remaining branch budget. Runtime
branch gate is distinct from full radiance/game/pour; unproved masked origins
still reject. Recheck live evidence before claiming continuation acceptance.
Occupied mode2 inspects closed-sheet water material, not an outgoing medium;
never classify a global-time reconstructed water hit. Seven real Chrome primary
normal/material views pass; this is not continued optical transport acceptance.

Production glass medium ownership: docs/glass-owned-medium.md. Internal path
medium is unconditional across models; glass entry/opaque terminals use it,
reflection preserves it, transmission carries media.after, mismatches reject.
Native unsigned/signed chain oracles + reset-medium negative control executed.
Glass exit/joint-boundary rounding and occupied launch material exclusion remain
open; do not call this full material-union or playable pour acceptance.

Same-sheet outgoing launch: docs/occupied-same-sheet-launch.md. Certificate is
for one occupied-density surface on a signed local segment and same immutable
cell/iso/generation. Does NOTexclude glass/opaque boundaries: productionunion
mustorder them across launch interval.38Vulkan/38DX12-DXC pass, legacyFXC fails.
Current fourstage finalscalar/direction browser chain and all6 nearestgeneralray
checks pass; Vulkan/DX12-DXC staged/monolithic parity. See
docs/occupied-query-stages.md. Materialunion/pathbudget/production transport
are REQUIRED next; enclosure first compilation still55s, notFPS acceptance.

Origin deflation: docs/occupied-exact-origin-continuation.md. Shared authoritative
helper, originalzero only, firstcell only; a sentinel requires sign exclusion.
Normalized endpoint loss reproduced/fixed bothbackends;19root/11traversal gates.
Actual three solver hits remain uncertain: preserve root interval/spatial
enclosure before rounded-boundary Snell/Fresnel transport.56word observations
are validated:false and are NOT production continuation or scene acceptance.

Root-local geometry: docs/occupied-boundary-geometry.md. Retain represented
segment/root/point provenance through traversal; global time is not a bounce
origin. Normals use retained point, optional36word query ABI. Raw coefficients
must be checked before FTZ can fabricate an iso-origin zero;20rootcases each
backend and23geometric referencecases each pass. Negative global reconstruction
loses exactly2precise points/backend. This is NOT exact crossing/deflation;
outgoing-direction ownership and mathematical root enclosure remain open.

Actual browser solver->geometric query: docs/occupied-solver-ray-normal-chain.md.
Shared occupied-ray-query source composes readers/roots/normals once; accepted
generation comes from GPU publication, not proposal. Invalid/uncertain and
normalvalid remain explicit. Three axis queries are not medium/continuation
or production optical witness; do not adopt reference as fast pixel renderer.

Density surface normal: docs/occupied-surface-normal.md. Shared derivative of
eight density corners with anisotropic metric, outward -gradient. Flat/unsupported
domain uncertain, invalid point not clamped.20normal/30producer-ray cases each
backend; geometric direction alone is NOT medium/continuation/optical certificate.

Optional empty x-row path: docs/occupied-ray-row-acceleration.md. Same-row key
search skips only absent cells, validates conservative overlap and carries the
entered represented plane.30producer cases eachbackend preserve20hits. Axis-only
candidate, no general cubic/optical/production/FPS claim; reference remains default.

Actual GPU particle->reference roots: docs/occupied-particle-ray-chain.md.
Shared consumer follows GPU accepted bounds/generation in one submission.
28cases each Vulkan/DX12;16hits checked against independent f64 axis oracle.
One terminal-face uncertainty retained. No optical union/scene/FPS acceptance.

Current candidate root entry: docs/occupied-ray-reference-entry.md. Original
tMin/tMax retained; represented-point cell ownership uses actual planes after
correcting division-floor seed. Preserve incoming crossed axes and geometric
endpoint differences when small cells meet long ray times. Masks exclude tMax
sentinels. Candidate time/cell is NOT complete terminal-face, mathematical-ray,
normal/incident-medium or optical witness. Actual23cases eachbackend +controls;
no production brute-force adoption or performance claim.

Actual GPU bounds->clip consumer: docs/occupied-bounds-ray-consumer.md. Compose
sampling once with the binding-free reader; decode sortable endpoint bits exactly.
Invalid is not certified dry. Query oracle requires finite ordered intervals and
entry.upper<=exit.lower for valid overlap, not enclosure alone.29chain cases each
backend do not validate start-cell/face/root/medium or glass transport.

Outward slab foundation: docs/occupied-ray-clip-intervals.md. Bracket subtraction
and WGSL division error separately; certify dry only entry.lower > exit.upper.
Ambiguous overlap remains uncertain. Integer-bit normal/subnormal checks must
precede float comparisons for observed Vulkan/DX12 parity.20cases eachbackend;
not full boundary/root/medium ownership or production glass integration.

Clip/start candidate review: docs/occupied-ray-traversal-bounds.md. Isolated entry
adapter can falsely classify a finite ray segment dry because slab entry rounds
past tMax. Do not integrate it as-is; outward-enclose subtraction/division and
certify disjointness, otherwise return uncertain. Source generator tests do not
prove clipping. Producer-to-bounds chain19cases perbackend is now integrated in
candidate plan/RHI, not full optical union or playable scene.

Current candidate traversal: docs/occupied-ray-traversal-bounds.md. Global-grid
DDA composes existing cell/polynomial/root helpers. Equal rounded exit times do
not certify geometric ties; unproved ties and terminal faces return uncertain.
Preflight division overflow. Cell/time is not a normal or incident-medium witness.
GPU bounds ready proves header/position/full-dispatch reduction only. Keep clip/
start, empty-space acceleration, face/known-origin ownership and optical union
integration open until tested in actual transport, not just scalar fixtures.

Root cancellation: docs/occupied-roots-source-receipts.md. Rounded Horner zero
and small residual do not prove existence ([1,-1,1e-8,0] has no root on[0,1]).
Candidate endpoint/nearstationary guards return uncertain;19GPUcases perbackend
and controls reproduce2false hits without them. Full root/face/traversal pending.

Occupied ray foundation: docs/occupied-ray-cell-foundation.md. Reuse admitted
eight-corner record for samples and clipped-cell density polynomial; stored
analytic gradients are not the geometry polynomial. No traversal/root/optical
admission yet. Actual Vulkan overflow defeated post-arithmetic finite check;
preflight unsafe arithmetic rather than assuming NaN rejection after it.

Relative film boundaries: docs/film-relative-boundaries.md. Keep height separate
from rounded floor+height; order tied top/bottom distances using relativeY.
Opaque floor uses same relative distance/incident medium. Canonicalize owned
XZ with accepted-cell bounds, not widened tolerances. Static Vulkan clean,
but mixed glass/bulk/joint transport and physical pouring remain unaccepted.

Film hit witnesses: docs/film-hit-witness.md. Carry accepted cell/face/point,
validate the claimed boundary before deflation, and reject irrelevant roots
before witness construction. Historical candidate failed2collapsed f32 layers;
relative-boundary successor above passes static Vulkan gate, not full pour;
do not erase positive second roots or call isolated DX12 readers full transport.

Film continuation: docs/film-continuation-self-hits.md. Polynomial expansion
and sampled nested mix can round differently; exact known-origin certificates
must match represented graph and distinguish bottom. Optical reprojection
resampling introduced invalid ownership and was removed after actualGPU failure.

Paired occupancy: docs/liquid-bulk-occupancy-pair.md. Immutable scalar reads
can be shared, but exact-iso directional witnesses cannot. Invalid/domain
semantics and budgets stay unchanged; real GPU legacy parity is required.

Film neighbor cost: docs/film-conditional-neighbor-lookups.md. Do not put
expensive read-only searches inside select: both arguments execute. Guard
outer-cell queries with actual branches, preserve needed invalid-neighbor
checks and work budget. Matched Vulkan~40% lower pass cost/exact pixels;
fullpaired DX12 compiler and physical pour/quality/FPS remain open.

Sparse optical header cost: docs/liquid-sparse-header-cache.md. Guarded immutable
fields may cache the complete parser result only per invocation, including
rejection. Do not cache across pixels/frames or treat the cache as admission.
Matched images remain byte-identical; the unroll experiment had no gain and was removed.

Sparse liquid signed-zero witness: docs/liquid-sparse-signed-zero.md.
Numeric+0/-0 singleton endpoints must reach the same strict residual/error
certificate; bit identity alone fails actual refracted rays. Do not replace
uncertainty rejection with unconditional skipping or solid-origin root deflation.
Actual image/ray/negative-control gates close this bug, not volume/pour/FPS.

Paths are relative to the Air repository. Start with
`shaders/webgpu/ray-pass-manifest.js` to find the active monolithic/pro passes.
Feature/evidence routing: `skills/feature-map.md`.

## Trace The Whole Path

- Geometry: `ray-intersections.js`, `ray-scene.js`, `ray-character.js` under
  `shaders/webgpu/`.
- Lighting: `ray-shadow-local.js`, `ray-shadow-directional.js`,
  `ray-line-lights.js`, `ray-line-light-shading.js`, `ray-shading.js`.
- Pass outputs: `ray-pro-gbuffer.js`, effect entry chunks, and `ray-indirect-entry.js`.
- Raster character and projected shadows: `rhi/character-pass.js`.
- Light selection/packing: `env/browser/app.js`, `rhi/webgpu-scene-buffers.js`.

Identify which implementation produced the pixel before adjusting constants.
Ray-character capsule shadows and raster mesh-projection shadows are distinct
paths. Fixing one does not prove the other works.

## Shadow Contract

1. Establish receiver, occluder, emitter geometry, coordinate space, and ray
   interval. Local-light blockers must lie between receiver and sampled light;
   infinite directional-light tests are not interchangeable.
2. Preserve the posed mesh silhouette when the user requests a real character
   shadow. A capsule, cylinder, static bind pose, or painted blob is not an
   acceptable silent substitute. Keep collision proxies separate.
3. Treat point, finite sphere/disk, and line emitters separately. Partial emitter
   visibility must not be replaced by a hard center-ray rejection. Increasing
   emitter size should change penumbra, not arbitrarily erase the silhouette.
4. Block only the affected light contribution, not unrelated lights or ambient.
   Test two independently switchable lights and overlapping shadows.
5. Use accelerated mesh visibility or another justified mesh-accurate technique.
   Do not add a full triangle loop to every pixel/light/sample without a measured
   cost estimate. A planar projected shadow is limited to that receiver plane.

All-light finite-emitter posed-mesh shadows remain unaccepted. Dense edge/flat
bin trials were too expensive; an edge hierarchy also failed reference agreement.
Read shadow sections of `docs/aa-resolve-review-notes.md` before another prototype.
Keep mesh correctness and GPU/CPU upload cost gates independent.

## Reflection And Glass Contract

Glossy staged prepare writes only initialized header/base fields; sample tail
may retain old tile data. Expand must test storage eligibility BEFORE whole-record
load; active expansion overwrites every consumed sample/leaf. Do not reintroduce
full record clearing, or read inactive sample payloads without changing this
contract. Keep3232byte ABI and12lighting lanes unchanged. Numerical fixture now
transplants actual prepare/expand/lighting entries; preserve original+CPU oracles,
one-pixel tile reuse and no-light negative. Read docs/native-gpu-pass-profile.md
for measured GPU cost/image gates, not merely shader assembly acceptance.

Track normal orientation, entry/exit medium, IOR, Fresnel, absorption distance,
and total internal reflection. Distinguish a solid dielectric from a hollow
glass tube with two boundaries. Avoid tint/opacity constants that compensate
for invalid intersections or missing exit surfaces. Check from both sides.

Texture LOD follows UV gradients and transported footprint, not secondary
segment distance alone. Reflection preserves incoming footprint; refraction and
curvature require their own differential treatment. Read
`docs/mip-runtime-review-2026-10-01.md`; accepted footprint math does not establish
integrated mip upload/sampling or full secondary-ray acceptance.

## Ray Versus Path Rendering

Inspect actual bounce loops, sampling PDFs, throughput, emitter sampling, and
history. The baseline `pathIndirect` is a small one-bounce approximation gated
off when line lights exist, not a general path tracer. Do not equate a UI label
with implementation. For a requested physical integrator, define sampling and
energy accounting first, then use a fixed-seed high-sample reference.

## Required Evidence

Use the relevant subset: one/two lights; blocker beyond a local light; small
blocker against a large emitter; animated limbs; floor and raised receiver;
glass inside/outside; monolithic/pro comparison. Record reference images and
frame times with identical settings. Compilation alone cannot validate shadows.
