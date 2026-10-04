# Mass-preserving analytic isolated drops

## Near-tangent cap refinement and boundary-energy progress, 2026-10-04

Frozen fe5a frame159 is reproduced twice with exact image
a6975d750c0aa53baf5c59a2461945fe18bd19e4dea12ab1c36d1cc0fe307e4b.
New diagnostic payload type3 captures generic cap invalid site, center/radius,
floor, rayMin/tMax and origin normal; own-boundary arithmetic is not wrapped.
Cap94893 fails original generic discriminant guard13. Saved packed ray yields
independent f64 cross discriminant -2.3067614829530157e-9 (sphere miss), inside
the original broad f32 uncertainty. Evidence glass-fe5a-cap94893-trace-20261004.json.

Shared liquid-mass-cap-ray.wgsl adds a conditional MISS-only compensated
refinement for outside rays at that ambiguous branch. Paired subtraction,
cross products and squared products retain residuals; finite bounded inputs,
radius1e-4..1 and a negative residual beyond256eps^2*magnitude+1e-35 are required.
It does not generate roots, change normals, widen caps or alter own-boundary
continuation. Unresolved branches retain explicit invalid status. Pascal's
independent source review found no concrete unsafe counterexample, but the
accumulated error constant, FTZ propagation and backend lowering assumptions
are NOT formally proved. Treat this as a conditional tested-backend candidate,
not a portable certified predicate. Do not activate ordinary gameplay from it.

Actual NVIDIA Ampere WebGPU140 ray fixtures and direct helper controls pass,
including observed near-miss at three speeds, true near-hit, severe cross-product
cancellation hit, analytically packed tangent and out-of-band/band-edge controls;
errors[]. Direct helper flags never exclude the tested true interfaces.
Evidence liquid-mass-cap-140-controls-20261004.json. Current frozen replay removes
cap94893 but coarse80878 remains; it is NOT a successful full optical gate.

Coarse80878 captured trace preserves image/raw-trace identity twice. Root site16
at path event18 yields cubic [-.0003436560509726405,.0012920289300382137,
-.0010999348014593124,-.00022002548212185502]. Evaluating the packed polynomial
in f64 gives interior maximum approximately -4.98501598e-10 at q=.50944637.
This near-tangent exclusion is still unresolved on GPU; do not suppress the
failure or use f64 polynomial sign as a bound on all construction/evaluation
rounding. Evidence glass-fe5a-coarse80878-trace-20261004.json.

Cursor boundary-energy implementation8068df30 timed out420.58s with no changes;
no paid retry. Codex Wegener adds the full fluid/solid CPU energy oracle and ten
tests instead, documented in liquid-surface-energy.md. This changes the next
physics implementation target, not the current pouring scene. Wetting/film,
conservation, full optical pour, performance, native and public delivery remain
open. No ordinary analytic activation or public deployment in this checkpoint.

## Certified singleton DDA intervals and pooling diagnosis, 2026-10-04

Snapshot eb56e56f... reproduces four invalid pixels twice with exact image hash
d518bc72a9d82b195c48bb0d400bdb035ec5417b1072b1e0fbeb1e067ae33d11.
Actual traced pixel81941 fails the zero-span guard, not the root solver.
Extended diagnostic payload type2 captures axis-plane times, entry/exit,
local cell/tile indices and corner values. Pixel96430 has tLo=tHi=tExit
.13126221299171448 at the opaque glass limit. Captured-source tracing preserves
both full-image/raw-trace identity. The first extended diagnostic failed WGSL
integer-vector conversion; fixed and compilation messages now surface directly.
Evidence .air-agents/glass-eb56-span96430-20261004.json.

Shared ray-liquid-sparse.js now excludes a singleton only for bit-identical
endpoints and a certified nonzero clamped trilinear value. Each normalized
derivative is bounded by2D (maximum corner magnitude); allowance includes
ray-point/cell-coordinate rounding, interpolation and absolute FTZ losses.
Tiny widths/densities, subnormal endpoint/direction, nonfinite and uncertain
residuals remain unresolved. Unequal endpoints with collapsed span remain invalid.
The certificate falls through to original DDA advancement, never continues past
an unadvanced cell. No ABI, simulation mass, geometry support or units changed.
Beauvoir's independent review found coordinateFTZ, span-equality and amplified
directionFTZ risks; all fixed, final scoped source review clear, reviewer closed.

Actual15 GPU exclusion/endpoint controls pass, including observed glass point,
exact/near interface, huge coordinates, small widths, nonfinite data and FTZ
counterexamples. Existing sparse GPU reader plus integrated singleton fixture
passes17 groups/30 rays (not129); original traversal/uncertainty controls retained.
Evidence .air-agents/liquid-zero-interval-gpu-final-20261004.json and
liquid-sparse-rays-zero-final-20261004.json. Final frozen eb56 replay passes twice
with zero diagnostics/errors and identical image hash833d5458...; final view
33.030144ms is NOTFPS. Screenshot inspected: still scattered fluid, not an
accepted continuous puddle. Evidence glass-eb56-zero-final-20261004.json/png.

