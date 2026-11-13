# Covered Sun Shadow Query

## Required Caster Reach

`engine/world/solar-caster-reach.mjs` plans a finite local capsule from a
body-relative receiver sphere and an explicitly supplied all-caster radial
maximum. For strictly outward Sun directions it bounds positive outer-sphere
exit distance using receiver-ball radial/tangential extrema and host arithmetic
slack; returns local offset bounds, not global F32 coordinates. Horizon/night
remain unknown, and domains already wholly above the envelope return zero reach.
Five CPU tests cover four elevations/96receiver boundary samples, rotated
multi-scale domains, extreme Sun magnitudes, invalid, horizon/night and
above-envelope cases. These are F64 preparation tests, not a
GPU coverage certificate or proof that the maximum includes every source.

Illustrative Earth input: camera400m, receiver radius100m, all-caster maximum
10km. Required conservative reach at15degrees is about37km, not the existing
4km local mesher limit. This is not a measured game-source envelope. Do not
raise the mesher limit or declare the local map complete; next producer needs
tiled/distant caster geometry and per-query coverage against its actual source.
The planner's sourceCoverageCertified/gpuCoverageCertified both remain false.

## Regional Caster Geometry

`engine/world/geographic-caster-mesh.mjs` now builds a bounded spherical
latitude/longitude grid directly from the supplied height source. It does not
extend or bypass the precise local terrain mesher's4km contract. Each vertex
uses zero-centered body F64 mapping, subtracts the geographic anchor before a
single F32 local east/up/south cast. Geometry retains planetary curvature.
Dateline sampling wraps while ERP U remains continuous; pole-touching domains
reject. Allocation budgets are checked before sampling; missing/nonfinite
heights, invalid frames and collapsed uploaded triangles reject.

Five CPU tests include a real decoded10arcmin DEM patch exceeding50km, outward
winding, dateline crossing, spherical sag and existing rigid vertex/shadow-frame
packing. Combined focused suite14pass. No new GPU run or ordinary activation.
The returned metadata explicitly denies source completeness/canonical-v4/runtime
admission: sparse sampled triangles do not bound all intervening terrain, and
objects/explicit basins remain separate. Next is regional GPU visibility and
complete-source coverage/quality validation before replacing atmosphere queries.

Regional GPU follow-up **REJECTED**: `tools/regional-sun-shadow-gpu.mjs` uses
the real64x32 grid (2145vertices/4096triangles),1024square depth map,15degree
Sun and64interior receiver pairs displaced+/-50m along the Sun. All CPU seed
rays hit. RTX3060Ti run exited1 in about668ms:65of128 comparisons disagree,
including every below-surface receiver and one above. Several map results are
fractional where brute triangle rays are blocked. No WebGPU errors; both unknown
controls and tail sentinels pass. This is not an accepted regional visibility
method. Existing raster slope/depth bias and PCF footprint are hypotheses to
isolate, not demonstrated causes; do not increase offsets or loosen gates merely
to pass. No atmosphere/default activation or FPS claim.

Archive `docs/evidence/regional-sun-shadow-20261113/gpu.zip` retains exact draw
vertices/indices, CPU BVH/rays, receiver/matrix, raw results and failed report.
The replay test authenticates triangle multiset equality before replaying all
128CPU witnesses. Wrapper source was updated after execution only to retain its
snapshots on failure; executed GPU module/map producer are retained unchanged.
Generic GPU runner now persists failures before throwing instead of losing the
report at the first comparison. The original small-patch archive still passes.

### Bias And Footprint Isolation

Same regional geometry, matrix, positions, CPU packet/rays and lookup shader,
with diagnostic-only raster bias0/0: RTX run exited1 in653ms,28central-ray
disagreements remain (versus65with default2/1bias). Every remaining disagreement
is a fractional PCF value; no fully0/1 result disagrees in this cohort. GPU errors
remain empty. The renderer's actual default bias was NOT changed.

