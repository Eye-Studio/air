# Conditional LOD Root Displacement Bound

Shared geometry policy primitive: engine/terrain/lod-transversality.mjs.
Not imported into normal rendering; runtimeAdmitted:false in every result.
This is preparation for the unresolved L1 grazing image gate in
terrain-lod-recovery-2026-11-12.md, NOT a completed LOD fix or FPS improvement.

Given WHOLE-bracket bounds for the composed canonical field, fixed-sign radial
speed magnitude A, tangent speed upper bound B and terrain slope upper bound L,
the canonical field derivative magnitude is bounded below by A-LB when positive.
If complete field/residual/numeric error is E, displacement is bounded by
E/(A-LB), conditional on both compared roots lying in that bracket.
Product rounds outward upward, subtraction downward and division upward with
explicit F64 successors, including subnormal/overflow refusal. Zero residual
keeps zero displacement. Invalid/sign-unknown/grazing/over-budget inputs return
explicit fallback. Fallback means unproven, not mathematically unsafe.

Radial/tangent speeds are metres per ray-parameter unit, L is metres/metre;
the result/budget use ray-parameter units. Positive and negative radial signs
are explicit. A packet field Lipschitz value is NOT automatically L. Bounds
at one hit point or centre ray cannot be substituted for whole-bracket bounds.
The source error must include all parent/fine/actor/camera blend and numerical
effects, not only raw decimation differences.

Verification:3tests PASS: outward normal-incidence estimate, invalid/zero-sign/
overflow/subnormal/grazing/budget refusal, deterministic inward AND outward
analytic plane families. Independent review prompted explicit magnitude/sign
names, units and the conditional/non-necessary distinction. No GPU or branch
image test repeated; no current-source bounds constructed by this function.

Open before use: canonical source-owned whole-bracket bounds, root existence
and earliest-hit/prefix coverage, canonical-normal variation/normal-image gate,
whole-frustum/pixel-domain selection, GPU rounded implementation, atomic frame
publication and producer-inclusive performance. Detailed/L0 must remain where
any prerequisite is unavailable. Sun/secondary/physics domains are not admitted.

## Affine Ray Geometry Follow-Up

`engine/terrain/lod-ray-motion-bounds.mjs` now constructs the geometric motion
inputs using existing world/f32-coordinate-interval primitives, not a new
interval implementation. Body-relative origin/direction component intervals and
one parameter interval bound p=ro+rd*t, radius, dot(p,rd)/radius and speed squared.
Only a fixed-sign radial interval supplies absolute radial lower bound. Tangent
upper bound uses upper(speedSquared)-lower(radialAbsMinSquared), with existing
outward operations through sqrt. Negative/inconsistent or unsupported/zero-radius
domains refuse rather than clamp. A direction realization is fixed over the
bracket; this does not model independently changing directions at each t.

16combined tests PASS (4motion,3transversality,9existing interval): inward/outward
curved radial segments at1km/Earth radii,101samples per segment, all64uncertain
ray component corners at5parameters, closest-approach/sign crossing, zero origin,
zero direction, malformed/reversed/negative parameters and overflow. Dense
samples are tests, not continuous-proof substitutes; enclosure follows supplied
interval assumptions. Independent review confirmed the sign/square/subtraction
directions and scope limits. No compilation/GPU/browser/production change.

Crucial open distinction: these are Euclidean radial geometry bounds, NOT the
derivative of the canonical camera-relative rounded rational-altitude shader.
They do not supply terrain slope or composed source-error bounds, generation
ownership, root containment/first hit or normals. No actual terrain-packet
admission has been established. Next reconcile that canonical source graph
before wiring the primary LOD experiment; do not enable LOD using this helper
alone or run unchanged historical image tests.

## Rational Reference And Packed-Input Follow-Up

Do NOT differentiate the discontinuous rounded F32 function. The smooth exact
real reference of the existing rational expression can be differentiated, while
all F32 discrepancies remain in an independent value-error envelope.