The new199frame384pour still FAILS: at159 coarse80878/cap94893, at198 cap140633;
errors[], final33.75104ms NOTFPS. It predates final directionFTZ guard/formatting;
do not call it final-source full-pour acceptance. Failing states saved as
fe5a1561dd01ff241d86305bf8ee454c4258d1e42126db37c9345d798edde629 (159) and
05929d951fca13f9417a005b2781b5bf717346f232a4074d8475bf5034e534b7 (198).
Evidence .air-agents/glass-zero-interval-pour-384-20261004.json.
Next frozen replays/trace these coarse and cap intervals before ordinary use.
Full1426JS tests pass39.410s before whitespace-only indentation; assembly/build
pass. No native sparse execution, gameFPS or public release acceptance.

Cursor read-only pooling worker dc5951f9 completed151.954s/no edits/violations.
Coordinator checked authored spacing8mm, density support16mm, capillary support
24mm and isolation distance32mm in source. Isolated particles outside32mm also
receive zero pair cohesion outside24mm; analytic caps preserve drops, not a film.
Floor contact lacks solid wetting/contact-angle energy; sparse pitch8mm is too
coarse for guaranteed isolated mass-ball sampling. These are model gaps, not
permission to inflate radius/support or fake a planar puddle. Implement and test
solid-fluid wetting and mass-aware connected film reconstruction; preserve actual
solver mass, finite-range surface energy and compute/renderer separation. Pour
splash causation remains a hypothesis, not measured by that review. Pooling,
volume/conservation, performance, native, ordinary activation/public delivery open.

## Frozen-ray fixes and remaining full-pour failure, 2026-10-04

Cursor worker liquid-frozen-ray-trace-20261004-v1-0b88baf5 completed in
284.259s, two allowed files, no violations. Integrated diagnostic source
transformer engine/water/optical-trace-source.mjs and tests. The diagnostic
adapter binds 8192B trace storage at binding4, records at most63 path events,
invalid-site provenance, root polynomial and eight cell densities. It does not
change returned intersection policy. Captured-source replay must match the
original whole-image hash on both draws and both raw trace hashes. Root payload
validity, non-root payload clearing and truncation are explicit. Meitner's
independent review found stale payload/trace-identity issues; both were fixed.

Captured frame79 pixel46369 enters glass while its tracked path is in water;
rounded boundary classification incorrectly says air. Opt-in glass entry now
uses authoritative path.medium; glass exit retains outside classification.
Independent water continuity checks remain. This is not a no-missed-interface
proof, and default nonanalytic transport is unchanged.

Two actual coarse failures were known-origin deflated quadratics: frame159
pixel84403 has coefficients [.0009376184898428619,.000036419172829482704,
3.5364973882678896e-7], all positive, so no positive root. Frame79 pixel64758
has [-.001498568570241332,.000059930040151812136,-5.991769285174087e-7];
its near-double roots lie beyond the cell. Shared liquidSolveAfterKnownOrigin
certifies a miss by common coefficient sign or strict Bernstein range exclusion
on [0,1], not by widening a tolerance. Mixed-sign coefficients are normalized
before discriminant arithmetic; lost degree/subnormal products reject explicitly.
Rounded-zero discriminants also reject: they do not certify double contact.
Meitner's overflow/FTZ/NaN/rounded-zero findings were fixed; final source review
has no remaining finding within this scope, reviewer closed.

Actual tests/liquid-known-origin-gpu.html passes23 cases on NVIDIA Ampere,
including large/small coefficients, real failing witnesses, future crossings,
rounded-zero rejection and nonfinite input. Evidence
.air-agents/liquid-known-origin-gpu-final-20261004.json. Original frame79
trace at64758 reproduces exact whole-image/raw trace twice; evidence
.air-agents/glass-ray79-coarse-trace-20261004.json. Current-shader frozen
replays previously pass both79/159 twice with zero diagnostics, but the recorded
candidate hashes predate final rounded-zero hardening; do not call those final
source acceptance. The current=1 replay mode rebuilds shared opt-in WGSL from
captured floor metadata without modifying captured buffers.

FINAL shared source full384x384199frame pour still FAILS: frame159 has four
coarseInterval pixels; other sampled stages and final198 have zero diagnostics.
No console/GPU errors, accepted revision200/154caps/974tiles/710046nodes;
final GPU view31.588352ms and update/queue/feedback29.9ms are NOTgameplayFPS.
Inspected final image still lacks a convincing persistent pooled film.
Evidence .air-agents/glass-known-origin-pour-384-20261004.json/png.
New failing snapshot eb56e56f3edd47d26f8c98e320fd7df98331668cdde4d05366b4be5296b34fbe
is stored/decoded by the loopback receiver under .air-agents/optical-snapshots.
Next reproduce that exact state and trace its four rays, not nondeterministic
pour retries. Volume/conservation, pooling, performance, ordinary game activation,
native optics and public delivery remain open. Full1425JS tests pass41.528s;
shader assembly passes; native check --no-default-features passes, while ordinary
native check fails because CMake is absent from process PATH (not Jolt acceptance).

## Tracked incident medium and frozen failing frames, 2026-10-04