`tools/regional-shadow-footprint-report.mjs` independently inverts the affine
shadow matrix and casts four CPU triangle rays at PCF texel centers. Their
weighted visibility agrees with zero-bias GPU values to maximum0.0000546642.
This identifies footprint filtering as the remaining measured discrepancy, not
missing DEM triangles. It does NOT prove absence of thin-occluder failures or
universal conservative coverage. Bias separately changed the measured result;
the zero-bias test is not an acne-safe surface rendering recommendation.

Archive `docs/evidence/regional-sun-shadow-zero-20261113/gpu.zip` retains the
failed central-ray gate and independent footprint report. Replay verifies
unchanged geometry/query/shader buffers against the original rejection, all128
record weights and28fractional disagreements. A diagnostic1e-4 interpolation
check is separate from, and does not weaken, the unchanged exact visibility gate.
Next consumer design must distinguish approximate filtered visibility from a
certified ray decision and retain canonical fallback for uncertainty; no rollout.

### Conservative Interval Experiment: Not A Performance Solution

`tools/helpers/shadow-mesh-intervals.mjs` is deliberately diagnostic, not an
engine feature. It uses outward F64 affine intervals over supplied F32 triangles:
every projected AABB contributes a lower depth; only strict four-corner triangle
coverage provides an upper depth. Query depth strictly before lower is lit,
strictly behind upper is blocked; boundaries/uncertainty fall back. Interval
depth planes tighten cell bounds without fitting receiver samples. Private
arrays, explicit empty flags, bounded work and snapshot copies prevent accidental
mutation/Infinity GPU serialization. Six CPU tests pass.

On the identical retained regional128receivers, coarse triangle extrema classify
0; depth-plane refinement classifies4correctly and leaves124unknown. CPU build
took328.174ms in this run. This is inadequate admission and too expensive for
per-frame work: **not accepted as the atmosphere performance fix**. Reports are
retained under `docs/evidence/regional-shadow-interval-20261113/`; replay command:
`node tools/regional-shadow-interval-check.mjs <report.json>`.
Its process exit0 proves only the few classified rays, not useful performance.
No GPU execution, source-field completeness, production registration or FPS win.

## Real Geographic Caster Map

`tools/geographic-sun-shadow-gpu.mjs` renders the actual prepared289vertex/
512triangle geographic fixture through createStaticSunShadowPass at128x128.
No proxy plane replaces it. It uses rebased F32 query-frame positions and an
orthographic Sun along the patch's geographic up.128receivers are5m above/below
CPU triangle surface hits, plus outside-map/incomplete-domain controls.
All130GPU known/visibility pairs match expectations; no GPU errors, untouched
tail. Independent archive test reconstructs the exact triangle multiset from
uploaded32B vertices/uint32indices and compares it to CPU packet triangles, then
replays all128CPU brute rays and both unknown controls.

Archive `docs/evidence/geographic-sun-shadow-20261113/gpu.zip` retains actual
packed draw buffers, query packet/rays, matrix/receiver, sources and raw results.
Initial777ms run passed; second610ms run adds exact geometry/receiver capture,
not a shader/threshold change. One evidence test passes. This qualifies local
map geometry/sign/coverage only. Entire fixture contains this mesh, not the
planet: no whole-world caster declaration or atmosphere acceleration follows.
Near-surface acne, arbitrary Sun angles, shadow boundaries and full source-v4
equivalence remain separate gates. No ordinary activation or new FPS result.

## Opt-In Framegraph Wiring

Browser modules/headless host register EngineAtmosphereShadowMap. RHI exposes
createAtmosphereShadowMapPass after ordinary dry/cloudless atmosphere readiness;
compiler admission serializes its preparation. Source comes from the exact
compiled active bank. Owner is branded to that renderer and checks bank identity
on encode. Caller owns beginFrame/afterSubmit/discard/dispose; RHI only borrows
the request supplied to drawView(view,{atmosphereShadowMap:{owner,receiver,shadowView}}).
Prepare before frames and dispose the borrowed owner before renderer disposal.