For fixed R,H,up,camera and rel(t)=ro-camera+rd*t, let v=dot(rel,up),
q=rel-up*v, and s=sqrt((R+H+v)^2+dot(q,q)). The numerator is exactly s^2-R^2,
so rational altitude=s-R for positive R. No unit-up/orthogonality assumption is
needed. P=[R+H+v,q.x,q.y,q.z] is affine in t; derivative=dot4(P,P')/length(P).

`lod-altitude-reference-motion.mjs` encloses that derivative with the EXISTING
interval core and requires positive norm/fixed sign. `lod-packed-altitude-motion.mjs`
uses the existing canonical radial-altitude envelope's uploaded-F32 input/domain
admission and the same normalization interval to construct fixed-up bounds.
It retains the rounded altitude VALUE envelope separately. Subtracting envelope
centres is not a source error estimate. A whole-bracket value-error bound is
still needed, as are composed terrain slope/error and source generation ownership.

22combined tests PASS:9interval,4raymotion,3transversality,3reference and3packed.
Includes exact source-shape pin for current globalReliefRadialAltitude, nonunit
up/outward/inward reference derivatives at101points, positive-radius rational
identity at36hostcases, invalid/non-uploadedF32/singular/zero-sign domains.
Host identity tolerance covers host F64 rounding only, NOT F32 shader equivalence.
Reference algebra independently reviewed. No normal/root/GPU/runtime/image/FPS
admission, no shader edits, build, browser action or deployment.

This replaces the earlier instruction to derive a smooth derivative directly
from a rounded altitude evaluation: derivative belongs to the smooth reference;
rounding and source construction belong to VALUE error. Next obtain the latter
without confusing segment variation with numerical error, then connect terrain
and normal/hit-domain certificates. Never wire runtime based on derivative alone.

Final review prompted explicit altitudeDerivative/altitudeDerivativeSign/
altitudeAbsDerivativeMin output names. They are NOT physical radial speed:
nonunit-up4Dembedding is not an isometry, so never derive physical tangent speed
as sqrt(raySpeedSquared-altitudeDerivativeSquared). The separate Euclidean
ray-motion helper retains that physical meaning; any future composition must
keep the two contracts distinct. Uncertainty-box/all-GPU coverage is not inferred
from the sampled reference tests.

## Separate Reference Value Error

`engine/world/radial-altitude-reference-error.mjs` propagates paired reference
ranges and absolute arithmetic error through the original rational expression.
It reuses existing uploaded-F32 admission and interval arithmetic. Absolute
product scales cover dot cancellation; FTZ allowances propagate through later
operations. Sqrt/division require the entire perturbed supported domain.
The parameter is the actual F32 t within the supplied outward bracket. The
contract retains source nodes, allowing dot reassociation/compatible FMA, not
arbitrary distributive compiler rewrites. `gpuCertified` and `runtimeAdmitted`
remain false. Terrain field, normals and earliest-root ownership are not proven.

Reproduce:
`node --test tests/radial-altitude-reference-error.test.mjs`
and `node tools/radial-reference-error-retained.mjs`.
The CPU test exercises1616 rounded evaluations with FTZ/FMA variants. A1km
reference height span retains a separate .125563279m arithmetic error bound,
not a kilometre-wide subtraction estimate. Combined interval/motion/error suite:
25 tests PASS. The retained checker authenticates prior CAS evidence before
comparing2461 bounded contexts/12305 scalar samples; one invalid context stays
unknown. Max observed discrepancy .01277318602114974m; maximum conservative
bound16.822046279907227m. Removing arithmetic reserve fails12257 samples against
the host rounding guard. Archive eca7c185b6492fb232644effe3c8b5224f75bb56e2b3d3a8574dea80c6843326.
This is offline sampled evidence, NOT fresh GPU execution or a continuous GPU
proof, and not current runtime/image/FPS acceptance. No deployment follows.

Packed bridge followup: `boundPackedLodAltitudeMotion` now returns the distinct
`referenceValueErrorUpperM` and its arithmetic/actual-F32-parameter contracts,
or refuses unsupported error domains. It does not rename altitude derivative
as physical radial speed. The retained checker exercises the combined bridge:
1818 contexts bound;643 reference-sign-crossing contexts retain fallback; one
invalid altitude domain retains fallback. Thus the value-error success count
2461 MUST NOT be reported as2461 transverse/root admissions. The kilometre-span
test also verifies the packed bridge does not substitute range width for error.
Actual terrain derivative/error/source-generation, normals and first-root gates
remain required; no production registration or GPU execution added.

Independent review found no concrete model counterexample but flagged missing
inverse-root normalization simulation. CPU cases now explicitly exercise
divide-by-sqrt and reciprocal-sqrt/multiply, axis and oblique body frames,
FTZ and FMA-position variants:6464 evaluations. This strengthens sampled
validation, not a proof of every permitted reciprocal-sqrt implementation.

## Turning-Bracket Diagnosis

`tools/lod-reference-turn-diagnostics.mjs` first authenticates and rechecks the
retained radial evidence, then classifies the643 derivative-sign refusals with
the F64 affine numerator dot(I,V)+dot(V,V)*t and a256EPS engineering sign guard.
560 brackets cross a reference turning point,82 have same-sign reference
endpoints,1 is ambiguous. This is a reference diagnosis, NOT rigorous GPU or
root/normal admission. It does not prove the82 intervals safe to accept.

An outward interval numerator rewrite using that identity was evaluated and
REMOVED: retained acceptance stayed1818/643/1, and individual uncertainty boxes
can widen. Do not repeat this algebra-only experiment or claim a speed gain.
The next boundary is source-owned first-hit brackets on one side of the turn;
the existing full-span derivative test is correctly allowed to refuse them.
Sign tightening alone does not resolve the L1 grazing-normal failure.

9 focused reference/packed/diagnostic tests PASS, including synthetic real-turn,
one-sided and tangent controls plus the authenticated retained classification.
No new GPU/compiler run, production source change or deployment.

## Earliest Unresolved Domain

Existing `engine/world/envelope-ray-classifier.mjs` now accepts the explicit
CPU-only `stopAtFirstUnresolved:true` mode. Left-first traversal stops at the
first terminal unknown/contact, not a later negative witness. Its extra metadata
reports only a contiguous strictly positive `positivePrefix` (null if none),
`firstUnresolved`, and `coverageComplete`. Every pending suffix is retained as
unknown with an unvisited reason, including an early negative witness. Budget
exhaustion and zero-length point intervals remain distinct from clear geometry.

Default traversal AND result shape remain unchanged. Initial broad tests caught
an accidental default metadata-schema change; it was corrected, not accepted by
rewriting historical expected results. Archived classifier bytes retain explicit
SHA67734fbec3c374f20e67c10b832e773cc299ad4ee643e2afa91baa0a248f5f86;
current default reproduces ALL276 retained outcomes and every interval leaf.
Other unchanged archived model sources remain byte-equality checked.

20 focused classifier/envelope/evidence tests PASS. New source integration uses
the canonical composed-field snapshot and seven authenticated retained contexts
(four actual clipped rays plus three controls), rechecking every positive leaf.
These are CPU model domains, NOT certified earliest roots. No continuity/root
existence, shader/GPU parity, normal gate or runtime admission follows. The
query must describe one fixed source/ray realization; the generic classifier
does not authenticate a caller-supplied callback or publish source ownership.

Next use this earliest unresolved domain with the packed reference derivative
and value-error contracts, retaining detailed fallback where source bounds or
root association are unknown. Do not substitute a distant negative witness or
zero-remainder claim for a first-hit certificate. No production/GPU/deploy change.

## Separate Real-Reference Arithmetic

The earlier reference derivative used WGSL/F32 operation intervals, including
GPU rounding allowances already represented separately by the value-error model.
That was conservative but needlessly wide. `engine/world/f64-reference-interval.mjs`
is a DISTINCT CPU smooth-real-reference contract, not a replacement for GPU
rounding/FTZ arithmetic. Binary64 arithmetic endpoints expand to neighboring
representable values; overflow/nonfinite and zero-containing divisors fail.
Sqrt estimates are verified using exact BigInt dyadic square comparisons with
at most four repair rounds, then fail closed. No assumed Math.sqrt ULP accuracy.

Reference motion and ideal camera normalization now use these F64 bounds.
Packed ray parameter endpoints still use the ORIGINAL outward F32 constructor:
e.g. actualf32(.01) lies below real.01. Narrowing that domain would mismatch the
GPU value-error contract and is explicitly regression tested. The paired error
model's target is the same ideal real rational graph/normalization; its F32
operation model and GPU value-error reserve are unchanged. Nonunit-up4D algebra
continues to work; no physical tangent-speed interpretation is introduced.

Historical source snapshots under tests/fixtures/lod-f32-reference-history/ and
the strict test helper pin the old motion code and shared numeric dependencies.
Retained checks reproduce old1818bounded/643signrefusal/1invalid AND new1900/
561/1, with82new bounds and0lost. The unchanged12305GPU-value discrepancies
remain enclosed by the same error reserve. The earlier F64 diagnosis of the old
643refusals is retained against that old source, not silently redefined.

Front-domain integration now checks ALL276 retained rays/controls, not seven.
Across273actual clipped rays, derivative bounds on first unresolved intervals
improve16->272, with1stillunknown. Positive prefix leaves are independently
requeried against the same canonical composed-field snapshot. These intervals
remain UNRESOLVED field domains, not certified roots or LOD activation.

43focused tests PASS: exact rational BigInt arithmetic/sqrt endpoint oracles,
subnormals/signed zero/overflow/cancellation, deliberately displaced sqrt
estimates and repair-budget refusal,64fixed uncertainty corners, source pins,
historical/current coverage and front-domain integration. No newGPU execution,
browser/native build or FPS measurement. No ordinary consumer imports these
LOD modules; runtimeAdmitted/gpuCertified remainfalse. Next composed-terrain
derivative/error and first-root/normal gates, not shrinking the GPU reserve.

## Source Grid Derivatives

`engine/world/bilinear-grid-derivative-envelope.mjs` queries exact texel corners
from the existing immutable grid snapshot. It hulls outward F64 signed opposing
edge differences: bilinear partials are convex interpolations of those edges.
Units are HEIGHT PER TEXEL, not world slope or height variation per ray distance.
Each enumerated cell includes its one-sided edge limits; callers must include
both adjacent cells to cover both sides of an interior grid line. This is not a
C1 normal certificate. Periodic/clamped extension uses original unwrapped cells
and the grid query's policy; no endpoint wrapping can omit a seam cell.

Default budget64cells (maximum4096); an oversized footprint returns unknown
without partial extrema. Corner queries are cached only within the call. The
generic API checks shape but does not authenticate a fabricated grid callback.
World/source consumers must use owned snapshots and certify all contributing
texels. Coordinate/support/blend derivatives and WGSL rounding remain separate.

48combined tests PASS, including four captured component grids, caller packet
mutation, signed/interior/edge derivatives, periodic seams, clamped exterior,
budget refusal and a thin100m ridge whose endpoints have equal heights.
Independent review confirmed edge-hull coverage and prompted explicit one-sided
domain wording. No old height-core/source pins changed; no GPU/runtime/deploy
activation. Next chain geographic coordinate speed and blend/mask derivatives
over the same first-hit domain, not raw caller-provided slope constants.

## Point Coordinate Reference Motion

`engine/world/point-reference-coordinate-motion.mjs` differentiates the exact
canonical pointHeightCoordinate graph using outward F64 value/derivative pairs.
It retains packed anchor.xyz/anchor.w, arbitrary packed axis vectors and signed
grid scales. The complete rational correction includes root/denominator motion.
Angle speed uses (x*y'-y*x')/(x²+y²); no atan2 VALUE approximation is introduced.
Horizontal and latitude positive-X lower bounds must hold over the whole domain,
otherwise fallback. Repeated-square nonnegative narrowing is reference-only.

Frame/ray snapshots precede validation; frame backing shared storage is refused.
The parameter remains outward F32. stablePointAngles:true is explicitly refused
because its quotient branch is a different reference graph. The existing GPU
coordinate status/reason is returned separately: a reference derivative may be
bounded while GPU coordinates remain UNKNOWN at raw-atan2 zero/FTZ domains.
No old atan2 guard, source function, GPU reserve or runtime default was changed.

54 combined tests PASS. Tests include101 independent orthogonal-frame spherical
rate samples,132 actual rotated actor/camera-frame samples, getter snapshot,
shared-buffer and unsupported-domain refusal, unknown-status preservation, and
the canonical coordinate body SHA4d891cc932670dfb3b16fb77608249fd586c8bbda06323618f89c306bb6c62b5.
This gives TEXELS/PARAMETER speeds, not metres/metre or a coordinate footprint.
No source-generation authentication, blend/mask speed, geographic parent rate,
first root, normal, GPU or runtime/FPS admission is inferred. No deployment.
Next compose point grid derivatives with these speeds and support/blend/mask
derivatives while preserving the separate coordinate/error/source contracts.

## Point Sample And Blend Reference Rates

`smooth-edge-weight-reference.mjs` bounds the real smoothstep edge kernel,
including signed left/right rates, midpoint cusp/plateau and clamp boundaries.
Its derivative factor6t(1-t) is bounded by concave endpoint extrema plus the
interior peak1.5, then divided outward by the producer blend width. Weight
values may intersect mathematical[0,1] ONLY for this exact-real reference.

`point-sample-reference-motion.mjs` chains local signed grid partials with
coordinate speeds and applies the product rule to the two edge weights.
Fully interior weights stay exactly1 with zero blend rate; entirely outside
support gives constant zero height/weight. Support crossings stay UNKNOWN
because raw height can jump, even when its weighted contribution vanishes.
Grid/frame dimensions, existing coordinate/sample domains and cell budget
must agree. Returned rates are one-sided/a.e. for piecewise bilinear height,
not a classical derivative at every cell edge. Weight itself is C1 under the
producer blend-width restriction. Units are height/parameter and1/parameter.

Existing GPU sample bounds are retained separately and never clipped. A test
explicitly retains GPU weight.max>1/compositionAdmissible:false while the REAL
reference weight remains within[0,1]. Neither status is promoted to a whole-GPU
field/visibility certificate. Existing canonical angle UNKNOWN and changed
finite-angle graph refusal remain in force. Coordinate result now exposes its
already computed immutable GPU bounds and snapshotted grid dimensions/blend.

61combined tests PASS: independent plane/kernel/product-rate samples, both real
actor/camera snapshots, opaque interior, outside/support/budget/zero-angle
controls and source-body SHA
bb4e1a23cf1abbfc7b005c8e23473c15f9aea7e0a7238a131dc0cfea31e6569a.
No GPU/build/runtime/deploy or FPS acceptance. Generic grid/frame inputs are
not generation-authenticated nor bound GPU range/offset evidence. Next parent
height/coordinate and actor-mask rates, full composition, error and root/normal
gates. No ordinary renderer registration.

## Actor Moat Reference Rate

`point-actor-mask-reference-motion.mjs` models the explicit v4 moat graph;
other/missing version selectors refuse. The caller must still authenticate the
same packet generation/frame/moat: a version literal is NOT source ownership.
Each capped outside-axis map is1-Lipschitz, their vector map is nonexpansive,
and norm is1-Lipschitz. Thus the mask rate magnitude is bounded by the smooth
kernel factor times the enclosed coordinate-speed norm, without dividing by
outside distance at its zero cusp. Rate enclosures are a.e./one-sided, not a
claim of a classical derivative at every branch boundary.

Inside gives exact mask/rate0; one fully capped component implies exact mask1
and rate0. The same shared real-reference smoothstep kernel is reused by edge
weights and moat masks. Its exact-real[0,1] range never clips the separately
returned GPU mask. Regression retains GPUmask.max>1 and failed scalar composition
admission even on an exact reference plateau. GPU coordinate UNKNOWN stays so.

66combined tests PASS:1010 independent axis/corner/zero-distance/plateau samples,
zero velocity, actual captured v4 actor frame/moat, invalid metadata/version,
and mask-body SHA45401e1f89c4e6cd7174524fa5aa8f314edc4c93bde9869e8b17960ce575bbd5.
No shader/source/default changes, GPU execution, native/browser build, runtime
or FPS admission. Next parent coordinate/height rates and full source-owned
composition/error/first-root/normal gates; no ordinary renderer consumer exists.