Hit-kind diagnostics proved the persistent medium pixel belongs to the opaque
floor (mediumFloor11), not glass. Opt-in GlvPath now carries its incident medium:
initial glass/directional outside classification, unchanged on reflection,
media.after on transmission. Opaque terminals use Beer(path.medium,hit.t);
there is no transmitted medium beyond floor/wall. Dielectric events retain an
independent incident classification and explicit consistency checks:15glass/
16water; disagreement rejects, never silently overwrites path ownership.
Default nonanalytic shader behavior is unchanged, not claimed byte-identical.
Codex Kepler source review confirms ownership/constructors; OPEN diagnostic
limit: floor consistency is not independently checked, so correctness still
requires complete boundary traversal. This is not proof of no missed interface.

Actual384x384 pours remove the floor-invalid family, but TERMINALFAIL on early
glass/water continuity and coarse interval diagnostics. One repeat also exposed
generic cap interval failures. Latest full199frame run: rev200/159caps/923tiles/
672867nodes, finalGPU33.947648ms NOTFPS; no console/WebGPUerrors. Shader
7f064466ec4143350a489cededef90c80428baecc8d9eb37fe4c25caafe785b3.
Evidence glass-path-receiver-384-20261004.json. A clean final image alone cannot
override errors at earlier checkpoints; no ordinary activation or publicdeploy.

Reproducibility: inspection ?caps=1&optics=1&size=384&snapshot=1 captures at most
two distinct first diagnostic families. Start node tools/optical-snapshot-server.mjs
for loopback4177 receipts; origin allowlist is loopback4176 only. Receiver validates
binary envelope and shader SHA, writes content-addressed .air-agents/optical-snapshots/
files, never caller paths. These are accepted render buffers, NOT solver restart
states. Buffers are copied before the next simulation submit. Snapshot timing
is excluded from updateQueueFeedbackMs; downloads are diagnostic-only overhead.
Blob download automation timed out; local receiver receipts were independently
decoded from disk. Do not claim those download attempts saved the files.

engine/water/optical-snapshot.mjs owns formatv1: u32 little-endian JSON byte length,
UTF-8 metadata including exact WGSL/camera/resolution/sizes, then raw field/caps/
status bytes. Decoder validates bounded metadata/sizes/exact length but does NOT
authenticate or execute arbitrary WGSL. Receiver also verifies shader hash;
replay verifies full fixture SHA and shader SHA before pipeline creation.
Full1423JS tests39.884s/buildapp.7cf8033c6e.js/assembly pass; not nativeGPU proof.

Frozen frame79 SHA3d582c2cf6e2cbbfde05190b7a42db2dd5e226d42926c7182029b6b4ccd6d746
is17062294bytes. Actual tests/glass-optical-replay-gpu.html?fixture=<SHA> reproduces
twice: continuityGlass at pixel46369, coarseInterval at64758; identical pixel
hash121e45cf6c4386f24f907b05680be3884289a6c135105241a5f158587d4793f8,
24.707072ms per replay. Evidence glass-replay79-20261004.json/png; inspected
image still has incomplete optical quality. Frozen159 SHA
691d03371497f96b8bde39363b6fc872d7700d6cf19a8a87d985b8e29a27cdf6 captures
coarseInterval pixel84403. Reproducing a failure is NOT passing optical acceptance.
Actual159 replay also reproduces twice/errors[], identical pixelhash
303d79513d7c7c43410d9a3ac98379dad77bfffecd3d32cc4cc36797d6bd5eb9;
GPU35.979264/35.782656ms, evidence glass-replay159-20261004.json.
Replay consumes stored sources, not live shader changes: rebuild/patch a reviewed
candidate explicitly before claiming a fix. Fixtures remain ignored diagnostic
assets, not shipped game water. Next localize the exact failing rays/cells in
these frozen states; retain volume/puddle/acceleration/native/public gates.

Cursor readonly ba873e60 completed165.114s/noedits/violations. Its source hypotheses
(iso flat cells, lookup/AABB mismatch, cubic rejection) are not proven runtime
causes. Suggested invalid-to-air shortcuts were NOT integrated; the saved floor
hit evidence contradicts its primary glass hypothesis. Keep uncertainty explicit.


## Point-side and higher-resolution evidence, 2026-10-04

The previous96x96 acceptance was too weak: the unchanged891f438 shader at
384x384 has one invalid-medium pixel at late checkpoints and a37.814272ms
final optical pass. Evidence glass-cap-optics-384-before-20261004.json/png.
This supersedes any inference that low-resolution diagnostics prove full optics.

`engine/water/mass-cap-side-source.mjs` supplies a pure directional point-side
operator, not a ray interval. Exact sphere/tangent decisions require compensated
product/sum/offset certificates; uncertain arithmetic returns-1, never a miss.
Tiny unequal offsets and low product residuals need FTZ guards. A rounded zero
residual alone cannot certify a sphere boundary. The union reader now uses this
operator rather than treating an interval query as directional membership.
The independent reference uses BigInt integers in units2^-149 for packed f32:
f64 sums also lose tiny positive squared residuals and negative dot residuals.
Codex Popper found both FTZ offset and oracle cancellation defects; corrected
and bounded re-review found no remaining finding in those two fixes. Compiler
contraction/reassociation portability is still unproven.