Frame targets replace the ordinary atmospheric dispatch exactly once, retaining
input routing/output bind-group precedence. Cooperative/field/comparison mixing
and foreign renderer owners reject; optical views reject at RHI admission.
No request means original dispatch. No game scene enables the feature by default.

Actual isolated AIR_ATMOSPHERE_SHADOW_MAP_RHI=1 Rocket owner10320exit0/165685.7ms,
28steadyframes GPUmedian8.388608ms,p958.454144ms. Disabled map exercises actual
fallback/dispatch/lifetime, NOT real caster coverage or an acceleration. Final
image inspected. Archive rocket-atmosphere-map-framegraph-20261113/gpu.zip keeps
the pre-review executed sources and scope flags. Review subsequently added
renderer-brand validation/output-override parity and corrected QA submitMs to
exclude owner fence waiting. These host corrections pass CPU tests but were NOT
GPU-reexecuted; archived CPU submit time included the fence. No CPU/FPS gain.
Eleven dispatch/loader/boot tests pass; ESM bundle passes in memory, dist unchanged.

## GPU Owner

`rhi/atmosphere-shadow-map-pass.mjs` now owns explicit pipeline group2, fallback
depth view and bounded per-view144B uniforms. Caller borrows scene/output groups
and supplied depth map; none are destroyed. beginFrame/encode/afterSubmit or
discard pairs the whole encoder. Slots snapshot uniforms, reject invalid affine
frames/missing enabled view/dispatch and do not reuse across unsubmitted frames.
Queue retirement retains owned resources after a refused fence and supports
disposal retry. Two deterministic lifecycle tests pass.

Actual RTX3060Ti owner run completed0/702ms. All6numeric roles pass unchanged
gates; every raw result buffer equals prior runtime-input capture byte-for-byte.
Archive `docs/evidence/atmosphere-shadow-map-owned-20261113/gpu.zip` retains the
executed owner, shader fixture, raw outputs/report. Evidence test checks source
identity/equality. This is an actual optional owner, not ordinary frame-graph
registration, a complete world caster producer or whole-scene/FPS qualification.

## Runtime-Input Follow-Up: PASS

Diagnostic changes physical inputs only:80B uniform for camera/body/ray-distance/
atmosphere/Sun, shared by all three integrators. No atmospheric formulas, map
transform or acceptance tolerances changed. Actual RTX3060Ti run completed0 in
732ms: all6roles pass original bit-exact transmission/fallback and scatter gates.
Independent replay additionally finds exact0/0.5/1scatter ratios. Archive
`docs/evidence/atmosphere-shadow-map-runtime-20261113/gpu.zip` retains raw inputs,
results, WGSL and sources. Six fixture/evidence tests pass including the earlier
constant-input rejection, which remains archived and must not be repinned away.
This supports a constant-versus-runtime compiler-evaluation explanation but is
not a general numerical proof. Synthetic geometry, not complete caster coverage
or ordinary game rendering/performance. No RHI/default promotion yet.

## Consumer Numerical Gate: FAILED

Independent Codex specialist implemented buildAtmosphereShadowMapFixture with
actual RGB/zero-source12x4 quadrature and deterministic geometry; threeCPUtests
pass. Coordinator GPU owner completed all6roles on RTX3060Ti, no GPU errors,
but strict numerical gate FAILS (exit1). Red transmission differs12ULP in every
role: canonical0.99044269323349, mapped0.9904434084892273. Fallback scatter and
canonical scatter-ratio controls also fail. Do not widen gates or activate it.
Mapped-half scatter is exactly0.5*mapped-lit in all channels; retain this separate
invariant rather than substituting it for canonical equivalence.