Actual NVIDIA67 point-side fixtures pass/errors[], including the three reviewer
counterexamples (mathematical sides0,0,1, GPU correctly rejects as uncertain).
Reproduce tests/liquid-mass-cap-side-gpu.html; evidence
.air-agents/liquid-cap-side-gpu-20261004.json, shadera0f771de1d66b82ef0b4fc619bb9a18d32839726754b020a238aabb1d73df894.
Inspection target accepts only96/192/384 and preserves padded readback rows.
Full1421JS tests pass40.455s. These checks are not full optical acceptance.

The integrated384x384 authored199frame pour TERMINALFAILED with no console/
WebGPU errors: one medium pixel persists, one coarse-interval pixel occurs at
119/159; final GPUview33.357824ms, revision200/166caps/918tiles/669222nodes.
Shaderb3914114d9ea60afeb651cbb0589802cde84614e6d22d88288017b0a27e7cf89.
Evidence .air-agents/glass-cap-side-optics-384-20261004.json/png; inspected image
does not demonstrate a coherent persistent puddle. Point-side unit acceptance
does not resolve these independent medium/coarse/performance failures. Ordinary
scene remains unchanged; no native certification or public release. Next work
must localize the medium/coarse failures and accelerate real surface transport,
not lower resolution or reinterpret diagnostic pixels as acceptable water.


## Local optical continuation checkpoint, 2026-10-04

The opt-in cap inspection renderer now fixes two observed transport defects.
GPU stage diagnostics distinguish cap interval7, own-cap continuation8,
coarse interval9 and invalid medium10. The failing full pour localized all
observed errors to own-cap continuation (41 pixels at frame159,27 final),
not generic rays or coarse intervals. Evidence:
`.air-agents/glass-cap-origin-diag-20261004.json`.

`engine/water/component-cap-view-source.mjs` reconstructs the authenticated
cap boundary from its outward normal and radius. The self query passes a local
anchor, zero center and floor-centerY to the pure boundary helper. The world
anchor is only for queries against other objects; its rounding does not corrupt
the self ray. No origin bias, changed radius or invalid-to-miss fallback.
The cap clipping disk coincides with the opaque authored floor and never emits
a water-to-air dielectric event. An exact downward sphere normal above an
unclipped floor remains a real sphere interface. Cursor read-only review
aa9c1de6 (215.879s, no edits/violations) independently found these defects.

Two actual NVIDIA full199frame/4.975s pours now pass all sampled optical
checkpoints with zero invalid/exhausted pixels and no console/WebGPU errors.
The repeat uses the full11-family diagnostic classifier in
`engine/water/optical-diagnostics.mjs`; both ordinary and baseline-comparison
paths preserve diagnostic counts. Latest final publication rev200/167caps/
1028tiles/749412nodes;96x96 GPU optical pass13.565952ms (NOTgameplayFPS).
Shader hash891f438494e8940f7e8f25eb687096b2ed0258d8438d70f1815783dc87399f72.
Evidence `.air-agents/glass-cap-local-floor-repeat-20261004.json/png` and first
run `.air-agents/glass-cap-local-floor-20261004.json/png`; same IAB2/tab5.
Full1417JS tests pass39.699s; webbuildapp.a60697eb56.js passes, LANcer restored.

This is an opt-in prototype checkpoint, NOT playable-liquid acceptance or a
public release. The inspected96x96 image has no colored error pixels, but does
not demonstrate a coherent persistent puddle or adequate full-resolution speed.
Cap/solid wet-contact starts and directional point-side classification remain
independent review concerns, not failures proven resolved by this camera.
Current glvCapUnionSide still uses the boundary interval operator for exact-iso
point queries; do not silently infer all grazing/wetted-glass cases are correct.
Coarse liquid visible-volume conservation, scalable cap acceleration, native
runtime and full-scene delivery remain open. Ordinary scene mode stays unchanged.

## Authenticated boundary rays, 2026-10-04

`liquid-mass-cap-ray.wgsl` appends `massCapRayIntervalFromBoundary` without
changing the generic ray interval. The continuation must supply the SAME cap
identity and its outward unit normal. Sphere starts snap radially on that cap;
floor starts snap onto its disk. Outgoing rays are proven misses, incoming rays
have an artificial t=0 entry with zero normal and a real exit. Tangency, rims,
forged/nonunit normals and unresolved arithmetic reject explicitly, never miss.

Independent Codex review found world-coordinate floor rounding and overly lax
normal authentication; both fixed. Actual GPU then exposed a further one-ULP
radial normalization error amplified by a near-horizontal floor ray. The floor
root now retains compensated high/low products, squared length/sqrt residual
and quotient correction in local coordinates. Exact power-of-two length scaling
prevents scale-dependent FTZ residual loss. Subnormal radii or abs(rayY)<2^-40
in that helper reject through a validity lane; no NaN sentinel or relaxed test.
Review found no remaining actionable counterexample within this bounded scope;
compiler contraction/reassociation portability is not proven across all backends.

`engine/water/mass-cap-boundary-reference.mjs` uses independent f64 mathematical
radial projection of packed inputs, not a recorded CPU/GPU-f32 anchor. Actual
NVIDIA Ampere83 cases (9 negative) pass with four-ULP root checks/errors[], hash
b809f59d6029e637c3997d6ca99266c17aa218cb36d319f1a1196ef9dc7cf9cb.
Evidence `.air-agents/liquid-cap-boundary-gpu-20261004.json`; reproduce with
`tests/liquid-mass-cap-boundary-gpu.html`. Original129 GPU ray cases passed
after the initial compensation update; this is not native/Metal certification.

The local UNACCEPTED optical prototype is `component-cap-view-source.mjs`,
the opt-in glass view binding3 and `glass-sparse-runtime-gpu.html?caps=1&optics=1`.
It carries authenticated normals/cap feature IDs through transport and reads
only accepted v2 publication. Actual pipelines/full initial pour run compile,
but inspected96x96 image has red invalid-liquid pixels. The test now counts
diagnostic colors and fails optical acceptance rather than treating successful
queue completion as an acceptable image. Coarse/cap/solid medium interactions,
bounded acceleration, visible persistent puddles and playable performance
remain open. No ordinary-scene activation or public release from this work.

## Geometry and scope

`engine/water/mass-cap-drop.mjs` and the pure shared
`shaders/compute/liquid-mass-cap.wgsl` reconstruct isolated drop geometry without
lattice sampling. Free drop radius derives from particle volume. At floor
contact, solve V=pi/3*(r+d)^2*(2r-d), d=centerY-floorY, for the sphere radius
whose ABOVE-floor cap contains the target volume. At d=0 this is a hemisphere
with radius cbrt(2) times the free-sphere radius, not a visual radius multiplier.
Centers below the floor reject; do not inflate an invalid solver state into water.

GPU reconstruction brackets radius between zero and twice the free radius and
bisects until the f32 bracket stops advancing. The achieved volume and relative
error are explicit output lanes; invalid inputs/results produce a zero record.
CPU packing validates finite canonical f32 local coordinates and volume in
[1e-18,0.5]m3. CPU reference uses f64 bisection and labels its bracket numerical,
not a directed volume certificate. Input target volume is the packed f32 value.
`validateMassCapGpuRecord` independently recomputes clipped volume from radius,
checks reported volume/error/validity lanes and rejects corrupted packets.

`engine/water/isolated-liquid-components.mjs` is a bounded CPU reference, not
a gameplay readback path. Require pair separation greater than
max(2*influence, influence+2*massRadius), with conservative squared-rounding
margin. This excludes both foreign kernel contributions in the mass ball and
phantom weighted-center bridges outside that ball. Validate mass/radius identity
and preflight all n*(n-1)/2 pairwork before returning any immutable index list.
No partial classifications on budget exhaustion. GPU spatial classification
and coherent publication are implemented below; optical activation is still open.

## Evidence, 2026-10-04

`node --test tests/water-mass-cap-drop.test.mjs
tests/water-isolated-liquid-components.test.mjs
tests/water-mass-cap-browser-lifetime.test.mjs` covers free/contact caps,
subcell translation, mass/radius mismatch, kernel bridges, pair exhaustion,
sparse JS arrays, malformed GPU result lanes and late watchdog completion.
The lifecycle tests execute the actual browser harness with mocked ports:
they are NOT actual GPU evidence.

The existing browser tab ran `tests/liquid-mass-cap-gpu.html` on NVIDIA Ampere:
93 valid cases and3 finite negative controls pass/errors[]. Independent CPU
volume error max4.3484251233127935e-7 (fraction), radius error
max1.619473184444331e-7. Coordinates/floors include0,-.01,1 and+/-4096;
volumes span1e-18..0.5m3. The actual WGSL executes the center scalar too.
Shader SHA2564c5764e56ecc2ad64d0c917e39a4e9b03a59e884f7ac3a091277227f8eb6d061.
Evidence `.air-agents/mass-cap-gpu-20261004.json`.

Cursor a6be6db5 completed160.449s, two allowed files/no violations. Coordinator
strengthened its isolation rule, mass identity and numerical margin before
integration. Codex review found sparse-array, GPU-lane and late-timeout holes;
fixes have explicit regressions and independent re-review. Keep source/CPU/mock
checks separate from real GPU compilation/execution above.

## Remaining delivery

### Coherent analytic publication (2026-10-04)

The SAME `liquid-joint-publication.wgsl` and adapter now use64B uniforms:
control/metric as before, sequence(revision,mode,0,0), capMetric.
Mode0 retains binary v1 classification and zero capMetric. Mode1 accepts v2
radius records with exact(floor,volume,rFree,h) identity, positive-radius
eligible recount and independent clipped-sphere volume check. Both modes now
require zero inactive component tail. Binding count stays7 storage; invalid
producer status/header/mass/floor/count leaves the entire previous accepted
field/components/pose/certificate/revision untouched. Volume oracle is admission
validation, not a second reconstruction/inversion or general fluid certificate.