Archive `docs/evidence/atmosphere-shadow-map-numeric-20261113/gpu.zip` includes
all raw result/input buffers, exact fixture/module/source and failed report.
`tests/atmosphere-shadow-map-evidence.test.mjs` replays the rejected transmission
witnesses and untouched tails. First owner stopped at first mismatch; second
tool records all failures without weakening tests. No atmospheric resource
integration, ordinary FPS or quality acceptance follows.

Read-only review suggests constant-folded fixture versus texture-dependent loop
arithmetic divergence, not demonstrated causality. Next diagnostic: supply
physical camera/ray/radius/distance/atmosphere inputs through shared runtime
uniforms and inspect sample-position/density/segment-transmission differences.
Do not change integration math or fit tolerances to these observed outputs.

Host packet adapter: `engine/render/atmosphere-shadow-map-receiver.mjs` reuses
the144B static receiver packing only for a frozen host-declared complete Sun-ray
caster domain with matching opaque geometry/Sun generation identities. Missing,
incomplete or stale coverage yields disabled identity packet without reading
transforms. The producer still owns the actual completeness proof; frozen tokens
do not establish it. Two CPU tests cover stale/missing/malformed admission,
private snapshots and F64 anchor subtraction at1e12. No ordinary registration.

Optional atmospheric consumer now exists in
`shaders/webgpu/atmosphere-shadow-map.mjs`: withAtmosphereShadowMap clones only
the finite primary segment integrator and redirects its resolved-surface call.
Original sky/optical/segment functions remain unchanged. Mapped visibility scales
solar scatter only; Beer transmission/density/quadrature are unchanged. Unknown
coverage or invalid/nonaffine local transform invokes original solar query;
fully blocked map skips optical-depth work, fractional PCF scales unoccluded
solar scattering. New group defaults2 and must be unused;144B frame plus depth
view use existing compute-visible shadow entries. Host must still authenticate
complete caster domain, Sun/scene generation and origin frame. It is not
registered in ordinary RHI; no speed/quality/default promotion.
Two source-contract/Naga tests pass on actual assembled RGB atmospheric module.
Full consumer GPU numerical fixture and resource/pipeline integration remain next.

Optional shader helper only; not registered in atmosphere or ordinary runtime.
`createCoveredStaticSunShadowLookupWGSL` in static-sun-shadow.mjs retains the
existing surface lookup verbatim and adds a result (known,visibility). Outside
the complete caster domain, invalid projection/depth/bias, degenerate depth
scale, tiny map or any missing bilinear tap returns unknown=(0,1). A consumer
must run its original query for unknown; the second component alone is not an
occlusion result. Existing surface helper still uses its original border policy.

The caller must separately establish full upstream Sun-ray caster coverage and
matching geometry/Sun generations. Receiver-in-map alone does not certify it.
This helper cannot silently replace planet visibility or certify map accuracy.
Bias and finite-resolution PCF remain approximations, not exact ray visibility.
No new bindings or pipeline are created. Two CPU source-contract tests pass;
Naga/GPU/image/cost not run because the ordinary Chrome Rocket is active.
Next gate is a real complete-domain depth-map fixture with outside/edge fallback,
then an optional atmospheric receiver and full-frame quality/cost comparison.

Actual follow-up: `tools/covered-sun-shadow-gpu.mjs` completed exit0 on RTX3060Ti
in640ms. Real depth32float map clears to0.5; a raster depth draw fills its left
half with0.25. Sixteen compute queries cover lit/blocked on both halves, a0.5PCF
boundary, all borders, outside/near/far, incomplete domain, negative/NaNbias and
NaNposition. All outputs exact to expected; two sentinel outputs untouched;
no validation/uncaptured errors. Archive
`docs/evidence/covered-sun-shadow-20261113/gpu.zip` retains source, full module,
raw input/output and report. CPU replay authenticates current shader and every
result. This does not certify real terrain caster completeness, atmospheric
integration or speed. Chrome132696 was restored to scene menu before GPU work;
other tabs were untouched. Original Naga/GPU-not-run note above is historical.