`analyticCaps:true` in sparse owner requires coupled isolated exclusion, an
assembled cap source and explicit floor; runtime derives mass/radius/influence
from the authored scene. One encoder: original topology/classification, render
tags, excluded coarse field, cap candidate, joint validation/publication. Error
from cap generation ORs the SAME classifier certificate before joint reads it.
Runtime renderData exposes componentModel='mass-cap'; ordinary mode is unchanged.
This is still opt-in publication, not an optical or public feature switch.

Independent Codex Jason review found floor mutation could diverge solver/caps,
and nested bufferUsage could change during fluid initialization. Runtime now
snapshots usage before any await, validates authored floor height/enabled flags
at initialization and each analytic frame BEFORE fluid submission. Two targeted
regressions pass; bounded re-review no remaining issue in those fixes, closed.
Cursor0f4094f6 completed197.364s/one allowed WGSL file/no violations; integrated.

Actual existing-browser `tests/liquid-joint-publication-gpu.html?caps=1`
passes two updates with independent f64 mass checks, below-floor reconstruction
failure, each producer failure, bad radius/missing cap/nonzero tail/wrong floor;
accepted full buffer pair remains byte-identical on all rejections. Errors[].
Same page without caps passes v1 regression. Evidence
`.air-agents/liquid-joint-cap-gpu-20261004.json` and
`.air-agents/liquid-joint-v1-regression-20261004.json`; joint shader
4ff55d2d1d5c9f6e0b9292e9a975b7b9f927aa222c02f334fc6d6e441e9814e3.
`tests/glass-sparse-runtime-gpu.html?caps=1` after floor/usage fixes runs the
authored199frame lift/90degree pour: clock4.975s/revision200/171caps,
1018tiles/742122nodes/errors[]. Evidence
`.air-agents/glass-joint-cap-runtime-20261004.json`. Final29.6ms is combined
update/queue-feedback sample, NOT GPU time or gameplayFPS. Particle dynamics
and final counts need not be bit-identical between runs; this isn't deterministic
physics or persistent puddle/merged-volume acceptance. Full1411tests39.805s and
local production build pass. No native cap runtime or public deployment.

Next: actual dielectric cap consumer, glass/solid clipping, visible persistent
spill and measured performance. In particular, `massCapRayInterval` rejects
unresolved starts exactly on a sphere. `glvContinuePath` resumes at the exact
boundary with no arbitrary origin bias: a cap-ID/normal-authenticated boundary
continuation is needed, NOT treating valid0 as miss or using shared originWater
to identify every cap. A bounded Cursor candidate is isolated/unaccepted until
numerical review and actual GPU interface fixtures pass.

### Render partition and cap candidate (2026-10-04)

`shaders/compute/liquid-component-tags.wgsl` and
`rhi/liquid-component-tags-gpu.mjs` validate the raw v1 classification against
original solver particles, then copy xyz into a separate render-only buffer.
Its w is0 for isolated particles and1 for the coarse component. No solver writes.
`excludeIsolatedComponents:true` in the sparse owner/runtime requires coupled
publication and a tags source; the field's budget.w=1 skips isolated records
while retaining the original topology and full reference-count accounting.
Default rendering is unchanged. Failed tagging ORs only producer status[0];
joint publication rejects both new field and components, retaining the prior pair.
Tags are not a publicly renderable complete liquid surface without cap optics.

Actual `tests/liquid-component-partition-gpu.html` passes empty/singleton/mixed/
connected fixtures: original particles and coarse nodes outside isolated supports
are bit-identical; isolated positive nodes disappear without deleting mass from
the solver. A malformed center preserves previous tags and producer counters.
Evidence `.air-agents/component-partition-gpu-20261004.json`, composed shader
b60996691e82f308e07528ee899b50ce8e28ed8378a1c9490904266ed6e7bdd2.
The authored199frame runtime with `?exclude=1` passes/errors[], clock4.975s,
revision200,154isolated particles,924tiles/673596nodes. Evidence
`.air-agents/glass-partition-runtime-20261004.json`. Final update+queue-feedback
sample25.1ms is not GPU time or gameplay FPS. `exclude+optics` deliberately
rejects until the analytic cap consumer exists; do not show missing water.
Newton source review found mutable direct-field usage options; snapshot fix
and explicit regression pass. Reviewer closed.

`shaders/compute/liquid-component-caps.wgsl`, assembled after the SAME mass-cap
core, and `rhi/liquid-component-caps-gpu.mjs` generate an unaccepted v2 candidate:
8194vec4 records, header(2,count,eligible,0), metric(floor,volume,rFree,h), body
xyz unchanged/w reconstructed radius for isolated records or0 for connected.
Uniform32B,3storage bindings, separate prepare/build/finalize passes1/129/1.
Caller fences uniform/output resources; this low-level owner does not publish
a renderer-visible snapshot. Failure ORs isolation status[0], never rewrites
processed/reference/eligible counters. Partial candidate writes require the
downstream joint gate; NEVER read a failed candidate as valid geometry.
Coordinator fixed worker's silent zero-radius fallback: eligible below-floor
or invalid reconstruction now rejects the whole candidate, not lost eligibility.

Cursor d73c679f completed150.123s/one allowed file/no violations. First attempt
e4bf35b9 failed during source snapshot before executor launch, not a paid retry.
Codex Maxwell independent source review found no actionable remaining defect
under distinct-buffer stable-input three-pass contract; closed, source-only.
Actual `tests/liquid-component-caps-gpu.html` passes22 fixtures/errors[]:
four masses at three floors, empty/full8192count and eight negative packets,
including below-floor and upstream failure. Independent f64 cap volume error
max3.713744219924209e-7. Raw component buffer and producer counters unchanged.
Shaderc91b342eee70acad7289b418a496fe8f919da3edf74cfd5008f39a017655f8c6;
evidence `.air-agents/component-caps-gpu-20261004.json`.
Full1406JS tests pass39.641s; production local build passes. Neither check
establishes native GPU execution, complete optical rendering or a public release.

At that checkpoint open (joint v2 closed above): actual cap dielectric
reader with explicit numerical uncertainty; vessel/solid clipping and no
duplicated coarse/analytic geometry; merged films, persistent puddles, ordinary
browser/native scene/image/performance acceptance and clean public release.
These candidates are not delivered puddles or a general volume certificate.

### Shared analytic cap ray intervals (2026-10-04)

`shaders/compute/liquid-mass-cap-ray.wgsl` is a pure shared library, assembled
after the mass-cap core. `massCapRayInterval` intersects sphere AND floor half
space, returns entry/exit, inside-at-tMin and real sphere/floor normals. It handles
non-unit directions and artificial clipping (zero normals at tMin/tMax), without
marching, radius inflation or treating the cap scalar as a distance-to-step.
It is not wired to browser/native dielectric transport yet.

Coordinator reviewed Cursor0ae440e3's candidate, replaced its absolute epsilon
that erased microdrops with cross-product product/subtraction error bounds, and
computes normals from closest approach/chord rather than distant rounded hit
positions. Independent Codex Planck found both false misses and false hits when
roots collapsed against clips, unreliable startsInside agreement, root test
tolerance masking7mm errors, and normal-input floor subtraction underflow.
All concrete counterexamples now have explicit negative GPU controls; clipping
uncertainty includes discriminant-to-root propagation, start membership has an
independent local squared bound, roots are checked within4float32 ULPs (minimum
1e-12m in ray parameter units), and unresolved/subnormal floor subtraction fails
closed. Final bounded source re-review reports no actionable remaining issue;
this is not a proof over all possible inputs/backends.

`engine/water/mass-cap-ray-reference.mjs` uses a separate f64 geometric oracle
on exact packed f32 inputs. `tests/water-mass-cap-rays.test.mjs` has3 tests;
full1400 JS tests pass39.511s. `tests/liquid-mass-cap-ray-gpu.html` executes129
real NVIDIA Ampere cases, including1micrometre..0.5m drops, non-unit directions,
floor enter/exit, inside starts, artificial clips,4km axial/oblique rays,
translated frames,36 floor-contact cap views and review controls. Errors[].
Final evidence `.air-agents/mass-cap-rays-gpu-20261004.json` records the composed
shader hash; all source edits must precede its rerun. Assembly alone is not a
compile or ray agreement test.

`valid=0` is explicit uncertainty/bad input, not a proven empty ray. A consuming
renderer must retain an uncertainty/fallback route, not silently treat it as
transparent space. A microdrop at4km cannot be resolved in f32 ray-parameter
space and correctly rejects; near-coordinate microdrops remain exercised.
No actual cap refraction/reflection, visible puddle, native or FPS gate is proven.

Cursor `liquid-component-tags-20261004-v1-af558a96` completed128.22s, one allowed
file/no violations. Render-only particle tagging candidate remains isolated
pending adapter, field exclusion and GPU checks. Solver particles must stay
unchanged; a missing analytic component must never justify deleting physical
mass. Main/public deployment remains unchanged.

### Coherent field/component publication (2026-10-04)

`shaders/compute/liquid-joint-publication.wgsl` and
`rhi/liquid-joint-publication-gpu.mjs` implement an opt-in joint acceptance
gate. Sparse support, isolation, field reconstruction and joint commit run in
one encoder in `rhi/liquid-sparse-surface-gpu.mjs`. The runtime enables it only
with `isolatedComponents:true` plus explicit `isolation`/`joint` shader sources.
Renderer outputs change only when both trusted same-encoder producers pass,
with matching count, metrics and complete field certificate. An error leaves
accepted field (including vessel pose/time), components and certificate intact.
There is no rendering-particle readback; harness-only diagnostics read metadata.

Status is32bytes: accepted field certificate0..3 (existing sparse view ABI),
last request error4, accepted revision5, accepted isolated count6, request
admission7. The submission's CPU revision does not prove GPU acceptance; inspect
these words and headers. Empty initialization can reject with zero outputs;
completion promises fence/validation only, not semantic admission. Accepted
buffers are shared live allocations, requiring queue-ordered consumers.
Seven storage bindings fit the portable8 limit. Field copy uses four words per
invocation so maximum authored capacity never exceeds65535 workgroups.

Independent Codex Hubble bounded source review found no actionable issues under
this trusted-producer/same-encoder contract; no runtime evidence came from that
review. `tests/liquid-joint-publication-gpu.html` actually executes the real
support/classification/field/publisher on NVIDIA Ampere: two accepted times1/2,
invalid particle/time3 rollback, and separate field-only/component-only producer
errors preserve the whole accepted pair byte-for-byte. No GPU/console errors.
Joint shader hash b543e10db83e277b43881acc9e9f8b30d0cd14428184e0a4d8d460a76aec6640.
Evidence `.air-agents/liquid-joint-publication-gpu-20261004.json`.

`tests/glass-sparse-runtime-gpu.html?joint=1` executes the authored lift/90-degree
turn/full pour:199frames, accepted revision200, committed time4.975000259s,
1021tiles/744309nodes/183isolated components, errors[]. Final update/queue/feedback
23.4ms is a single sample, not GPU-only timing, measured speedup or gameplay FPS.
Evidence `.air-agents/glass-joint-runtime-20261004.json`. Full1397 JS tests and
web build pass; local bundles app.f6f35b8877.js / character.fe0730d783.js.
These are unpublished dirty LAN sources, not a main/public release.

The separate `?joint=1&optics=1` run also completes199frames/errors[] through
the production optical body and accepted32byte certificate. Final961tiles,
700569nodes,164isolated components, revision200, time4.975000259s;
GPUview7.798784ms at96x96, update/queue/feedback24ms (single checkpoint, not
matched performance acceptance). The screenshot was inspected: a convincing
puddle is still absent. Evidence `.air-agents/glass-joint-optics-20261004.{json,png}`.
Do not report that run's execution label as visual water acceptance.

The coarse field STILL includes isolated particles and no analytic component
is shaded. Before wiring cap rays, exclude their coarse contribution without
removing solver mass; handle below-floor/solid conflicts and immutable volume
parameters. Otherwise union/summing old coarse support with caps duplicates
geometry/mass. This gate alone is NOT a visible puddle fix or mass certificate.
Cursor mass-cap ray candidate0ae440e3 completed334.512s/one allowed file/no scope
violations, in its isolated checkout only. Actual shader compilation, independent
intersection fixtures and dielectric integration remain required before use.

### GPU isolation adapter candidate (2026-10-04)

`rhi/liquid-isolated-components-gpu.mjs` now packs the 48-byte classification
contract using the sparse planner's canonical tile-cell default, rather than
writing NaN when callers omit it. The owner freezes the prior publication before
five ordered compute passes, checks distinct external storage and planner ABI,
and leaves submitted uniform retirement to the queue-fencing caller. Partial
initialization cleanup continues even if one buffer's destruction throws.
`tests/water-isolated-components-gpu.test.mjs` adds five mock tests for packing,
ordering, alias/ABI rejection, scoped allocation and synchronous pipeline errors,
abort preflight and immutable options. With the six CPU isolation tests, 11 pass.
These tests do not execute WGSL or establish optical/gameplay acceptance.

Cursor job `liquid-isolation-gpu-20261004-v1-59ebc3e0` completed in 259.513s,
one allowed shader file and no scope violations. Coordinator integrated its
shader at `shaders/compute/liquid-isolated-components.wgsl`, fixing overlapping
non-atomic writes in full-output clear/publish (one invocation owns one record).
Independent Codex Sagan review also found malformed spatial coverage: merely
seeing every particle index somewhere in CSR did not prove safe spatial pruning.
Coverage now requires a particle's center inside at least one referencing tile.
Both findings are fixed; no reviewed claim of complete liquid rendering follows.

`tests/liquid-isolation-gpu.html` runs the actual sparse support planner followed
by all five isolation passes, on the existing IAB2/tab4 NVIDIA Ampere device.
Seven fixtures (empty, singleton, inside/outside isolation radius, mixed cluster,
negative frame and translated near4096m) match the independent CPU oracle.
Unhealthy planner status and fabricated misplaced CSR both reject and preserve
the entire prior publication byte-for-byte. Errors are empty. Full1394 JS tests
pass. Evidence `.air-agents/liquid-isolation-gpu-20261004.json` records the exact
shader hash and cases; it is not native, optical, fluid mass or performance proof.
Budget-exhaustion rollback is also exercised by the browser harness; require
its report's `budgetRollback` flag before accepting that gate.
The classifier/adapter are not active in gameplay. Main/public remain unchanged;
these tests do not establish a deployable playable water release.

This is NOT activated in the game or sparse renderer. Do not sum overlapping
caps or replace the whole fluid with particle-ball shading. Before activating,
publish exact eligible components with committed pose/particles; exclude glass
and other solids consistently; prevent duplicate mass with the coarse field;
implement analytic ray interfaces through the existing dielectric transport.
Mass-conserving merged films, component transitions, contact angle/wetting,
actual persistent puddles, optical continuity and performance remain open.
An isolated plane-clipped cap is not a full fluid/contact physics model.
